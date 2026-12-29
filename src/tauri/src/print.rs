//! A hidden window that draws pages, and the PDFs that come out of it.

use std::{
    path::Path,
    sync::{
        Mutex,
        mpsc::{Receiver, Sender, channel},
    },
    time::Duration,
};

use base64::{Engine, prelude::BASE64_STANDARD};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State, WebviewWindow, WindowEvent, ipc::Channel};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::HSTRING;

use crate::{
    calls::{Answer, say},
    files, window,
};

/// Longer than this, something has gone wrong.
const PATIENCE: Duration = Duration::from_secs(60);
const MM_PER_INCH: f64 = 25.4;

#[derive(Default)]
pub struct Printing {
    page: Mutex<Option<Channel<Value>>>,
    /// Whoever waits for the page. Without a window there is nobody to answer, and the wait ends.
    waiting: Mutex<Option<Sender<Value>>>,
}

impl Printing {
    fn expect(&self) -> Receiver<Value> {
        let (sender, receiver) = channel();
        *self.waiting.lock().unwrap() = Some(sender);
        receiver
    }

    fn answer(&self, value: Value) {
        if let Some(waiting) = self.waiting.lock().unwrap().take() {
            let _ = waiting.send(value);
        }
    }
}

#[tauri::command]
pub fn print_listen(printing: State<Printing>, channel: Channel<Value>) {
    *printing.page.lock().unwrap() = Some(channel);
    printing.answer(Value::Null);
}

#[tauri::command]
pub fn print_ready(printing: State<Printing>, result: Value) {
    printing.answer(result);
}

fn wait(receiver: &Receiver<Value>) -> Answer {
    receiver.recv_timeout(PATIENCE).map_err(|_| "the page was never ready".into())
}

pub fn open(app: &AppHandle) -> Result<(), String> {
    let loaded = app.state::<Printing>().expect();
    let page = window(app, "print").build().map_err(say)?;
    let watcher = app.clone();
    page.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            let printing = watcher.state::<Printing>();
            *printing.page.lock().unwrap() = None;
            *printing.waiting.lock().unwrap() = None;
        }
    });
    wait(&loaded).map(|_| ())
}

pub fn close(app: &AppHandle) -> Result<(), String> {
    app.get_webview_window("print").map_or(Ok(()), |page| page.destroy().map_err(say))
}

/// Draws one request, writes it as a PDF and returns what the page says of it. `width` and `height` are in millimetres.
pub fn draw(app: &AppHandle, file: &Path, args: &Value, request: Value) -> Answer {
    let page = app.get_webview_window("print").ok_or("the print window was closed")?;
    let printing = app.state::<Printing>();
    let ready = printing.expect();
    printing.page.lock().unwrap().as_ref().ok_or("the print window was closed")?.send(request).map_err(say)?;
    let result = wait(&ready)?;
    let inches = |name: &str| args[name].as_f64().map(|mm| mm / MM_PER_INCH).ok_or_else(|| format!("draw needs {name}"));
    let pdf = to_pdf(&page, inches("width")?, inches("height")?)?;
    files::write_atomically(file, &pdf).map_err(say)?;
    Ok(result)
}

fn to_pdf(page: &WebviewWindow, width: f64, height: f64) -> Result<Vec<u8>, String> {
    // WebView2 has a call of its own for this, but it does not know of `preferCSSPageSize`.
    let how = json!({
        "paperWidth": width, "paperHeight": height, "preferCSSPageSize": true, "printBackground": true,
        "marginTop": 0, "marginBottom": 0, "marginLeft": 0, "marginRight": 0,
    });
    let (sender, receiver) = channel::<Result<String, String>>();
    page.with_webview(move |webview| {
        let answer = sender.clone();
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |error, result| {
            let _ = answer.send(error.map(|()| result).map_err(say));
            Ok(())
        }));
        let asked = unsafe {
            webview.controller().CoreWebView2().and_then(|core| core.CallDevToolsProtocolMethod(&HSTRING::from("Page.printToPDF"), &HSTRING::from(how.to_string()), &handler))
        };
        if let Err(error) = asked {
            let _ = sender.send(Err(say(error)));
        }
    })
    .map_err(say)?;
    let result = receiver.recv_timeout(PATIENCE).map_err(|_| "the PDF was never ready")??;
    let result: Value = serde_json::from_str(&result).map_err(say)?;
    BASE64_STANDARD.decode(result["data"].as_str().ok_or("there is no PDF")?).map_err(say)
}
