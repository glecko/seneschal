//! The shell: windows, files, media and printing. What they are about is only known to `src/main/worker.ts`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod calls;
mod caption;
mod files;
mod media;
mod print;
mod system;
mod tv;

use std::{
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};

use serde_json::{Value, json};
use tauri::{
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry,
    ipc::Channel,
    webview::{NewWindowResponse, PageLoadEvent},
    window::Color,
};

/// How long the page may take to save before the app closes all the same.
const PATIENCE: Duration = Duration::from_secs(5);

/// What the window of the DM listens to, and the word that lets it call.
#[derive(Default)]
pub struct Dm(Mutex<Option<(Channel<Value>, String)>>);

impl Dm {
    /// False when nobody is listening yet.
    pub fn tell(&self, message: Value) -> bool {
        self.0.lock().unwrap().as_ref().is_some_and(|(channel, _)| channel.send(message).is_ok())
    }

    pub fn knows(&self, word: &str) -> bool {
        self.0.lock().unwrap().as_ref().is_some_and(|(_, own)| own == word)
    }
}

/// Campaigns and rules are part of the app's folder, and the program is somewhere inside it: at the top, or where it is built.
pub fn root() -> PathBuf {
    let program = std::env::current_exe().expect("Windows knows where the program is");
    let own = program.parent().expect("a program is in a folder");
    own.ancestors().find(|folder| folder.join("wod_system").is_dir()).unwrap_or(own).to_path_buf()
}

/// What this PC remembers. It never goes into the campaign folder.
pub fn data() -> PathBuf {
    PathBuf::from(std::env::var_os("APPDATA").expect("Windows always has it")).join("Seneschal")
}

/// Whoever asks gets the word that its worker needs to call. A page that is loaded again takes the place of the one before.
#[tauri::command]
fn attend(app: AppHandle, dm: State<Dm>, channel: Channel<Value>) -> String {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).expect("Windows gives random numbers");
    let word: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    *dm.0.lock().unwrap() = Some((channel, word.clone()));
    tv::report(&app);
    caption::report(&app);
    word
}

/// Any window of the app. None ever leaves its own page or opens another.
pub fn window<'a>(app: &'a AppHandle, label: &str) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("{label}/index.html").into()))
        .title("Seneschal")
        .visible(false)
        .background_color(Color(0, 0, 0, 255))
        .data_directory(data().join("webview"))
        .browser_accelerator_keys(false)
        // Files are dropped on the page, not on the window.
        .disable_drag_drop_handler()
        .on_navigation(|url| matches!(url.host_str(), Some("tauri.localhost")) || cfg!(debug_assertions) && matches!(url.host_str(), Some("localhost")))
        .on_new_window(|_, _| NewWindowResponse::Deny)
}

/// The browser's own menu has nothing that is of use here.
pub fn without_menu(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| unsafe {
        if let Ok(settings) = webview.controller().CoreWebView2().and_then(|core| core.Settings()) {
            let _ = settings.SetAreDefaultContextMenusEnabled(cfg!(debug_assertions));
        }
    });
}

fn open_dm(app: &AppHandle) -> tauri::Result<()> {
    let dm = window(app, "dm")
        .inner_size(1366., 768.)
        .min_inner_size(900., 540.)
        .background_color(Color(0x14, 0x1b, 0x18, 255))
        .decorations(false)
        .shadow(true)
        .on_page_load(|window, page| {
            if page.event() == PageLoadEvent::Finished && !window.is_visible().unwrap_or(true) {
                let _ = window.maximize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        })
        .build()?;
    without_menu(&dm);
    caption::attach(&dm);
    let app = app.clone();
    dm.on_window_event(move |event| match event {
        // The monitors may have changed, and the folder cannot always be watched, as on some network drives.
        WindowEvent::Focused(true) => {
            tv::report(&app);
            app.state::<Dm>().tell(json!({ "type": "focus" }));
        }
        // What was just changed is saved first.
        WindowEvent::CloseRequested { api, .. } if app.state::<Dm>().tell(json!({ "type": "closing" })) => {
            api.prevent_close();
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(PATIENCE);
                app.exit(0);
            });
        }
        WindowEvent::Destroyed => app.exit(0),
        _ => {}
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // Two copies of the app would fight over the same files.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(dm) = app.get_webview_window("dm") {
                let _ = dm.unminimize();
                let _ = dm.set_focus();
            }
        }))
        .manage(Dm::default())
        .manage(tv::Tv::default())
        .manage(media::Tokens::default())
        .manage(files::Watchers::default())
        .manage(print::Printing::default())
        .register_asynchronous_uri_scheme_protocol("core", calls::answer)
        .register_asynchronous_uri_scheme_protocol("seneschal", media::serve)
        .invoke_handler(tauri::generate_handler![attend, tv::tv_watch, print::print_listen, print::print_ready])
        .setup(|app| Ok(open_dm(app.handle())?))
        .run(tauri::generate_context!())
        .expect("the app could not start");
}
