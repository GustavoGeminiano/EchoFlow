//! Win32 plumbing: DPI awareness, monitors, top-level windows, input, capture and UIA3.

pub mod capture;
pub mod input;
pub mod uia;

use crate::geom::{sort_monitors, Monitor};
use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW};
use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetWindowRect, GetWindowTextLengthW, GetWindowTextW, IsIconic, IsWindowVisible, SetProcessDPIAware,
};

pub fn init_dpi() -> &'static str {
    unsafe {
        if SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2).is_ok() {
            "per-monitor-v2"
        } else if SetProcessDPIAware().as_bool() {
            "system"
        } else {
            "unaware"
        }
    }
}

unsafe extern "system" fn monitor_cb(hmon: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
    let list = unsafe { &mut *(data.0 as *mut Vec<Monitor>) };
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
    if unsafe { GetMonitorInfoW(hmon, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO) }.as_bool() {
        let r = info.monitorInfo.rcMonitor;
        let len = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
        list.push(Monitor {
            device_name: String::from_utf16_lossy(&info.szDevice[..len]),
            primary: info.monitorInfo.dwFlags & 1 != 0,
            left: r.left,
            top: r.top,
            width: r.right - r.left,
            height: r.bottom - r.top,
        });
    }
    true.into()
}

pub fn monitors() -> Result<Vec<Monitor>, String> {
    let mut list: Vec<Monitor> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(monitor_cb), LPARAM(&mut list as *mut Vec<Monitor> as isize));
    }
    if list.is_empty() {
        return Err("No monitor was found".into());
    }
    sort_monitors(&mut list);
    Ok(list)
}

pub fn window_title(hwnd: HWND) -> String {
    unsafe {
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return String::new();
        }
        let mut buf = vec![0u16; len as usize + 1];
        let n = GetWindowTextW(hwnd, &mut buf);
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }
}

pub fn foreground_title() -> Option<String> {
    let fg = unsafe { GetForegroundWindow() };
    if fg.is_invalid() { None } else { Some(window_title(fg)) }
}

pub struct TopWindow {
    pub hwnd: HWND,
    pub title: String,
    pub rect: RECT,
}

unsafe extern "system" fn windows_cb(hwnd: HWND, data: LPARAM) -> BOOL {
    let list = unsafe { &mut *(data.0 as *mut Vec<TopWindow>) };
    unsafe {
        if IsWindowVisible(hwnd).as_bool() && !IsIconic(hwnd).as_bool() {
            let title = window_title(hwnd);
            if !title.is_empty() {
                let mut rect = RECT::default();
                let _ = GetWindowRect(hwnd, &mut rect);
                list.push(TopWindow { hwnd, title, rect });
            }
        }
    }
    true.into()
}

/// Visible, non-minimized, titled top-level windows in z-order.
pub fn top_windows() -> Vec<TopWindow> {
    let mut list: Vec<TopWindow> = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(windows_cb), LPARAM(&mut list as *mut Vec<TopWindow> as isize));
    }
    list
}

/// Foreground title first, then any visible non-minimized top-level window.
pub fn find_visible_title(needle: &str) -> Option<String> {
    if let Some(t) = foreground_title() {
        if crate::geom::contains_ci(&t, needle) {
            return Some(t);
        }
    }
    top_windows().into_iter().find(|w| crate::geom::contains_ci(&w.title, needle)).map(|w| w.title)
}
