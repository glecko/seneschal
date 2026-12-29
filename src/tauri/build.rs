use tauri_build::{AppManifest, Attributes, WindowsAttributes};

fn main() {
    // Only these can be called from a page, each from the window that its capability names.
    let commands = AppManifest::new().commands(&["attend", "tv_watch", "print_listen", "print_ready"]);
    let windows = WindowsAttributes::new().app_manifest(include_str!("app.manifest"));
    tauri_build::try_build(Attributes::new().app_manifest(commands).windows_attributes(windows)).expect("the app could not be prepared")
}
