//! The buttons of the DM window. The page draws them; a strip on top, which cannot be seen, tells Windows what each one is.
//! So they behave like those of any window: resting on the middle one offers the layouts of Windows 11.

use std::sync::{
    OnceLock,
    atomic::{AtomicIsize, AtomicU32, Ordering::Relaxed},
};

use serde_json::json;
use tauri::{AppHandle, Manager, WebviewWindow};
use windows::{
    Win32::{
        Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            Controls::WM_MOUSELEAVE,
            HiDpi::GetDpiForWindow,
            Input::KeyboardAndMouse::{TME_LEAVE, TME_NONCLIENT, TRACKMOUSEEVENT, TrackMouseEvent},
            Shell::{DefSubclassProc, SetWindowSubclass},
            WindowsAndMessaging::*,
        },
    },
    core::w,
};

use crate::Dm;

/// The same as in `dm.css`.
const WIDTH: i32 = 46 * 3;
const HEIGHT: i32 = 47;
/// What stays free above, to change the size of the window from there. The other edges are outside of what is seen.
const EDGE: i32 = 5;

static APP: OnceLock<AppHandle> = OnceLock::new();
static STRIP: AtomicIsize = AtomicIsize::new(0);
/// The button under the pointer and the one being pressed, as Windows calls them. 0 is none.
static OVER: AtomicU32 = AtomicU32::new(0);
static DOWN: AtomicU32 = AtomicU32::new(0);

pub fn attach(window: &WebviewWindow) {
    let _ = APP.set(window.app_handle().clone());
    if let Err(error) = window.hwnd().map_err(|e| e.to_string()).and_then(|top| unsafe { create(top) }.map_err(|e| e.to_string())) {
        eprintln!("the window has no buttons: {error}");
    }
}

/// Tells the page how to draw them.
pub fn report(app: &AppHandle) {
    let name = |button: u32| match button {
        HTMINBUTTON => "minimize",
        HTMAXBUTTON => "maximize",
        HTCLOSE => "close",
        _ => "",
    };
    let maximized = app.get_webview_window("dm").and_then(|dm| dm.hwnd().ok()).is_some_and(|top| unsafe { IsZoomed(top) }.as_bool());
    app.state::<Dm>().tell(json!({ "type": "buttons", "over": name(OVER.load(Relaxed)), "down": name(DOWN.load(Relaxed)), "maximized": maximized }));
}

fn become_(over: u32, down: u32) {
    // Both, always.
    let changed = (OVER.swap(over, Relaxed) != over) | (DOWN.swap(down, Relaxed) != down);
    if let (true, Some(app)) = (changed, APP.get()) {
        report(app);
    }
}

unsafe fn create(top: HWND) -> windows::core::Result<()> {
    unsafe {
        let instance = GetModuleHandleW(None)?.into();
        let class = w!("SeneschalCaption");
        RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(strip), hInstance: instance, lpszClassName: class, hCursor: LoadCursorW(None, IDC_ARROW)?, ..Default::default() });
        let strip = CreateWindowExW(WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP, class, w!(""), WS_CHILD, 0, 0, 0, 0, Some(top), None, Some(instance), None)?;
        SetLayeredWindowAttributes(strip, COLORREF(0), 255, LWA_ALPHA)?;
        STRIP.store(strip.0 as isize, Relaxed);
        SetWindowSubclass(top, Some(follow), 1, 0).ok()?;
        place(top)
    }
}

unsafe fn place(top: HWND) -> windows::core::Result<()> {
    unsafe {
        let mut inside = RECT::default();
        GetClientRect(top, &mut inside)?;
        let scaled = |length: i32| length * GetDpiForWindow(top) as i32 / 96;
        let strip = HWND(STRIP.load(Relaxed) as _);
        SetWindowPos(strip, Some(HWND_TOP), inside.right - scaled(WIDTH), 0, scaled(WIDTH), scaled(HEIGHT), SWP_NOACTIVATE | SWP_SHOWWINDOW)
    }
}

/// Listens to the window itself, to stay in its corner.
unsafe extern "system" fn follow(top: HWND, message: u32, w: WPARAM, l: LPARAM, _: usize, _: usize) -> LRESULT {
    unsafe {
        let result = DefSubclassProc(top, message, w, l);
        if message == WM_SIZE || message == WM_DPICHANGED {
            let _ = place(top);
            if let Some(app) = APP.get() {
                report(app);
            }
        }
        result
    }
}

/// Which button is at a point of the screen.
unsafe fn button_at(strip: HWND, l: LPARAM) -> i32 {
    unsafe {
        let (x, y) = ((l.0 & 0xffff) as i16 as i32, (l.0 >> 16 & 0xffff) as i16 as i32);
        let mut area = RECT::default();
        let _ = GetWindowRect(strip, &mut area);
        let edge = EDGE * GetDpiForWindow(strip) as i32 / 96;
        let maximized = GetParent(strip).is_ok_and(|top| IsZoomed(top).as_bool());
        if !maximized && y < area.top + edge {
            return HTTRANSPARENT;
        }
        match (x - area.left) * 3 / (area.right - area.left).max(1) {
            0 => HTMINBUTTON as i32,
            1 => HTMAXBUTTON as i32,
            _ => HTCLOSE as i32,
        }
    }
}

unsafe extern "system" fn strip(strip: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        let button = w.0 as u32;
        match message {
            WM_NCHITTEST => return LRESULT(button_at(strip, l) as isize),
            WM_NCMOUSEMOVE => {
                let mut tracking = TRACKMOUSEEVENT { cbSize: size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE | TME_NONCLIENT, hwndTrack: strip, dwHoverTime: 0 };
                let _ = TrackMouseEvent(&mut tracking);
                let down = DOWN.load(Relaxed);
                become_(button, if down == button { down } else { 0 });
            }
            WM_NCMOUSELEAVE | WM_MOUSELEAVE => become_(0, 0),
            // Windows would draw its own old buttons.
            WM_NCLBUTTONDOWN | WM_NCLBUTTONDBLCLK => {
                become_(button, button);
                return LRESULT(0);
            }
            WM_NCLBUTTONUP => {
                let pressed = DOWN.load(Relaxed) == button;
                become_(button, 0);
                if let (true, Ok(top)) = (pressed, GetParent(strip)) {
                    let order = match button {
                        HTMINBUTTON => SC_MINIMIZE,
                        HTMAXBUTTON if IsZoomed(top).as_bool() => SC_RESTORE,
                        HTMAXBUTTON => SC_MAXIMIZE,
                        _ => SC_CLOSE,
                    };
                    let _ = PostMessageW(Some(top), WM_SYSCOMMAND, WPARAM(order as usize), l);
                }
                return LRESULT(0);
            }
            _ => {}
        }
        DefWindowProcW(strip, message, w, l)
    }
}
