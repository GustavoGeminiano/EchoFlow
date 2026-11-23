//! UI Automation (UIA3 COM) element extraction mirroring windows.ps1 UiaHelper.

use crate::geom::{contains_ci, control_type_name, element_box, finalize_elements, truncate, Element, Monitor, INTERACTIVE_TYPES, SKIPPED_CONTAINERS};
use std::collections::VecDeque;
use std::time::{Duration, Instant};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;

pub struct Uia {
    auto: IUIAutomation,
    cache: IUIAutomationCacheRequest,
}

pub struct Extracted {
    pub window_title: String,
    pub elements: Vec<Element>,
}

impl Uia {
    pub fn new() -> Result<Uia, String> {
        unsafe {
            let auto: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).map_err(|e| format!("CUIAutomation: {e}"))?;
            // One cross-process call per expanded node fetches its children plus these properties.
            let cache = auto.CreateCacheRequest().map_err(|e| e.to_string())?;
            for p in [UIA_ControlTypePropertyId, UIA_IsOffscreenPropertyId, UIA_IsEnabledPropertyId, UIA_BoundingRectanglePropertyId, UIA_AutomationIdPropertyId, UIA_NamePropertyId] {
                cache.AddProperty(p).map_err(|e| e.to_string())?;
            }
            cache.SetTreeScope(TreeScope(TreeScope_Element.0 | TreeScope_Children.0)).map_err(|e| e.to_string())?;
            cache.SetTreeFilter(&auto.ControlViewCondition().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            Ok(Uia { auto, cache })
        }
    }

    fn find_target_window(&self, title: Option<&str>, m: &Monitor) -> Result<IUIAutomationElement, String> {
        unsafe {
            let Some(needle) = title else {
                let fg = GetForegroundWindow();
                if fg.is_invalid() {
                    return Err("No foreground window found".into());
                }
                return self.auto.ElementFromHandle(fg).map_err(|_| "Foreground window is unavailable to UI Automation".to_string());
            };
            let mut best = None;
            let mut fallback = None;
            for w in super::top_windows() {
                if !contains_ci(&w.title, needle) || w.rect.right <= w.rect.left || w.rect.bottom <= w.rect.top {
                    continue;
                }
                if fallback.is_none() {
                    fallback = Some(w.hwnd);
                }
                let r = w.rect;
                if (m.left + m.width).min(r.right) > m.left.max(r.left) && (m.top + m.height).min(r.bottom) > m.top.max(r.top) {
                    best = Some(w.hwnd);
                    break;
                }
            }
            if let Some(h) = best.or(fallback) {
                if let Ok(el) = self.auto.ElementFromHandle(h) {
                    return Ok(el);
                }
            }
            if let (Ok(root), Ok(cond)) = (self.auto.GetRootElement(), self.auto.CreateTrueCondition()) {
                if let Ok(kids) = root.FindAll(TreeScope_Children, &cond) {
                    for i in 0..kids.Length().unwrap_or(0) {
                        let Ok(child) = kids.GetElement(i) else { continue };
                        let name = child.CurrentName().map(|b| b.to_string()).unwrap_or_default();
                        if !child.CurrentIsOffscreen().map(|b| b.as_bool()).unwrap_or(true) && contains_ci(&name, needle) {
                            return Ok(child);
                        }
                    }
                }
            }
            Err(format!("Window not found matching: {needle}"))
        }
    }

    /// BFS over the control view (4000 nodes / 4.5 s guard). With `needle`, returns the first visible
    /// enabled element whose name contains it.
    fn traverse(&self, target: &IUIAutomationElement, m: &Monitor, needle: Option<&str>) -> (Vec<Element>, bool) {
        let mut saw_document = false;
        let (mut tier1, mut tier2) = (Vec::new(), Vec::new());
        let mut q: VecDeque<IUIAutomationElement> = VecDeque::new();
        match unsafe { target.BuildUpdatedCache(&self.cache) } {
            Ok(root) => q.push_back(root),
            Err(_) => return (tier1, false),
        }
        let started = Instant::now();
        let mut visited = 0usize;
        while let Some(el) = q.pop_front() {
            if visited >= 4000 || started.elapsed() >= Duration::from_millis(4500) {
                break;
            }
            visited += 1;
            let is_root = visited == 1;
            let props = unsafe {
                (|| -> windows::core::Result<_> {
                    Ok((
                        el.CachedControlType()?,
                        el.CachedIsOffscreen()?.as_bool(),
                        el.CachedIsEnabled()?.as_bool(),
                        el.CachedBoundingRectangle()?,
                        el.CachedAutomationId()?.to_string(),
                        el.CachedName()?.to_string(),
                    ))
                })()
            };
            let Ok((ct_id, offscreen, enabled, r, aid, name_raw)) = props else { continue };
            let ct = control_type_name(ct_id.0);
            if ct == "Document" {
                saw_document = true;
            }
            if !is_root && offscreen {
                continue;
            }
            if q.len() < 8000 {
                let expanded = if is_root { Ok(el.clone()) } else { unsafe { el.BuildUpdatedCache(&self.cache) } };
                if let Ok(kids) = expanded.and_then(|e| unsafe { e.GetCachedChildren() }) {
                    for i in 0..unsafe { kids.Length() }.unwrap_or(0) {
                        if q.len() >= 8000 {
                            break;
                        }
                        if let Ok(ch) = unsafe { kids.GetElement(i) } {
                            q.push_back(ch);
                        }
                    }
                }
            }
            if is_root || !enabled {
                continue;
            }
            let Some((bounds, cx, cy)) = element_box(r.left as f64, r.top as f64, r.right as f64, r.bottom as f64, m) else { continue };
            let name = truncate(&name_raw, 120);
            if let Some(n) = needle {
                if !contains_ci(&name, n) {
                    continue;
                }
                return (vec![Element { id: 1, name, control_type: ct.into(), automation_id: aid, bounds, cx, cy }], saw_document);
            }
            if SKIPPED_CONTAINERS.contains(&ct) || (ct == "Document" && aid == "RootWebArea") {
                continue;
            }
            let interactive = INTERACTIVE_TYPES.contains(&ct);
            if !interactive && name.is_empty() && aid.is_empty() {
                continue;
            }
            let item = Element { id: 0, name, control_type: ct.into(), automation_id: aid, bounds, cx, cy };
            if interactive { tier1.push(item) } else { tier2.push(item) }
        }
        if needle.is_some() {
            return (Vec::new(), saw_document);
        }
        (finalize_elements(tier1, tier2), saw_document)
    }

    pub fn extract(&self, title: Option<&str>, m: &Monitor) -> Result<Extracted, String> {
        let target = self.find_target_window(title, m)?;
        let window_title = unsafe { target.CurrentName() }.map(|b| truncate(&b.to_string(), 120)).unwrap_or_default();
        let class = unsafe { target.CurrentClassName() }.map(|b| b.to_string()).unwrap_or_default();
        let (mut elements, saw_document) = self.traverse(&target, m, None);
        // Chromium builds its accessibility tree lazily on the first UIA client query.
        if class.starts_with("Chrome_WidgetWin") && !saw_document {
            std::thread::sleep(Duration::from_millis(250));
            elements = self.traverse(&target, m, None).0;
        }
        Ok(Extracted { window_title, elements })
    }

    pub fn find_by_name(&self, title: Option<&str>, needle: &str, m: &Monitor) -> Result<Option<Element>, String> {
        let target = self.find_target_window(title, m)?;
        Ok(self.traverse(&target, m, Some(needle)).0.into_iter().next())
    }
}
