//! echoflow-win-worker: native Windows desktop worker speaking the windows.ps1 JSON-lines protocol.

mod geom;
mod imaging;
mod proto;
#[cfg(windows)]
mod win;
#[cfg(windows)]
mod worker;

#[cfg(windows)]
fn main() {
    use std::io::{BufRead, Write};
    let release_only = std::env::args().skip(1).any(|a| a.eq_ignore_ascii_case("-ReleaseOnly") || a == "--release-only")
        || std::env::var("ECHOFLOW_RELEASE_ONLY").as_deref() == Ok("1");
    if release_only {
        win::input::release_held_inputs();
        std::process::exit(0);
    }
    let dpi = win::init_dpi();
    unsafe {
        let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
    }
    let mut worker = worker::Worker::new(dpi);
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        // Strip a UTF-8 BOM some shells prepend to the first line.
        let line = line.trim_start_matches('\u{feff}');
        if line.trim().is_empty() {
            continue;
        }
        let (reply, stop) = worker.handle_line(line);
        let mut out = stdout.lock();
        if writeln!(out, "{}", proto::serialize_reply(reply)).and_then(|_| out.flush()).is_err() || stop {
            break;
        }
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("echoflow-win-worker only runs on Windows; use scripts/desktop/portal.py elsewhere");
    std::process::exit(2);
}
