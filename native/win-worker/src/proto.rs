//! JSON reply shapes shared with scripts/desktop/windows.ps1 (Get-ScreenInfo, elements, Write-Reply).

use crate::geom::{CoordSpace, Element, Monitor, Rect};
use serde_json::{json, Map, Value};

pub type Obj = Map<String, Value>;

pub const BACKEND: &str = "win32-user32";
pub const WORKER: &str = "rust-native";

pub fn monitors_meta(monitors: &[Monitor]) -> Value {
    Value::Array(
        monitors
            .iter()
            .enumerate()
            .map(|(i, m)| json!({ "id": i, "deviceName": m.device_name, "primary": m.primary, "left": m.left, "top": m.top, "width": m.width, "height": m.height }))
            .collect(),
    )
}

pub fn screen_info(monitors: &[Monitor], selected: usize, cs: &CoordSpace, dpi: &str) -> Obj {
    let m = &monitors[selected];
    let v = json!({
        "ok": true,
        "width": cs.width,
        "height": cs.height,
        "coordinateWidth": m.width,
        "coordinateHeight": m.height,
        "scale": cs.scale,
        "logicalWidth": m.width,
        "logicalHeight": m.height,
        "monitor": selected,
        "monitors": monitors_meta(monitors),
        "coordinateSpace": "screenshot-pixels",
        "backend": BACKEND,
        "worker": WORKER,
        "dpiAwareness": dpi,
        "grantedDevices": 3,
        "inputGranted": true,
    });
    match v {
        Value::Object(o) => o,
        _ => unreachable!(),
    }
}

pub fn rect_json(r: &Rect) -> Value {
    json!({ "x": r.x, "y": r.y, "width": r.width, "height": r.height })
}

pub fn element_json(e: &Element) -> Value {
    json!({
        "id": e.id,
        "name": e.name,
        "controlType": e.control_type,
        "automationId": e.automation_id,
        "bounds": rect_json(&e.bounds),
        "center": { "x": e.cx, "y": e.cy },
    })
}

pub fn error_reply(message: &str, dpi: &str) -> Obj {
    match json!({ "ok": false, "error": message, "dpiAwareness": dpi, "worker": WORKER }) {
        Value::Object(o) => o,
        _ => unreachable!(),
    }
}

/// One JSON line; the (large) base64 image is appended last without re-escaping, like Write-Reply.
pub fn serialize_reply(mut reply: Obj) -> String {
    let image = reply.remove("image");
    let mut s = Value::Object(reply).to_string();
    if let Some(Value::String(img)) = image {
        s.pop();
        s.push_str(",\"image\":\"");
        s.push_str(&img);
        s.push_str("\"}");
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{native_space, resolve_coord_space};

    fn mons() -> Vec<Monitor> {
        vec![
            Monitor { device_name: "\\\\.\\DISPLAY1".into(), primary: true, left: 0, top: 0, width: 1920, height: 1080 },
            Monitor { device_name: "\\\\.\\DISPLAY2".into(), primary: false, left: 1920, top: 0, width: 2560, height: 1440 },
        ]
    }

    #[test]
    fn screen_info_matches_powershell_contract() {
        let m = mons();
        let cs = resolve_coord_space(&m[1], None, Some(1280.0));
        let info = screen_info(&m, 1, &cs, "per-monitor-v2");
        let keys: Vec<&str> = info.keys().map(|k| k.as_str()).collect();
        for k in ["ok", "width", "height", "coordinateWidth", "coordinateHeight", "scale", "logicalWidth", "logicalHeight", "monitor", "monitors", "coordinateSpace", "backend", "worker", "dpiAwareness", "grantedDevices", "inputGranted"] {
            assert!(keys.contains(&k), "missing {k}");
        }
        assert_eq!(info["width"], 1280);
        assert_eq!(info["height"], 720);
        assert_eq!(info["coordinateWidth"], 2560);
        assert_eq!(info["scale"], 0.5);
        assert_eq!(info["backend"], "win32-user32");
        assert_eq!(info["worker"], "rust-native");
        assert_eq!(info["coordinateSpace"], "screenshot-pixels");
        let ms = info["monitors"].as_array().unwrap();
        assert_eq!(ms[1]["id"], 1);
        assert_eq!(ms[1]["deviceName"], "\\\\.\\DISPLAY2");
        assert_eq!(ms[0]["primary"], true);
        let info0 = screen_info(&m, 0, &native_space(&m[0]), "system");
        assert_eq!(info0["scale"], 1.0);
        assert_eq!(info0["width"], 1920);
    }

    #[test]
    fn replies_serialize_as_single_lines_with_image_last() {
        let mut r = error_reply("boom \"x\"\nnext", "unaware");
        let s = serialize_reply(r.clone());
        assert!(!s.contains('\n'));
        let v: Value = serde_json::from_str(&s).unwrap();
        assert_eq!(v["ok"], false);
        assert_eq!(v["error"], "boom \"x\"\nnext");
        r.insert("image".into(), Value::String("QUJD".into()));
        r.insert("elements".into(), Value::Array(vec![]));
        let s = serialize_reply(r);
        assert!(s.ends_with(",\"image\":\"QUJD\"}"));
        let v: Value = serde_json::from_str(&s).unwrap();
        assert_eq!(v["elements"], json!([]), "empty elements stay an array");
        let e = Element { id: 1, name: "OK".into(), control_type: "Button".into(), automation_id: "".into(), bounds: Rect { x: 1, y: 2, width: 3, height: 4 }, cx: 2, cy: 4 };
        assert_eq!(element_json(&e), json!({"id":1,"name":"OK","controlType":"Button","automationId":"","bounds":{"x":1,"y":2,"width":3,"height":4},"center":{"x":2,"y":4}}));
    }
}
