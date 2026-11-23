//! Monitor capture: DXGI Desktop Duplication with an automatic GDI BitBlt fallback.
//!
//! Duplication only hands out a frame when the desktop changed, so each output keeps a CPU copy of
//! its last frame; WAIT_TIMEOUT then means "unchanged" and that copy is returned. Any DXGI failure
//! (RDP/headless session, secure desktop, HDR/rotated output, ACCESS_LOST that does not recover)
//! drops to GDI for that monitor, so capture never hangs or crashes.

use crate::geom::Monitor;
use crate::imaging::Frame;
use std::collections::HashMap;
use windows::core::Interface;
use windows::Win32::Foundation::{HMODULE, RECT};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_UNKNOWN;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
    D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_ROTATION_IDENTITY, DXGI_MODE_ROTATION_UNSPECIFIED};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, IDXGIOutput1, IDXGIOutputDuplication, IDXGIResource, DXGI_ERROR_ACCESS_LOST, DXGI_ERROR_WAIT_TIMEOUT,
    DXGI_OUTDUPL_FRAME_INFO,
};
use windows::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GdiFlush, GetDC, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ, SRCCOPY,
};

struct Dup {
    // Field order = drop order: release the duplication before its device.
    dup: IDXGIOutputDuplication,
    staging: Option<ID3D11Texture2D>,
    ctx: ID3D11DeviceContext,
    _device: ID3D11Device,
    frame: Option<Frame>,
}

struct Gdi {
    mem: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut u8,
    width: usize,
    height: usize,
}

impl Drop for Gdi {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.mem, self.old);
            let _ = DeleteObject(self.bmp.into());
            let _ = DeleteDC(self.mem);
        }
    }
}

#[derive(Default)]
pub struct Capturer {
    dups: HashMap<String, Dup>,
    dxgi_disabled: HashMap<String, String>,
    gdi: HashMap<String, Gdi>,
    force_gdi: bool,
    pub last_backend: &'static str,
}

fn key(m: &Monitor) -> String {
    format!("{}@{},{},{}x{}", m.device_name, m.left, m.top, m.width, m.height)
}

impl Capturer {
    pub fn new() -> Capturer {
        Capturer { force_gdi: std::env::var("ECHOFLOW_WIN_CAPTURE").map(|v| v.eq_ignore_ascii_case("gdi")).unwrap_or(false), ..Default::default() }
    }

    /// Drops cached duplications/surfaces (monitor layout may have changed between sessions).
    pub fn reset(&mut self) {
        self.dups.clear();
        self.dxgi_disabled.clear();
        self.gdi.clear();
    }

    /// Full native frame of the monitor (BGRA, top-down).
    pub fn grab(&mut self, m: &Monitor) -> Result<Frame, String> {
        let k = key(m);
        if !self.force_gdi && !self.dxgi_disabled.contains_key(&k) {
            match self.grab_dxgi(&k, m) {
                Ok(Some(f)) => {
                    self.last_backend = "dxgi";
                    return Ok(f);
                }
                Ok(None) => {
                    // Fresh duplication without a desktop image yet: seed its cache from GDI. Any present
                    // after DuplicateOutput is still queued, so later acquires stay exact.
                    let f = self.grab_gdi(&k, m)?;
                    if let Some(d) = self.dups.get_mut(&k) {
                        d.frame = Some(f.clone());
                    }
                    self.last_backend = "gdi";
                    return Ok(f);
                }
                Err(reason) => {
                    self.dups.remove(&k);
                    self.dxgi_disabled.insert(k.clone(), reason);
                }
            }
        }
        self.last_backend = "gdi";
        self.grab_gdi(&k, m)
    }

    /// Ok(None): the duplication has no desktop image yet (initial pointer-only frame or timeout).
    fn grab_dxgi(&mut self, k: &str, m: &Monitor) -> Result<Option<Frame>, String> {
        for attempt in 0..2 {
            if !self.dups.contains_key(k) {
                let dup = create_dup(m)?;
                self.dups.insert(k.to_string(), dup);
            }
            let d = self.dups.get_mut(k).unwrap();
            match acquire(d, m) {
                Ok(v) => return Ok(v),
                Err(e) if e.code() == DXGI_ERROR_ACCESS_LOST && attempt == 0 => {
                    self.dups.remove(k);
                }
                Err(e) => return Err(format!("AcquireNextFrame: {e}")),
            }
        }
        Ok(None)
    }

    fn grab_gdi(&mut self, k: &str, m: &Monitor) -> Result<Frame, String> {
        let (w, h) = (m.width as usize, m.height as usize);
        if self.gdi.get(k).map(|g| g.width != w || g.height != h).unwrap_or(true) {
            self.gdi.remove(k);
            self.gdi.insert(k.to_string(), create_gdi(w, h)?);
        }
        let g = &self.gdi[k];
        unsafe {
            let screen = GetDC(None);
            if screen.is_invalid() {
                return Err("GetDC(screen) failed".into());
            }
            let r = BitBlt(g.mem, 0, 0, m.width, m.height, Some(screen), m.left, m.top, SRCCOPY);
            ReleaseDC(None, screen);
            r.map_err(|e| format!("BitBlt failed: {e}"))?;
            let _ = GdiFlush();
            let bytes = std::slice::from_raw_parts(g.bits, w * h * 4);
            Ok(Frame { width: w, height: h, bgra: bytes.to_vec() })
        }
    }
}

fn create_gdi(w: usize, h: usize) -> Result<Gdi, String> {
    unsafe {
        let mem = CreateCompatibleDC(None);
        if mem.is_invalid() {
            return Err("CreateCompatibleDC failed".into());
        }
        let mut bmi = BITMAPINFO::default();
        bmi.bmiHeader = BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w as i32,
            biHeight: -(h as i32), // top-down
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let bmp = match CreateDIBSection(Some(mem), &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(b) if !bits.is_null() => b,
            _ => {
                let _ = DeleteDC(mem);
                return Err("CreateDIBSection failed".into());
            }
        };
        let old = SelectObject(mem, bmp.into());
        Ok(Gdi { mem, bmp, old, bits: bits as *mut u8, width: w, height: h })
    }
}

fn create_dup(m: &Monitor) -> Result<Dup, String> {
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1().map_err(|e| format!("CreateDXGIFactory1: {e}"))?;
        let want = RECT { left: m.left, top: m.top, right: m.left + m.width, bottom: m.top + m.height };
        let mut ai = 0;
        while let Ok(adapter) = factory.EnumAdapters1(ai) {
            ai += 1;
            let mut oi = 0;
            while let Ok(output) = adapter.EnumOutputs(oi) {
                oi += 1;
                let Ok(desc) = output.GetDesc() else { continue };
                let r = desc.DesktopCoordinates;
                if !desc.AttachedToDesktop.as_bool() || (r.left, r.top, r.right, r.bottom) != (want.left, want.top, want.right, want.bottom) {
                    continue;
                }
                if desc.Rotation != DXGI_MODE_ROTATION_IDENTITY && desc.Rotation != DXGI_MODE_ROTATION_UNSPECIFIED {
                    return Err("rotated output".into());
                }
                let mut device: Option<ID3D11Device> = None;
                let mut ctx: Option<ID3D11DeviceContext> = None;
                D3D11CreateDevice(
                    &adapter,
                    D3D_DRIVER_TYPE_UNKNOWN,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    None,
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut ctx),
                )
                .map_err(|e| format!("D3D11CreateDevice: {e}"))?;
                let (device, ctx) = (device.ok_or("no D3D11 device")?, ctx.ok_or("no D3D11 context")?);
                let output1: IDXGIOutput1 = output.cast().map_err(|e| format!("IDXGIOutput1: {e}"))?;
                let dup = output1.DuplicateOutput(&device).map_err(|e| format!("DuplicateOutput: {e}"))?;
                if dup.GetDesc().ModeDesc.Format != DXGI_FORMAT_B8G8R8A8_UNORM {
                    return Err("non-BGRA8 duplication format".into());
                }
                return Ok(Dup { dup, staging: None, ctx, _device: device, frame: None });
            }
        }
        Err("no DXGI output matches the monitor".into())
    }
}

fn acquire(d: &mut Dup, m: &Monitor) -> windows::core::Result<Option<Frame>> {
    let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
    let mut res: Option<IDXGIResource> = None;
    match unsafe { d.dup.AcquireNextFrame(0, &mut info, &mut res) } {
        Ok(()) => {}
        Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT => return Ok(d.frame.clone()),
        Err(e) => return Err(e),
    }
    let out = (|| -> windows::core::Result<Option<Frame>> {
        // Pointer-only update (also the very first frame after DuplicateOutput): no desktop image.
        if info.LastPresentTime == 0 {
            return Ok(d.frame.clone());
        }
        let tex: ID3D11Texture2D = res.as_ref().ok_or_else(|| windows::core::Error::from_hresult(windows::Win32::Foundation::E_POINTER))?.cast()?;
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { tex.GetDesc(&mut desc) };
        if desc.Width as i32 != m.width || desc.Height as i32 != m.height {
            return Err(windows::core::Error::from_hresult(DXGI_ERROR_ACCESS_LOST));
        }
        if d.staging.is_none() {
            let sd = D3D11_TEXTURE2D_DESC {
                Width: desc.Width,
                Height: desc.Height,
                MipLevels: 1,
                ArraySize: 1,
                Format: desc.Format,
                SampleDesc: desc.SampleDesc,
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut st: Option<ID3D11Texture2D> = None;
            unsafe { d._device.CreateTexture2D(&sd, None, Some(&mut st))? };
            d.staging = st;
        }
        let staging = d.staging.as_ref().unwrap();
        unsafe { d.ctx.CopyResource(staging, &tex) };
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe { d.ctx.Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))? };
        let (w, h) = (desc.Width as usize, desc.Height as usize);
        let mut f = d.frame.take().filter(|f| f.width == w && f.height == h).unwrap_or_else(|| Frame::new(w, h));
        unsafe {
            for y in 0..h {
                let src = std::slice::from_raw_parts((mapped.pData as *const u8).add(y * mapped.RowPitch as usize), w * 4);
                f.bgra[y * w * 4..(y + 1) * w * 4].copy_from_slice(src);
            }
            d.ctx.Unmap(staging, 0);
        }
        d.frame = Some(f);
        Ok(d.frame.clone())
    })();
    let _ = unsafe { d.dup.ReleaseFrame() };
    out
}
