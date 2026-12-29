//! What is asked of Windows itself.

use std::path::Path;

use serde_json::{Value, json};
use tauri::{AppHandle, Manager};
use windows::{
    Win32::{
        Foundation::HWND,
        System::{
            Com::{CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize},
            Power::{ES_CONTINUOUS, ES_DISPLAY_REQUIRED, SetThreadExecutionState},
        },
        UI::{
            Shell::{
                FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FOLDERID_Documents, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS,
                FileOpenDialog, IFileOpenDialog, IShellItem, KF_FLAG_DEFAULT, SHCreateItemFromParsingName, SHFILEOPSTRUCTW, SHFileOperationW, SHGetKnownFolderItem,
                SIGDN_FILESYSPATH, ShellExecuteW,
            },
            WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW, SW_SHOWNORMAL},
        },
    },
    core::{HSTRING, PCWSTR, w},
};

use crate::calls::{Answer, say};

/// To the recycle bin, from where it can be recovered by hand.
pub fn trash(file: &Path) -> Result<(), String> {
    // A list of names, which ends with an empty one.
    let names: Vec<u16> = file.to_string_lossy().encode_utf16().chain([0, 0]).collect();
    let mut what = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(names.as_ptr()),
        fFlags: (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOF_WANTNUKEWARNING).0 as u16,
        ..Default::default()
    };
    let result = unsafe { SHFileOperationW(&mut what) };
    if result == 0 && !what.fAnyOperationsAborted.as_bool() { Ok(()) } else { Err(format!("could not be recycled: {result}")) }
}

/// `{ html, text }`
pub fn copy(what: &Value) -> Result<(), String> {
    let part = |name: &str| what[name].as_str().unwrap_or_default().to_owned();
    arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set_html(part("html"), Some(part("text")))).map_err(say)
}

fn open(what: &HSTRING) -> Result<(), String> {
    let result = unsafe { ShellExecuteW(None, w!("open"), what, None, None, SW_SHOWNORMAL) };
    // Up to 32 it is an error, and not an instance of anything.
    if result.0 as isize > 32 { Ok(()) } else { Err(format!("could not be opened: {}", result.0 as isize)) }
}

pub fn open_link(url: &str) -> Result<(), String> {
    if url.starts_with("https://") || url.starts_with("http://") { open(&HSTRING::from(url)) } else { Err("not a web page".into()) }
}

pub fn open_folder(folder: &Path) -> Result<(), String> {
    if folder.is_dir() { open(&HSTRING::from(folder)) } else { Err("not a folder".into()) }
}

/// Keeps the screens on while there is a TV. Windows forgets it with the thread that asked, so it has to be the main one.
pub fn keep_awake(app: &AppHandle, on: bool) {
    let _ = app.run_on_main_thread(move || unsafe {
        SetThreadExecutionState(if on { ES_CONTINUOUS | ES_DISPLAY_REQUIRED } else { ES_CONTINUOUS });
    });
}

pub fn complain(title: &str, text: &str) {
    unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from(title), MB_OK | MB_ICONERROR) };
}

/// Null when none was chosen.
pub fn choose_folder(app: &AppHandle, title: &str, button: &str, start: Option<&str>) -> Answer {
    let owner = app.get_webview_window("dm").and_then(|dm| dm.hwnd().ok());
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().map_err(say)?;
        let chosen = ask_folder(owner, title, button, start);
        CoUninitialize();
        chosen.map(|folder| json!(folder)).map_err(say)
    }
}

unsafe fn ask_folder(owner: Option<HWND>, title: &str, button: &str, start: Option<&str>) -> windows::core::Result<Option<String>> {
    unsafe {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetOptions(dialog.GetOptions()? | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM)?;
        dialog.SetTitle(&HSTRING::from(title))?;
        dialog.SetOkButtonLabel(&HSTRING::from(button))?;
        let last = start.and_then(|start| SHCreateItemFromParsingName::<_, _, IShellItem>(&HSTRING::from(start), None).ok());
        if let Some(folder) = last.or_else(|| SHGetKnownFolderItem(&FOLDERID_Documents, KF_FLAG_DEFAULT, None).ok()) {
            dialog.SetFolder(&folder)?;
        }
        // Closing it without choosing is an error for Windows, but not for us.
        if dialog.Show(owner).is_err() {
            return Ok(None);
        }
        let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let folder = path.to_string();
        CoTaskMemFree(Some(path.0 as *const _));
        Ok(Some(folder?))
    }
}
