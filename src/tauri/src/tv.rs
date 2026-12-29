//! The TV window. It receives what `tvView.ts` makes, and nothing else.

use std::{fs, path::PathBuf, sync::Mutex};

use serde_json::{Value, json};
use tauri::{AppHandle, Manager, Monitor, State, WindowEvent, ipc::Channel};

use crate::{Dm, data, files, system, window, without_menu};

pub struct Tv {
    view: Mutex<Value>,
    listener: Mutex<Option<Channel<Value>>>,
}

impl Default for Tv {
    fn default() -> Self {
        Self { view: Mutex::new(json!({ "mode": "black" })), listener: Mutex::new(None) }
    }
}

/// Gives what there is to show now; the rest comes through the channel.
#[tauri::command]
pub fn tv_watch(tv: State<Tv>, channel: Channel<Value>) -> Value {
    let view = tv.view.lock().unwrap();
    *tv.listener.lock().unwrap() = Some(channel);
    view.clone()
}

pub fn show(app: &AppHandle, view: Value) -> Result<(), String> {
    let tv = app.state::<Tv>();
    let mut shown = tv.view.lock().unwrap();
    if let Some(channel) = &*tv.listener.lock().unwrap() {
        let _ = channel.send(view.clone());
    }
    *shown = view;
    Ok(())
}

fn file() -> PathBuf {
    data().join("tv.json")
}

/// Any monitor where the DM is not, and better the one of the last time.
fn choose_monitor(app: &AppHandle) -> Option<Monitor> {
    let own = app.get_webview_window("dm").and_then(|dm| dm.current_monitor().ok().flatten()).map(|own| *own.position());
    let others: Vec<Monitor> = app.available_monitors().ok()?.into_iter().filter(|monitor| Some(*monitor.position()) != own).collect();
    let remembered = fs::read(file()).ok().and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok()).unwrap_or_default();
    let last = others.iter().find(|monitor| monitor.name().is_some_and(|name| remembered["display"] == name.as_str()));
    last.or(others.first()).cloned()
}

/// Whether there is a TV, and its width by its height, so that the monitor of the DM has the shape of the real screen.
pub fn report(app: &AppHandle) {
    let tv = app.get_webview_window("tv");
    let size = tv.as_ref().and_then(|tv| tv.inner_size().ok()).or_else(|| choose_monitor(app).map(|monitor| *monitor.size()));
    let shape = size.map_or(16. / 9., |size| f64::from(size.width) / f64::from(size.height.max(1)));
    app.state::<Dm>().tell(json!({ "type": "tv", "connected": tv.is_some(), "shape": shape }));
}

pub fn toggle(app: &AppHandle) -> tauri::Result<()> {
    if let Some(tv) = app.get_webview_window("tv") {
        return tv.close();
    }
    let monitor = choose_monitor(app);
    let tv = window(app, "tv").focused(false).inner_size(960., 540.).decorations(monitor.is_none()).build()?;
    without_menu(&tv);
    let teller = app.clone();
    tv.on_window_event(move |event| match event {
        WindowEvent::Resized(_) => report(&teller),
        WindowEvent::Destroyed => {
            *teller.state::<Tv>().listener.lock().unwrap() = None;
            system::keep_awake(&teller, false);
            report(&teller);
        }
        _ => {}
    });
    if let Some(monitor) = monitor {
        tv.set_position(*monitor.position())?;
        tv.set_fullscreen(true)?;
        let _ = files::write_atomically(&file(), json!({ "display": monitor.name() }).to_string().as_bytes());
    }
    tv.show()?;
    system::keep_awake(app, true);
    // The keyboard stays with the DM.
    if let Some(dm) = app.get_webview_window("dm") {
        dm.set_focus()?;
    }
    report(app);
    Ok(())
}
