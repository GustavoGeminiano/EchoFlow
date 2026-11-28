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
    fn move_pointer(&mut self, x: f64, y: f64, index: Option<usize>, native: bool, glide_ms: u64) -> Result<(), String> {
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
        let abs_x = m.left + px;
        let abs_y = m.top + py;
        if glide_ms > 0 && !self.abort_file_exists() {
            if let Some((cx, cy)) = input::get_cursor() {
                let (pts, dur_ms) = geom::plan_glide_points(cx as f64, cy as f64, abs_x as f64, abs_y as f64, glide_ms, 12);
                if pts.len() > 1 && dur_ms > 0 {
                    let step_ms = (dur_ms / pts.len() as u64).max(8) as i64;
                    for &(gx, gy) in &pts[..pts.len() - 1] {
                        if self.abort_file_exists() {
                            break;
                        }
                        let _ = input::set_cursor(gx, gy);
                        if self.sleep_abortable(step_ms) {
                            break;
                        }
                    }
                }
            }
        }
        input::set_cursor(abs_x, abs_y)
    }

    fn abort_file_exists(&self) -> bool {
        std::env::var("ECHOFLOW_ABORT_FILE")
            .ok()
            .filter(|p| !p.trim().is_empty())
            .is_some_and(|p| std::path::Path::new(&p).exists())
    }

    fn sleep_abortable(&self, ms: i64) -> bool {
        let total = ms.max(0) as u64;
        let deadline = Instant::now() + Duration::from_millis(total);
        loop {
            if self.abort_file_exists() {
                return true;
            }
            let now = Instant::now();
            if now >= deadline {
                return false;
            }
            let slice = deadline.duration_since(now).as_millis().min(40).max(1) as i64;
            sleep_ms(slice);
        }
    }

    fn grab_roi_thumb(&mut self, m: &Monitor, idx: usize, roi: &Value) -> Result<Vec<u8>, String> {
        let cs = self.coord_space(idx);
        let c = crop_native(
            m,
            &cs,
            int(roi, "x").unwrap_or(0),
            int(roi, "y").unwrap_or(0),
            int(roi, "width").unwrap_or(0),
            int(roi, "height").unwrap_or(0),
        )
        .map_err(|_| "roi origin is outside the selected monitor screenshot".to_string())?;
        if c.native.width <= 0 || c.native.height <= 0 {
            return Err("roi is outside the selected monitor screenshot".into());
        }
        let full = self.grab(m)?;
        let n = c.native;
        let sub = full.sub(n.x as usize, n.y as usize, n.width as usize, n.height as usize);
        Ok(imaging::thumb(&sub))
    }

    fn wait_until(&mut self, a: &Value) -> Result<Obj, String> {
        let cond = string(a, "condition").unwrap_or("").to_string();
        let timeout = int(a, "timeoutMs").unwrap_or(10000);
        let min_changed = num(a, "minChangedPct").unwrap_or(1.5);
        let stable_ms = int(a, "stableMs").unwrap_or(400) as f64;
        let text = string(a, "text").unwrap_or("").to_string();
        let win_filter = string(a, "window").map(str::to_string);
        let roi = a.get("roi").filter(|v| v.is_object()).cloned();
        let idx = self.selected;
        let m = self.monitors[idx].clone();
        let sw = Instant::now();
        let mut result = Obj::new();
        result.insert("condition".into(), json!(cond));
        let mut matched = false;
        let mut baseline = match cond.as_str() {
            "screen_changed" => self.last_thumbs.get(&idx).cloned(),
            "region_changed" => Some(self.grab_roi_thumb(&m, idx, roi.as_ref().ok_or("region_changed requires roi")?)?),
            _ => None,
        };
        if matches!(cond.as_str(), "screen_changed" | "region_changed") {
            result.insert(
                "baseline".into(),
                json!(if cond == "screen_changed" && baseline.is_some() { "last_capture" } else { "first_frame" }),
            );
        }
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
                "screen_changed" | "region_changed" => {
                    let th = if cond == "region_changed" {
                        self.grab_roi_thumb(&m, idx, roi.as_ref().ok_or("region_changed requires roi")?)?
                    } else {
                        imaging::thumb(&self.grab(&m)?)
                    };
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
                "screen_stable" | "region_stable" => {
                    let th = if cond == "region_stable" {
                        self.grab_roi_thumb(&m, idx, roi.as_ref().ok_or("region_stable requires roi")?)?
                    } else {
                        imaging::thumb(&self.grab(&m)?)
                    };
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

    fn key_until(&mut self, vks: &[u16], u: &Value) -> Result<Obj, String> {
        let cond = string(u, "condition").unwrap_or("").to_string();
        let mode = string(u, "mode").unwrap_or("pulse").to_string();
        let max_ms = int(u, "maxMs").unwrap_or(8000).clamp(200, 15000);
        let check_ms = int(u, "checkEveryMs").unwrap_or(80).clamp(40, 1000);
        let pulse_ms = int(u, "pulseMs").unwrap_or(120).clamp(30, 500);
        let min_changed = num(u, "minChangedPct").unwrap_or(1.5);
        let stable_ms = int(u, "stableMs").unwrap_or(400) as f64;
        let text = string(u, "text").unwrap_or("").to_string();
        let win_filter = string(u, "window").map(str::to_string);
        let roi = u.get("roi").filter(|v| v.is_object()).cloned();
        let idx = self.selected;
        let m = self.monitors[idx].clone();

        let baseline = match cond.as_str() {
            "screen_changed" => Some(imaging::thumb(&self.grab(&m)?)),
            "region_changed" => Some(self.grab_roi_thumb(&m, idx, roi.as_ref().ok_or("region_changed requires roi")?)?),
            "window_title_contains" | "element_appears" | "screen_stable" | "region_stable" => None,
            other => return Err(format!("Unsupported key.until condition: {other}")),
        };
        if cond == "region_stable" {
            let _ = self.grab_roi_thumb(&m, idx, roi.as_ref().ok_or("region_stable requires roi")?)?;
        }

        let mut result = Obj::new();
        result.insert("until".into(), json!(true));
        result.insert("condition".into(), json!(cond));
        result.insert("mode".into(), json!(mode));
        let mut prev: Option<Vec<u8>> = None;
        let mut prev_at = 0f64;
        let mut stable_since: Option<f64> = None;
        let mut polls = 0i64;
        let mut held_ms = 0f64;
        let mut matched = false;
        let mut reason = "timeout";
        let sw = Instant::now();
        let elapsed = |sw: &Instant| sw.elapsed().as_secs_f64() * 1000.0;

        let check_cond = |worker: &mut Worker, prev: &mut Option<Vec<u8>>, prev_at: &mut f64, stable_since: &mut Option<f64>, result: &mut Obj, now: f64| -> Result<bool, String> {
            match cond.as_str() {
                "window_title_contains" => {
                    if let Some(t) = win::find_visible_title(&text) {
                        result.insert("matchedTitle".into(), json!(t));
                        return Ok(true);
                    }
                    Ok(false)
                }
                "element_appears" => {
                    let hit = worker.uia().ok().and_then(|u| u.find_by_name(win_filter.as_deref(), &text, &m).ok().flatten());
                    if let Some(h) = hit {
                        result.insert("element".into(), json!({ "name": h.name, "controlType": h.control_type, "automationId": h.automation_id }));
                        return Ok(true);
                    }
                    Ok(false)
                }
                "screen_changed" | "region_changed" => {
                    let th = if cond == "region_changed" {
                        worker.grab_roi_thumb(&m, idx, roi.as_ref().ok_or("region_changed requires roi")?)?
                    } else {
                        imaging::thumb(&worker.grab(&m)?)
                    };
                    let pct = imaging::diff_pct(baseline.as_deref().unwrap_or(&[]), &th);
                    result.insert("changedPct".into(), json!((pct * 100.0).round_ties_even() / 100.0));
                    Ok(pct >= min_changed)
                }
                "screen_stable" | "region_stable" => {
                    let th = if cond == "region_stable" {
                        worker.grab_roi_thumb(&m, idx, roi.as_ref().ok_or("region_stable requires roi")?)?
                    } else {
                        imaging::thumb(&worker.grab(&m)?)
                    };
                    let mut hit = false;
                    if let Some(p) = prev.as_ref() {
                        let pct = imaging::diff_pct(p, &th);
                        result.insert("changedPct".into(), json!((pct * 100.0).round_ties_even() / 100.0));
                        if pct < 0.5 {
                            let since = *stable_since.get_or_insert(*prev_at);
                            if now - since >= stable_ms {
                                hit = true;
                            }
                        } else {
                            *stable_since = None;
                        }
                    }
                    *prev = Some(th);
                    *prev_at = now;
                    Ok(hit)
                }
                _ => Ok(false),
            }
        };

        if mode == "hold" {
            if self.abort_file_exists() {
                reason = "aborted";
            } else {
                let held_guard = input::press_chord(vks)?;
                let hold_start = elapsed(&sw);
                loop {
                    let rem = max_ms - elapsed(&sw) as i64;
                    if rem <= 0 {
                        reason = "timeout";
                        break;
                    }
                    if self.sleep_abortable(check_ms.min(rem)) {
                        reason = "aborted";
                        break;
                    }
                    polls += 1;
                    let now = elapsed(&sw);
                    if check_cond(self, &mut prev, &mut prev_at, &mut stable_since, &mut result, now)? {
                        matched = true;
                        reason = "condition_met";
                        break;
                    }
                    if elapsed(&sw) >= max_ms as f64 {
                        reason = "timeout";
                        break;
                    }
                }
                held_ms += elapsed(&sw) - hold_start;
                let _ = held_guard.release();
            }
        } else {
            loop {
                if self.abort_file_exists() {
                    reason = "aborted";
                    break;
                }
                let rem = max_ms - elapsed(&sw) as i64;
                if rem <= 0 {
                    reason = "timeout";
                    break;
                }
                let t0_pulse = elapsed(&sw);
                let aborted_pulse = {
                    let held_guard = input::press_chord(vks)?;
                    let ab = self.sleep_abortable(pulse_ms.min(rem));
                    held_ms += elapsed(&sw) - t0_pulse;
                    let _ = held_guard.release();
                    ab
                };
                if aborted_pulse {
                    reason = "aborted";
                    break;
                }
                let rem_after = max_ms - elapsed(&sw) as i64;
                if rem_after > 0 && self.sleep_abortable(check_ms.min(rem_after)) {
                    reason = "aborted";
                    break;
                }
                polls += 1;
                let now = elapsed(&sw);
                if check_cond(self, &mut prev, &mut prev_at, &mut stable_since, &mut result, now)? {
                    matched = true;
                    reason = "condition_met";
                    break;
                }
                if elapsed(&sw) >= max_ms as f64 {
                    reason = "timeout";
                    break;
                }
            }
        }

        if reason == "aborted" {
            return Err("Controle interrompido pelo usuário (Espaço).".into());
        }

        result.insert("matched".into(), json!(matched));
        result.insert("reason".into(), json!(reason));
        result.insert("status".into(), json!(if matched { "matched" } else { "timeout" }));
        result.insert("polls".into(), json!(polls));
        result.insert("heldMs".into(), json!(held_ms.round() as i64));
        result.insert("elapsedMs".into(), json!(elapsed(&sw) as i64));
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
        let glide_ms = int(a, "glideMs").unwrap_or(0).max(0) as u64;
        self.move_pointer(el.cx as f64, el.cy as f64, None, true, glide_ms)?;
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
        let glide_ms = int(a, "glideMs").unwrap_or(0).max(0) as u64;
        if matches!(act, "click" | "double_click" | "right_click" | "move" | "drag") || (act == "scroll" && x.is_some() && y.is_some()) {
            self.move_pointer(x.ok_or(format!("{act} requires x"))?, y.ok_or(format!("{act} requires y"))?, None, false, glide_ms)?;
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
                let held = input::HeldMouseButton::press(input::LEFTDOWN, input::LEFTUP)?;
                if !self.sleep_abortable(30) {
                    let nudge_glide = if glide_ms > 0 { glide_ms.min(80) } else { 0 };
                    self.move_pointer(x + nudge, y, Some(origin), false, nudge_glide)?;
                    if !self.sleep_abortable(40) {
                        self.move_pointer(tx, ty, Some(dest), false, glide_ms)?;
                        let _ = self.sleep_abortable(40);
                    }
                }
                held.release()?;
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
                if let Some(u) = a.get("until").filter(|v| v.is_object()) {
                    extra = Some(self.key_until(&vks, u)?);
                } else {
                    let hold_ms = int(a, "holdMs").unwrap_or(0).clamp(0, 3000) as u64;
                    let repeat = int(a, "repeat").unwrap_or(1).clamp(1, 50);
                    for _ in 0..repeat {
                        input::send_chord_hold(&vks, hold_ms)?;
                    }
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
        let key_hold_or_until = act == "key" && (int(a, "holdMs").unwrap_or(0) >= 80 || a.get("until").is_some());
        let settle = int(a, "settleMs").unwrap_or(if !do_capture || read_only || key_hold_or_until { 0 } else { 150 });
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
