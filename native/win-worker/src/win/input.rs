use windows::Win32::Foundation::GetLastError;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYBD_EVENT_FLAGS, MOUSEINPUT, MOUSE_EVENT_FLAGS, VIRTUAL_KEY, VK_RBUTTON,
};
use windows::Win32::UI::WindowsAndMessaging::SetCursorPos;

pub const LEFTDOWN: u32 = 0x0002;
pub const LEFTUP: u32 = 0x0004;
pub const RIGHTDOWN: u32 = 0x0008;
pub const RIGHTUP: u32 = 0x0010;
pub const MIDDLEUP: u32 = 0x0040;
pub const WHEEL: u32 = 0x0800;
pub const HWHEEL: u32 = 0x1000;
const KEYUP: u32 = 0x0002;
const EXTENDED: u32 = 0x0001;
const UNICODE: u32 = 0x0004;

pub fn mouse(flags: u32, data: i32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: data as u32, dwFlags: MOUSE_EVENT_FLAGS(flags), time: 0, dwExtraInfo: 0 } },
    }
}

pub fn key(vk: u16, scan: u16, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: VIRTUAL_KEY(vk), wScan: scan, dwFlags: KEYBD_EVENT_FLAGS(flags), time: 0, dwExtraInfo: 0 } },
    }
}

pub fn send(inputs: &[INPUT], ignore_failure: bool) -> Result<(), String> {
    let sent = unsafe { SendInput(inputs, std::mem::size_of::<INPUT>() as i32) };
    if !ignore_failure && sent as usize != inputs.len() {
        let err = unsafe { GetLastError() }.0;
        return Err(format!("SendInput sent {sent} of {} events (Win32 error {err})", inputs.len()));
    }
    Ok(())
}

/// Key-ups for every modifier plus mouse-button ups, so an interrupted action never leaves input held.
/// A right-up with no button held opens a context menu under the cursor, so it is sent only when needed.
fn release_inputs(right_down: bool) -> Vec<INPUT> {
    let mut inputs = vec![
        key(0x11, 0, KEYUP),
        key(0xA2, 0, KEYUP),
        key(0xA3, 0, KEYUP | EXTENDED),
        key(0x10, 0, KEYUP),
        key(0xA0, 0, KEYUP),
        key(0xA1, 0, KEYUP),
        key(0x12, 0, KEYUP),
        key(0xA4, 0, KEYUP),
        key(0xA5, 0, KEYUP | EXTENDED),
        mouse(LEFTUP, 0),
        mouse(MIDDLEUP, 0),
    ];
    if right_down {
        inputs.push(mouse(RIGHTUP, 0));
    }
    inputs
}

pub fn release_held_inputs() {
    let right_down = unsafe { GetAsyncKeyState(VK_RBUTTON.0 as i32) } < 0;
    let _ = send(&release_inputs(right_down), true);
}

pub fn set_cursor(x: i32, y: i32) -> Result<(), String> {
    unsafe { SetCursorPos(x, y) }.map_err(|_| format!("SetCursorPos({x}, {y}) failed (Win32 error {})", unsafe { GetLastError() }.0))
}

/// One down/up pair per UTF-16 unit (KEYEVENTF_UNICODE); newline becomes VK_RETURN. 128 events per SendInput.
pub fn send_text(text: &str) -> Result<(), String> {
    let mut all = Vec::with_capacity(text.len() * 2);
    for u in text.encode_utf16() {
        if u == '\n' as u16 {
            all.push(key(0x0D, 0, 0));
            all.push(key(0x0D, 0, KEYUP));
        } else {
            all.push(key(0, u, UNICODE));
            all.push(key(0, u, UNICODE | KEYUP));
        }
    }
    for chunk in all.chunks(128) {
        send(chunk, false)?;
    }
    Ok(())
}

/// Presses keys in order and always releases the pressed ones in reverse.
pub fn send_chord(vks: &[u16]) -> Result<(), String> {
    let mut pressed: Vec<u16> = Vec::with_capacity(vks.len());
    let mut result = Ok(());
    for &vk in vks {
        if let Err(e) = send(&[key(vk, 0, 0)], false) {
            result = Err(e);
            break;
        }
        pressed.push(vk);
    }
    for &vk in pressed.iter().rev() {
        let r = send(&[key(vk, 0, KEYUP)], false);
        if result.is_ok() {
            result = r;
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mouse_flags(inputs: &[INPUT]) -> Vec<u32> {
        inputs.iter().filter(|i| i.r#type == INPUT_MOUSE).map(|i| unsafe { i.Anonymous.mi.dwFlags.0 }).collect()
    }

    #[test]
    fn right_up_is_sent_only_when_the_button_is_down() {
        let idle = release_inputs(false);
        assert_eq!(idle.len(), 11);
        assert_eq!(mouse_flags(&idle), [LEFTUP, MIDDLEUP]);
        let held = release_inputs(true);
        assert_eq!(held.len(), 12);
        assert_eq!(mouse_flags(&held), [LEFTUP, MIDDLEUP, RIGHTUP]);
    }
}
