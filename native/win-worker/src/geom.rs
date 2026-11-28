//! Pure coordinate/monitor/key logic shared with scripts/desktop/windows.ps1 (same rounding: .NET
//! Math.Round and PowerShell [int] casts round half to even).

#[derive(Clone, Debug, PartialEq)]
pub struct Monitor {
    pub device_name: String,
    pub primary: bool,
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

/// Primary first, then left, then top (windows.ps1 Initialize-Monitors).
pub fn sort_monitors(list: &mut [Monitor]) {
    list.sort_by_key(|m| (!m.primary, m.left, m.top));
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CoordSpace {
    pub width: i32,
    pub height: i32,
    pub scale: f64,
}

pub fn rte(v: f64) -> i64 {
    v.round_ties_even() as i64
}

pub fn native_space(m: &Monitor) -> CoordSpace {
    CoordSpace { width: m.width, height: m.height, scale: 1.0 }
}

/// scale/maxWidth only ever shrink: s = min(1, scale, maxWidth / nativeWidth).
pub fn resolve_coord_space(m: &Monitor, scale: Option<f64>, max_width: Option<f64>) -> CoordSpace {
    let mut s = 1.0f64;
    if let Some(sc) = scale {
        s = sc.min(1.0);
    }
    if let Some(mw) = max_width {
        if mw / (m.width as f64) < s {
            s = mw / m.width as f64;
        }
    }
    if s >= 1.0 {
        return native_space(m);
    }
    let w = rte(m.width as f64 * s).max(1) as i32;
    let h = rte(m.height as f64 * s).max(1) as i32;
    let scale = (w as f64 / m.width as f64 * 1e6).round_ties_even() / 1e6;
    CoordSpace { width: w, height: h, scale }
}

pub fn validate_point(cs: &CoordSpace, x: f64, y: f64) -> Result<(), String> {
    if x < 0.0 || x >= cs.width as f64 || y < 0.0 || y >= cs.height as f64 {
        return Err("Coordinates outside the selected monitor screenshot".into());
    }
    Ok(())
}

/// Screenshot pixels -> native monitor-relative pixel, clamped to the monitor.
pub fn to_native(m: &Monitor, cs: &CoordSpace, x: f64, y: f64) -> (i32, i32) {
    let nx = x * m.width as f64 / cs.width as f64;
    let ny = y * m.height as f64 / cs.height as f64;
    clamp_native(m, nx, ny)
}

pub fn clamp_native(m: &Monitor, nx: f64, ny: f64) -> (i32, i32) {
    let px = rte(nx).max(0).min(m.width as i64 - 1) as i32;
    let py = rte(ny).max(0).min(m.height as i64 - 1) as i32;
    (px, py)
}

/// Drag nudge past the OS drag threshold, staying inside the screenshot.
pub fn drag_nudge(cs: &CoordSpace, x: f64) -> f64 {
    if x + 8.0 < cs.width as f64 { 8.0 } else { -(8f64.min(x)) }
}

/// Pure human-like pointer trajectory using Fitts duration, ease-in-out cubic, and subtle quadratic arc.
pub fn plan_glide_points(x0: f64, y0: f64, x1: f64, y1: f64, max_glide_ms: u64, step_ms: u64) -> (Vec<(i32, i32)>, u64) {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let dist = dx.hypot(dy);
    if max_glide_ms == 0 || dist < 2.0 {
        return (vec![(rte(x1) as i32, rte(y1) as i32)], 0);
    }
    let fitts_ms = 110.0 + 85.0 * (1.0 + dist / 32.0).log2();
    let dur_ms = (fitts_ms.round() as u64).clamp(90, max_glide_ms);
    let steps = (dur_ms / step_ms.max(8)).clamp(2, 48) as usize;
    let (nx, ny) = (-dy / dist, dx / dist);
    let sign = if ((rte(x0 + y0 + x1 + y1) & 1) == 0) { 1.0 } else { -1.0 };
    let arc = (dist * 0.045).min(22.0) * sign;
    let mut pts = Vec::with_capacity(steps);
    for i in 1..steps {
        let t = (i as f64) / (steps as f64);
        let e = if t < 0.5 { 4.0 * t * t * t } else { 1.0 - (-2.0 * t + 2.0).powi(3) / 2.0 };
        let offset = 4.0 * t * (1.0 - t) * arc;
        let px = rte(x0 + dx * e + nx * offset) as i32;
        let py = rte(y0 + dy * e + ny * offset) as i32;
        pts.push((px, py));
    }
    pts.push((rte(x1) as i32, rte(y1) as i32));
    (pts, dur_ms)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Crop {
    /// Native monitor pixels actually grabbed.
    pub native: Rect,
    /// Crop rect echoed back in screenshot pixels.
    pub reported: Rect,
}

/// Zoom: the crop rect is in screenshot pixels of the last full capture and is grabbed at native 1:1.
pub fn crop_native(m: &Monitor, cs: &CoordSpace, x: i64, y: i64, w: i64, h: i64) -> Result<Crop, String> {
    let s = cs.scale;
    let nx = (x as f64 / s).floor() as i64;
    let ny = (y as f64 / s).floor() as i64;
    if nx >= m.width as i64 || ny >= m.height as i64 {
        return Err("crop origin is outside the selected monitor screenshot".into());
    }
    let nw = ((w as f64 / s).ceil() as i64).min(m.width as i64 - nx);
    let nh = ((h as f64 / s).ceil() as i64).min(m.height as i64 - ny);
    Ok(Crop {
        native: Rect { x: nx as i32, y: ny as i32, width: nw as i32, height: nh as i32 },
        reported: Rect { x: x as i32, y: y as i32, width: rte(nw as f64 * s) as i32, height: rte(nh as f64 * s) as i32 },
    })
}

#[derive(Clone, Debug, PartialEq)]
pub struct Element {
    pub id: usize,
    pub name: String,
    pub control_type: String,
    pub automation_id: String,
    pub bounds: Rect,
    pub cx: i32,
    pub cy: i32,
}

/// UIA screen rect (left, top, right, bottom) clipped to the monitor -> (monitor-relative box, center).
pub fn element_box(l: f64, t: f64, r: f64, b: f64, m: &Monitor) -> Option<(Rect, i32, i32)> {
    if !(l.is_finite() && t.is_finite() && r.is_finite() && b.is_finite()) || r - l <= 0.0 || b - t <= 0.0 {
        return None;
    }
    let (ml, mt, mw, mh) = (m.left as f64, m.top as f64, m.width as i64, m.height as i64);
    let ix1 = ml.max(l);
    let iy1 = mt.max(t);
    let ix2 = (ml + mw as f64).min(r);
    let iy2 = (mt + mh as f64).min(b);
    if ix2 <= ix1 || iy2 <= iy1 {
        return None;
    }
    let bx = rte(ix1 - ml).min(mw - 1).max(0);
    let by = rte(iy1 - mt).min(mh - 1).max(0);
    let bw = rte(ix2 - ix1).min(mw - bx).max(1);
    let bh = rte(iy2 - iy1).min(mh - by).max(1);
    let cx = (bx + bw / 2).min(mw - 1).max(0);
    let cy = (by + bh / 2).min(mh - 1).max(0);
    Some((Rect { x: bx as i32, y: by as i32, width: bw as i32, height: bh as i32 }, cx as i32, cy as i32))
}

/// Interactive tier first, 200 cap, then (y, x, width) order and 1-based ids.
pub fn finalize_elements(tier1: Vec<Element>, tier2: Vec<Element>) -> Vec<Element> {
    let mut out: Vec<Element> = tier1.into_iter().chain(tier2).take(200).collect();
    out.sort_by_key(|e| (e.bounds.y, e.bounds.x, e.bounds.width));
    for (i, e) in out.iter_mut().enumerate() {
        e.id = i + 1;
    }
    out
}

/// Native element -> screenshot pixels of the current coordinate space (windows.ps1 Get-ScaledElements).
pub fn scale_element(e: &Element, cs: &CoordSpace, m: &Monitor) -> Element {
    if cs.scale >= 1.0 {
        return e.clone();
    }
    let fx = cs.width as f64 / m.width as f64;
    let fy = cs.height as f64 / m.height as f64;
    Element {
        bounds: Rect {
            x: (e.bounds.x as f64 * fx).floor() as i32,
            y: (e.bounds.y as f64 * fy).floor() as i32,
            width: rte(e.bounds.width as f64 * fx).max(1) as i32,
            height: rte(e.bounds.height as f64 * fy).max(1) as i32,
        },
        cx: ((e.cx as f64 * fx).floor() as i32).min(cs.width - 1),
        cy: ((e.cy as f64 * fy).floor() as i32).min(cs.height - 1),
        ..e.clone()
    }
}

pub const SKIPPED_CONTAINERS: &[&str] = &[
    "Window", "Pane", "ToolBar", "Group", "Tab", "TitleBar", "MenuBar", "Header", "StatusBar", "ScrollBar", "Separator", "Thumb",
];
pub const INTERACTIVE_TYPES: &[&str] = &[
    "Button", "Edit", "CheckBox", "ComboBox", "Hyperlink", "ListItem", "MenuItem", "RadioButton", "TabItem", "TreeItem", "Slider",
    "Spinner", "SplitButton", "DataItem", "Document",
];

/// UIA_*ControlTypeId -> managed ControlType.ProgrammaticName suffix.
pub fn control_type_name(id: i32) -> &'static str {
    const NAMES: [&str; 41] = [
        "Button", "Calendar", "CheckBox", "ComboBox", "Edit", "Hyperlink", "Image", "ListItem", "List", "Menu", "MenuBar", "MenuItem",
        "ProgressBar", "RadioButton", "ScrollBar", "Slider", "Spinner", "StatusBar", "Tab", "TabItem", "Text", "ToolBar", "ToolTip",
        "Tree", "TreeItem", "Custom", "Group", "Thumb", "DataGrid", "DataItem", "Document", "SplitButton", "Window", "Pane", "Header",
        "HeaderItem", "Table", "TitleBar", "Separator", "SemanticZoom", "AppBar",
    ];
    usize::try_from(id - 50000).ok().and_then(|i| NAMES.get(i)).copied().unwrap_or("")
}

/// UIA strings: CR/LF -> space, trimmed, at most max_len UTF-16 units (like C# Substring).
pub fn truncate(value: &str, max_len: usize) -> String {
    let clean = value.replace(['\r', '\n'], " ");
    let clean = clean.trim();
    let units: Vec<u16> = clean.encode_utf16().collect();
    if units.len() <= max_len {
        return clean.to_string();
    }
    String::from_utf16_lossy(&units[..max_len])
}

pub fn contains_ci(haystack: &str, needle: &str) -> bool {
    haystack.to_lowercase().contains(&needle.to_lowercase())
}

pub fn resolve_vk(key: &str) -> Result<u16, String> {
    let vk = match key {
        "Enter" => 0x0D, "Tab" => 0x09, "Escape" => 0x1B, "Backspace" => 0x08, "Delete" => 0x2E,
        "Left" => 0x25, "Up" => 0x26, "Right" => 0x27, "Down" => 0x28, "Home" => 0x24, "End" => 0x23,
        "PageUp" => 0x21, "PageDown" => 0x22,
        "Control" => 0x11, "Shift" => 0x10, "Alt" => 0x12,
        _ => {
            let mut chars = key.chars();
            match (chars.next(), chars.next()) {
                (Some(c), None) if c.is_ascii_alphanumeric() => c.to_ascii_uppercase() as u16,
                _ => return Err(format!("Unsupported key: {key}")),
            }
        }
    };
    Ok(vk)
}

/// Badge origin for a mark label of lw x lh above the box (or inside it at the top edge).
pub fn badge_origin(b: &Rect, lw: i32, lh: i32, mon_w: i32, mon_h: i32) -> (i32, i32) {
    let lx = b.x.min(mon_w - lw).max(0);
    let ly = if b.y - lh >= 0 { b.y - lh } else { b.y.min(mon_h - lh) };
    (lx, ly)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mon(primary: bool, left: i32, top: i32, w: i32, h: i32) -> Monitor {
        Monitor { device_name: format!("D{left}{top}"), primary, left, top, width: w, height: h }
    }

    #[test]
    fn monitors_sort_primary_then_left_then_top() {
        let mut v = vec![mon(false, 1920, 0, 1920, 1080), mon(false, -1280, 200, 1280, 1024), mon(true, 0, 0, 1920, 1080), mon(false, -1280, -824, 1280, 1024)];
        sort_monitors(&mut v);
        let order: Vec<(i32, i32)> = v.iter().map(|m| (m.left, m.top)).collect();
        assert_eq!(order, vec![(0, 0), (-1280, -824), (-1280, 200), (1920, 0)]);
    }

    #[test]
    fn coord_space_shrinks_only() {
        let m = mon(true, 0, 0, 1920, 1080);
        assert_eq!(resolve_coord_space(&m, None, None), native_space(&m));
        assert_eq!(resolve_coord_space(&m, Some(2.0), Some(3840.0)), native_space(&m));
        let cs = resolve_coord_space(&m, None, Some(1280.0));
        assert_eq!((cs.width, cs.height, cs.scale), (1280, 720, 0.666667));
        let cs = resolve_coord_space(&m, Some(0.5), Some(1280.0));
        assert_eq!((cs.width, cs.height, cs.scale), (960, 540, 0.5));
        // 2560x1440 at 0.3: 768 x 432
        let cs = resolve_coord_space(&mon(true, 0, 0, 2560, 1440), Some(0.3), None);
        assert_eq!((cs.width, cs.height), (768, 432));
    }

    #[test]
    fn point_mapping_scales_and_clamps() {
        let m = mon(true, 0, 0, 1920, 1080);
        let cs = resolve_coord_space(&m, None, Some(1280.0));
        assert_eq!(to_native(&m, &cs, 640.0, 360.0), (960, 540));
        assert_eq!(to_native(&m, &cs, 1279.9, 719.9), (1919, 1079));
        assert!(validate_point(&cs, 1280.0, 10.0).is_err());
        assert!(validate_point(&cs, -1.0, 10.0).is_err());
        assert!(validate_point(&cs, 1279.0, 719.0).is_ok());
        // ties to even like .NET Math.Round
        assert_eq!(rte(2.5), 2);
        assert_eq!(rte(3.5), 4);
    }

    #[test]
    fn crop_maps_to_native_and_clamps_to_monitor() {
        let m = mon(true, 0, 0, 1920, 1080);
        let native = native_space(&m);
        let c = crop_native(&m, &native, 100, 50, 64, 48).unwrap();
        assert_eq!(c.native, Rect { x: 100, y: 50, width: 64, height: 48 });
        assert_eq!(c.reported, Rect { x: 100, y: 50, width: 64, height: 48 });
        let half = resolve_coord_space(&m, Some(0.5), None);
        let c = crop_native(&m, &half, 900, 500, 200, 200).unwrap();
        assert_eq!(c.native, Rect { x: 1800, y: 1000, width: 120, height: 80 });
        assert_eq!(c.reported, Rect { x: 900, y: 500, width: 60, height: 40 });
        assert!(crop_native(&m, &native, 1920, 0, 8, 8).is_err());
    }

    #[test]
    fn element_box_clips_to_monitor() {
        let m = mon(false, 1920, 0, 1920, 1080);
        let (b, cx, cy) = element_box(1900.0, -10.0, 2020.0, 30.0, &m).unwrap();
        assert_eq!(b, Rect { x: 0, y: 0, width: 100, height: 30 });
        assert_eq!((cx, cy), (50, 15));
        assert!(element_box(0.0, 0.0, 100.0, 100.0, &m).is_none());
        assert!(element_box(2000.0, 10.0, 2000.0, 20.0, &m).is_none());
    }

    #[test]
    fn elements_tiered_capped_sorted_and_numbered() {
        let el = |y, x, w, ct: &str| Element { id: 0, name: String::new(), control_type: ct.into(), automation_id: String::new(), bounds: Rect { x, y, width: w, height: 10 }, cx: 0, cy: 0 };
        let tier1: Vec<Element> = (0..150).map(|i| el(i, 0, 10, "Button")).collect();
        let tier2: Vec<Element> = (0..100).map(|i| el(1000 + i, 0, 10, "Text")).collect();
        let out = finalize_elements(tier1, tier2);
        assert_eq!(out.len(), 200);
        assert_eq!(out.iter().filter(|e| e.control_type == "Text").count(), 50);
        assert_eq!(out[0].id, 1);
        assert_eq!(out[199].id, 200);
        let out = finalize_elements(vec![el(5, 9, 3, "Button"), el(5, 2, 7, "Button"), el(5, 2, 4, "Edit"), el(1, 50, 1, "Edit")], vec![]);
        let keys: Vec<(i32, i32, i32)> = out.iter().map(|e| (e.bounds.y, e.bounds.x, e.bounds.width)).collect();
        assert_eq!(keys, vec![(1, 50, 1), (5, 2, 4), (5, 2, 7), (5, 9, 3)]);
    }

    #[test]
    fn scaled_elements_follow_coordinate_space() {
        let m = mon(true, 0, 0, 1920, 1080);
        let e = Element { id: 3, name: "OK".into(), control_type: "Button".into(), automation_id: "ok".into(), bounds: Rect { x: 1001, y: 501, width: 3, height: 1 }, cx: 1919, cy: 1079 };
        let cs = resolve_coord_space(&m, Some(0.5), None);
        let s = scale_element(&e, &cs, &m);
        assert_eq!(s.bounds, Rect { x: 500, y: 250, width: 2, height: 1 });
        assert_eq!((s.cx, s.cy), (959, 539));
        assert_eq!(scale_element(&e, &native_space(&m), &m), e);
    }

    #[test]
    fn keys_map_to_virtual_keys() {
        assert_eq!(resolve_vk("Enter"), Ok(0x0D));
        assert_eq!(resolve_vk("a"), Ok(0x41));
        assert_eq!(resolve_vk("Z"), Ok(0x5A));
        assert_eq!(resolve_vk("7"), Ok(0x37));
        assert_eq!(resolve_vk("Control"), Ok(0x11));
        assert!(resolve_vk("F13").is_err());
        assert!(resolve_vk("é").is_err());
        assert!(resolve_vk("").is_err());
    }

    #[test]
    fn control_types_and_strings() {
        assert_eq!(control_type_name(50000), "Button");
        assert_eq!(control_type_name(50030), "Document");
        assert_eq!(control_type_name(50040), "AppBar");
        assert_eq!(control_type_name(49999), "");
        assert_eq!(control_type_name(50041), "");
        assert_eq!(truncate(" a\r\nb ", 120), "a  b");
        assert_eq!(truncate("abcdef", 3), "abc");
        assert!(contains_ci("EchoFlow Desktop - Chrome", "desktop"));
    }

    #[test]
    fn drag_nudge_and_badges() {
        let cs = CoordSpace { width: 100, height: 100, scale: 1.0 };
        assert_eq!(drag_nudge(&cs, 10.0), 8.0);
        assert_eq!(drag_nudge(&cs, 95.0), -8.0);
        assert_eq!(drag_nudge(&CoordSpace { width: 5, height: 5, scale: 1.0 }, 3.0), -3.0);
        assert_eq!(badge_origin(&Rect { x: 10, y: 40, width: 5, height: 5 }, 20, 18, 100, 100), (10, 22));
        assert_eq!(badge_origin(&Rect { x: 95, y: 5, width: 5, height: 5 }, 20, 18, 100, 100), (80, 5));
    }
}
