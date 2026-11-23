//! Action dispatcher: a line-for-line port of windows.ps1 Invoke-Action.

use crate::geom::{self, crop_native, drag_nudge, native_space, resolve_coord_space, resolve_vk, rte, scale_element, validate_point, CoordSpace, Element, Monitor};
use crate::imaging::{self, Frame};
use crate::proto::{element_json, error_reply, rect_json, screen_info, Obj};
use crate::win::{self, capture::Capturer, input, uia::Uia};
use base64::Engine;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::{Duration, Instant};

#[derive(Default)]
struct Timing {
    settle_ms: f64,
    capture_ms: f64,
}

pub struct Worker {
    pub dpi: &'static str,
    opened: bool,
    monitors: Vec<Monitor>,
    selected: usize,
    last_elements: Vec<Element>,
    last_elements_monitor: Option<usize>,
    last_elements_title: String,
    has_last_elements: bool,
    /// Per-monitor screenshot size of the last capture: incoming x/y are in that space.
    coord_spaces: HashMap<usize, CoordSpace>,
    last_thumbs: HashMap<usize, Vec<u8>>,
    cap: Capturer,
    uia: Option<Uia>,
    timing: Timing,
}

fn num(a: &Value, k: &str) -> Option<f64> {
    a.get(k).and_then(Value::as_f64)
}
fn int(a: &Value, k: &str) -> Option<i64> {
    a.get(k).and_then(|v| v.as_i64().or_else(|| v.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64)))
}
fn string<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str)
}
fn flag(a: &Value, k: &str) -> Option<bool> {
    a.get(k).filter(|v| !v.is_null()).map(|v| v.as_bool().unwrap_or(true))
}
fn sleep_ms(ms: i64) {
    if ms > 0 {
        std::thread::sleep(Duration::from_millis(ms as u64));
    }
}
fn ms_since(t: Instant) -> f64 {
    (t.elapsed().as_secs_f64() * 10000.0).round() / 10.0
}

impl Worker {
    pub fn new(dpi: &'static str) -> Worker {
        Worker {
            dpi,
            opened: false,
            monitors: Vec::new(),
            selected: 0,
            last_elements: Vec::new(),
            last_elements_monitor: None,
            last_elements_title: String::new(),
            has_last_elements: false,
            coord_spaces: HashMap::new(),
            last_thumbs: HashMap::new(),
            cap: Capturer::new(),
            uia: None,
            timing: Timing::default(),
        }
    }

    /// Returns (reply, stop_loop).
    pub fn handle_line(&mut self, line: &str) -> (Obj, bool) {
        let started = Instant::now();
        self.timing = Timing::default();
        let parsed: Result<Value, String> = serde_json::from_str(line).map_err(|e| format!("Invalid JSON command: {e}"));
        let is_stop = parsed.as_ref().map(|a| string(a, "action") == Some("stop")).unwrap_or(false);
        match parsed.and_then(|a| self.invoke(&a)) {
            Ok(mut reply) => {
                let total = ms_since(started);
                let t = &self.timing;
                reply.insert(
                    "workerTiming".into(),
                    json!({
                        "actionMs": ((total - t.settle_ms - t.capture_ms).max(0.0) * 10.0).round() / 10.0,
                        "settleMs": (t.settle_ms * 10.0).round() / 10.0,
                        "captureMs": (t.capture_ms * 10.0).round() / 10.0,
                        "captureBackend": if t.capture_ms > 0.0 { self.cap.last_backend } else { "none" },
                    }),
                );
                (reply, is_stop)
            }
            Err(e) => {
                self.opened = false;
                self.monitors.clear();
                self.selected = 0;
                self.last_elements.clear();
                self.last_elements_monitor = None;
                self.has_last_elements = false;
                (error_reply(&e, self.dpi), false)
            }
        }
    }

    fn settle(&mut self, ms: i64) {
        let t = Instant::now();
        sleep_ms(ms);
        self.timing.settle_ms += ms_since(t);
    }

    fn select_monitor(&mut self, index: Option<&Value>) -> Result<Monitor, String> {
        const BAD: &str = "Unknown monitor; use IDs from list_monitors in this session";
        let idx = index.and_then(Value::as_u64).ok_or(BAD)? as usize;
        if idx >= self.monitors.len() {
            return Err(BAD.into());
        }
        self.selected = idx;
        Ok(self.monitors[idx].clone())
    }

    fn select_index(&mut self, idx: usize) -> Result<Monitor, String> {
        self.select_monitor(Some(&json!(idx)))
    }

    fn coord_space(&self, idx: usize) -> CoordSpace {
        self.coord_spaces.get(&idx).copied().unwrap_or_else(|| native_space(&self.monitors[idx]))
    }

    fn validate_point(&mut self, idx: usize, x: f64, y: f64) -> Result<Monitor, String> {
        let m = self.select_index(idx)?;
        validate_point(&self.coord_space(idx), x, y)?;
        Ok(m)
    }

    fn uia(&mut self) -> Result<&Uia, String> {
        if self.uia.is_none() {
            self.uia = Some(Uia::new()?);
        }
        Ok(self.uia.as_ref().unwrap())
    }

    fn grab(&mut self, m: &Monitor) -> Result<Frame, String> {
        let t = Instant::now();
        let f = self.cap.grab(m);
        self.timing.capture_ms += ms_since(t);
        f
    }

    fn no_capture_reply(&self) -> Obj {
        let mut r = screen_info(&self.monitors, self.selected, &self.coord_space(self.selected), self.dpi);
        r.insert("captured".into(), json!(false));
        r
    }

    fn encode(&mut self, f: &Frame, fmt: &str, quality: i64) -> Result<String, String> {
        let t = Instant::now();
        let bytes = if fmt == "jpeg" { imaging::encode_jpeg(f, quality.clamp(1, 100) as u8)? } else { imaging::encode_png(f)? };
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        self.timing.capture_ms += ms_since(t);
        Ok(b64)
    }

    fn capture_screen(&mut self, draw_marks: bool, fmt: &str, quality: i64, a: &Value) -> Result<Obj, String> {
        if !self.opened || self.monitors.is_empty() {
            return Err("Call open first".into());
        }
        let idx = self.selected;
        let m = self.monitors[idx].clone();
        let mime = if fmt == "jpeg" { "image/jpeg" } else { "image/png" };
        if let Some(crop) = a.get("crop").filter(|c| c.is_object()) {
            return self.capture_crop(&m, crop, fmt, mime, quality);
        }
        let cs = resolve_coord_space(&m, num(a, "scale"), num(a, "maxWidth"));
        let mut frame = self.grab(&m)?;
        let t = Instant::now();
        if draw_marks {
            imaging::draw_marks(&mut frame, &self.last_elements);
        }
        self.last_thumbs.insert(idx, imaging::thumb(&frame));
        let out = if cs.width as usize != frame.width || cs.height as usize != frame.height { imaging::resize(&frame, cs.width as usize, cs.height as usize) } else { frame };
        self.timing.capture_ms += ms_since(t);
        let b64 = self.encode(&out, fmt, quality)?;
        self.coord_spaces.insert(idx, cs);
        let mut r = screen_info(&self.monitors, idx, &cs, self.dpi);
        r.insert("image".into(), json!(b64));
        r.insert("format".into(), json!(fmt));
        r.insert("mimeType".into(), json!(mime));
        Ok(r)
    }

    /// Zoom: crop rect in screenshot pixels of the last full capture, grabbed at native 1:1.
    fn capture_crop(&mut self, m: &Monitor, crop: &Value, fmt: &str, mime: &str, quality: i64) -> Result<Obj, String> {
        let cs = self.coord_space(self.selected);
        let c = crop_native(m, &cs, int(crop, "x").unwrap_or(0), int(crop, "y").unwrap_or(0), int(crop, "width").unwrap_or(0), int(crop, "height").unwrap_or(0))?;
        if c.native.width <= 0 || c.native.height <= 0 {
            return Err("crop is outside the selected monitor screenshot".into());
        }
        let full = self.grab(m)?;
        let n = c.native;
        let region = full.sub(n.x as usize, n.y as usize, n.width as usize, n.height as usize);
        let b64 = self.encode(&region, fmt, quality)?;
        let mut r = screen_info(&self.monitors, self.selected, &cs, self.dpi);
        r.insert("image".into(), json!(b64));
        r.insert("format".into(), json!(fmt));
        r.insert("mimeType".into(), json!(mime));
        r.insert("imageWidth".into(), json!(n.width));
        r.insert("imageHeight".into(), json!(n.height));
        r.insert("crop".into(), rect_json(&c.reported));
        r.insert("cropNative".into(), rect_json(&n));
        Ok(r)
    }

    fn extract_elements(&mut self, window: Option<&str>) -> Result<String, String> {
        let m = self.monitors[self.selected].clone();
        let res = self.uia()?.extract(window, &m)?;
        self.last_elements = res.elements;
        self.last_elements_monitor = Some(self.selected);
        self.last_elements_title = res.window_title.clone();
        self.has_last_elements = true;
        Ok(res.window_title)
    }

    /// `native`: x/y are already native monitor pixels (click_mark centers); otherwise screenshot pixels.
    fn move_pointer(&mut self, x: f64, y: f64, index: Option<usize>, native: bool) -> Result<(), String> {
        let idx = index.unwrap_or(self.selected);
        let (m, (px, py)) = if native {
            let m = self.select_index(idx)?;
            let p = geom::clamp_native(&m, x, y);
            (m, p)
        } else {
            let m = self.validate_point(idx, x, y)?;
            let p = geom::to_native(&m, &self.coord_space(idx), x, y);
            (m, p)
        };
        input::set_cursor(m.left + px, m.top + py)
    }

    fn wait_until(&mut self, a: &Value) -> Result<Obj, String> {
        let cond = string(a, "condition").unwrap_or("").to_string();
        let timeout = int(a, "timeoutMs").unwrap_or(10000);
        let min_changed = num(a, "minChangedPct").unwrap_or(1.5);
        let stable_ms = int(a, "stableMs").unwrap_or(400) as f64;
        let text = string(a, "text").unwrap_or("").to_string();
        let win_filter = string(a, "window").map(str::to_string);
        let idx = self.selected;
        let m = self.monitors[idx].clone();
        let sw = Instant::now();
        let mut result = Obj::new();
        result.insert("condition".into(), json!(cond));
        let mut matched = false;
        // screen_changed baseline: the last frame this session returned for the monitor, so a change
        // that happened during the preceding action still counts; else the first polled frame.
        let mut baseline = self.last_thumbs.get(&idx).cloned();
        result.insert("baseline".into(), json!(if baseline.is_some() { "last_capture" } else { "first_frame" }));
        let mut prev: Option<Vec<u8>> = None;
        let mut prev_at = 0f64;
        let mut stable_since: Option<f64> = None;
        let mut polls = 0;
        let elapsed = |sw: &Instant| sw.elapsed().as_secs_f64() * 1000.0;
        loop {
            polls += 1;
            let now = elapsed(&sw);
            match cond.as_str() {
                "window_title_contains" => {
                    if let Some(t) = win::find_visible_title(&text) {
                        matched = true;
                        result.insert("matchedTitle".into(), json!(t));
                    }
                }
                "element_appears" => {
                    let hit = self.uia().ok().and_then(|u| u.find_by_name(win_filter.as_deref(), &text, &m).ok().flatten());
                    if let Some(h) = hit {
                        matched = true;
                        result.insert("element".into(), json!({ "name": h.name, "controlType": h.control_type, "automationId": h.automation_id }));
                    }
                }
                "screen_changed" => {
                    let th = imaging::thumb(&self.grab(&m)?);
                    match &baseline {
                        None => baseline = Some(th),
                        Some(b) => {
                            let pct = imaging::diff_pct(b, &th);
                            result.insert("changedPct".into(), json!((pct * 100.0).round_ties_even() / 100.0));
                            if pct >= min_changed {
                                matched = true;
                            }
                        }
                    }
                }
                "screen_stable" => {
                    let th = imaging::thumb(&self.grab(&m)?);
                    if let Some(p) = &prev {
                        let pct = imaging::diff_pct(p, &th);
                        result.insert("changedPct".into(), json!((pct * 100.0).round_ties_even() / 100.0));
                        if pct < 0.5 {
                            let since = *stable_since.get_or_insert(prev_at);
                            if now - since >= stable_ms {
                                matched = true;
                            }
                        } else {
                            stable_since = None;
                        }
                    }
                    prev = Some(th);
                    prev_at = now;
                }
                other => return Err(format!("Unsupported wait_until condition: {other}")),
            }
            let el = elapsed(&sw);
            if matched || el >= timeout as f64 {
                break;
            }
            // While stable, wake exactly when stableMs is reached instead of on the next 175 ms tick.
            let until_stable = stable_since.map_or(f64::MAX, |since| since + stable_ms - el);
            sleep_ms((timeout as f64 - el).min(175.0).min(until_stable).max(1.0).ceil() as i64);
        }
        result.insert("matched".into(), json!(matched));
        result.insert("status".into(), json!(if matched { "matched" } else { "timeout" }));
        result.insert("polls".into(), json!(polls));
        result.insert("elapsedMs".into(), json!(elapsed(&sw) as i64));
        // Poll capture time is the action itself here, not a reply capture.
        self.timing.capture_ms = 0.0;
        Ok(result)
    }

    fn click_mark(&mut self, a: &Value, do_capture: bool, fmt: &str, quality: i64) -> Result<Obj, String> {
        let mark = int(a, "mark").ok_or("click_mark requires mark")?;
        if !self.has_last_elements || self.last_elements.is_empty() {
            return Err("No elements captured; call elements first".into());
        }
        let lem = self.last_elements_monitor.unwrap_or(0);
        if let Some(mon) = int(a, "monitor") {
            if mon as usize != lem {
                return Err("Last elements belong to a different monitor; call elements again".into());
            }
        }
        if mark < 1 || mark as usize > self.last_elements.len() {
            return Err(format!("Mark {mark} out of range (1..{})", self.last_elements.len()));
        }
        let m = self.select_index(lem)?;
        let el = self.last_elements[mark as usize - 1].clone();
        self.move_pointer(el.cx as f64, el.cy as f64, None, true)?;
        click(input::LEFTDOWN, input::LEFTUP, || sleep_ms(20))?;
        let settle = int(a, "settleMs").unwrap_or(if do_capture { 150 } else { 0 });
        self.settle(settle);
        let mut reply = if do_capture { self.capture_screen(false, fmt, quality, a)? } else { self.no_capture_reply() };
        // Semantic anchor for task recording/replay self-healing; geometry in current screenshot pixels.
        let scaled = scale_element(&el, &self.coord_space(lem), &m);
        reply.insert(
            "target".into(),
            json!({
                "id": el.id,
                "name": el.name,
                "controlType": el.control_type,
                "automationId": el.automation_id,
                "windowTitle": self.last_elements_title,
                "bounds": rect_json(&scaled.bounds),
                "center": { "x": scaled.cx, "y": scaled.cy },
            }),
        );
        Ok(reply)
    }

    fn invoke(&mut self, a: &Value) -> Result<Obj, String> {
        let act = string(a, "action").unwrap_or("");
        let fmt = if string(a, "format") == Some("jpeg") { "jpeg" } else { "png" };
        let quality = int(a, "quality").unwrap_or(75);
        let do_capture = flag(a, "capture").unwrap_or(true);
        match act {
            "open" => {
                self.monitors = win::monitors()?;
                self.cap.reset();
                self.opened = true;
                self.last_elements.clear();
                self.last_elements_monitor = None;
                self.has_last_elements = false;
                self.coord_spaces.clear();
                self.last_thumbs.clear();
                let initial = a.get("monitor").filter(|v| !v.is_null()).cloned().unwrap_or(json!(0));
                self.select_monitor(Some(&initial))?;
                return if do_capture { self.capture_screen(false, fmt, quality, a) } else { Ok(self.no_capture_reply()) };
            }
            "close" | "stop" => {
                if act == "stop" {
                    input::release_held_inputs();
                }
                self.opened = false;
                self.monitors.clear();
                self.selected = 0;
                self.last_elements.clear();
                self.last_elements_monitor = None;
                self.has_last_elements = false;
                self.coord_spaces.clear();
                self.last_thumbs.clear();
                let mut r = Obj::new();
                r.insert("ok".into(), json!(true));
                if act == "stop" {
                    r.insert("stopped".into(), json!(true));
                }
                r.insert("closed".into(), json!(true));
                r.insert("dpiAwareness".into(), json!(self.dpi));
                r.insert("worker".into(), json!(crate::proto::WORKER));
                return Ok(r);
            }
            _ => {}
        }
        if !self.opened {
            return Err("Call open first".into());
        }
        if act == "click_mark" {
            return self.click_mark(a, do_capture, fmt, quality);
        }
        if act == "select_monitor" {
            if a.get("monitor").map_or(true, Value::is_null) {
                return Err("select_monitor requires monitor".into());
            }
            self.select_monitor(a.get("monitor"))?;
            return if do_capture { self.capture_screen(false, fmt, quality, a) } else { Ok(self.no_capture_reply()) };
        } else if a.get("monitor").is_some_and(|v| !v.is_null()) {
            self.select_monitor(a.get("monitor"))?;
        }
        match act {
            "list_monitors" => return if do_capture { self.capture_screen(false, fmt, quality, a) } else { Ok(self.no_capture_reply()) },
            "elements" => {
                let marks = flag(a, "marks").unwrap_or(false);
                let title = self.extract_elements(string(a, "window"))?;
                let mut reply = if do_capture { self.capture_screen(marks, fmt, quality, a)? } else { self.no_capture_reply() };
                let (cs, m) = (self.coord_space(self.selected), self.monitors[self.selected].clone());
                let els: Vec<Value> = self.last_elements.iter().map(|e| element_json(&scale_element(e, &cs, &m))).collect();
                reply.insert("elementsCount".into(), json!(els.len()));
                reply.insert("elements".into(), Value::Array(els));
                reply.insert("windowTitle".into(), json!(title));
                return Ok(reply);
            }
            "screenshot" => {
                let marks = flag(a, "marks").unwrap_or(false);
                if marks && (!self.has_last_elements || self.last_elements_monitor != Some(self.selected)) {
                    self.extract_elements(None)?;
                }
                return if do_capture { self.capture_screen(marks, fmt, quality, a) } else { Ok(self.no_capture_reply()) };
            }
            "move" | "click" | "double_click" | "right_click" | "drag" | "scroll" | "type" | "key" | "wait" | "wait_until" => {}
            other => return Err(format!("Unsupported action: {other}")),
        }
        let origin = self.selected;
        let mut dest = origin;
        let (x, y) = (num(a, "x"), num(a, "y"));
        if act == "drag" {
            dest = match a.get("toMonitor").filter(|v| !v.is_null()) {
                Some(v) => v.as_u64().filter(|&i| (i as usize) < self.monitors.len()).ok_or("Unknown monitor; use IDs from list_monitors in this session")? as usize,
                None => origin,
            };
            self.validate_point(origin, x.ok_or("drag requires x")?, y.ok_or("drag requires y")?)?;
            self.validate_point(dest, num(a, "toX").ok_or("drag requires toX")?, num(a, "toY").ok_or("drag requires toY")?)?;
            self.select_index(origin)?;
        }
        if matches!(act, "click" | "double_click" | "right_click" | "move" | "drag") || (act == "scroll" && x.is_some() && y.is_some()) {
            self.move_pointer(x.ok_or(format!("{act} requires x"))?, y.ok_or(format!("{act} requires y"))?, None, false)?;
        }
        let mut extra: Option<Obj> = None;
        match act {
            "click" | "double_click" | "right_click" => {
                let (down, up) = if act == "right_click" { (input::RIGHTDOWN, input::RIGHTUP) } else { (input::LEFTDOWN, input::LEFTUP) };
                for _ in 0..if act == "double_click" { 2 } else { 1 } {
                    click(down, up, || sleep_ms(20))?;
                }
            }
            "drag" => {
                let (x, y) = (x.unwrap(), y.unwrap());
                let (tx, ty) = (num(a, "toX").unwrap(), num(a, "toY").unwrap());
                let nudge = drag_nudge(&self.coord_space(origin), x);
                let mut inner = Ok(());
                input::send(&[input::mouse(input::LEFTDOWN, 0)], false)?;
                sleep_ms(30);
                inner = inner.and_then(|_| self.move_pointer(x + nudge, y, Some(origin), false));
                if inner.is_ok() {
                    sleep_ms(50);
                    inner = self.move_pointer(tx, ty, Some(dest), false);
                    sleep_ms(50);
                }
                let up = input::send(&[input::mouse(input::LEFTUP, 0)], false);
                inner?;
                up?;
            }
            "type" => {
                if flag(a, "clearFirst").unwrap_or(false) {
                    input::send_chord(&[0x11, 0x41])?;
                    input::send_chord(&[0x08])?;
                }
                input::send_text(string(a, "text").unwrap_or(""))?;
            }
            "key" => {
                let keys = a.get("keys").and_then(Value::as_array).ok_or("key requires keys")?;
                let vks = keys.iter().map(|k| resolve_vk(k.as_str().unwrap_or(""))).collect::<Result<Vec<u16>, String>>()?;
                let repeat = int(a, "repeat").unwrap_or(1).clamp(1, 50);
                for _ in 0..repeat {
                    input::send_chord(&vks)?;
                }
            }
            "scroll" => {
                let dx = num(a, "dx").map(rte).unwrap_or(0) as i32;
                let dy = num(a, "dy").map(rte).unwrap_or(0) as i32;
                if dy != 0 {
                    input::send(&[input::mouse(input::WHEEL, -dy)], false)?;
                }
                if dx != 0 {
                    input::send(&[input::mouse(input::HWHEEL, dx)], false)?;
                }
            }
            "wait" => sleep_ms(int(a, "ms").unwrap_or(250)),
            "wait_until" => extra = Some(self.wait_until(a)?),
            _ => {}
        }
        let read_only = matches!(act, "wait" | "wait_until");
        let settle = int(a, "settleMs").unwrap_or(if !do_capture || read_only { 0 } else { 150 });
        self.settle(settle);
        if let Some(expect) = a.get("expect").filter(|e| string(e, "kind") == Some("window_title_contains")) {
            let want = string(expect, "text").unwrap_or("");
            let fg = win::foreground_title();
            if fg.as_deref().map_or(true, |t| !geom::contains_ci(t, want)) {
                let mut fail = self.capture_screen(false, fmt, quality, a)?;
                fail.insert("status".into(), json!("expectation_failed"));
                fail.insert("error".into(), json!(format!("Foreground window title '{}' did not contain '{}'", fg.unwrap_or_default(), want)));
                return Ok(fail);
            }
        }
        let mut reply = if do_capture { self.capture_screen(false, fmt, quality, a)? } else { self.no_capture_reply() };
        if let Some(e) = extra {
            reply.extend(e);
        }
        Ok(reply)
    }
}

/// Button down, hold, and always button up.
fn click(down: u32, up: u32, hold: impl FnOnce()) -> Result<(), String> {
    input::send(&[input::mouse(down, 0)], false)?;
    hold();
    input::send(&[input::mouse(up, 0)], false)
}
