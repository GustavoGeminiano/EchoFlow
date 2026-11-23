//! BGRA frame helpers: resize, thumbnails/diff, set-of-marks overlay and PNG/JPEG encoding.

use crate::geom::{badge_origin, Element};

#[derive(Clone, Default)]
pub struct Frame {
    pub width: usize,
    pub height: usize,
    /// Top-down BGRA, stride = width * 4.
    pub bgra: Vec<u8>,
}

impl Frame {
    pub fn new(width: usize, height: usize) -> Frame {
        Frame { width, height, bgra: vec![0; width * height * 4] }
    }

    pub fn sub(&self, x: usize, y: usize, w: usize, h: usize) -> Frame {
        let mut out = Frame::new(w, h);
        for row in 0..h {
            let s = ((y + row) * self.width + x) * 4;
            out.bgra[row * w * 4..(row + 1) * w * 4].copy_from_slice(&self.bgra[s..s + w * 4]);
        }
        out
    }
}

/// Exact box average by an integer factor (pre-shrink before bilinear so text does not alias).
fn box_shrink(src: &Frame, k: usize) -> Frame {
    let (w, h) = ((src.width / k).max(1), (src.height / k).max(1));
    let mut out = Frame::new(w, h);
    let n = (k * k) as u32;
    for oy in 0..h {
        for ox in 0..w {
            let mut acc = [0u32; 4];
            for sy in oy * k..((oy + 1) * k).min(src.height) {
                let row = &src.bgra[(sy * src.width + ox * k) * 4..];
                for sx in 0..k.min(src.width - ox * k) {
                    for c in 0..4 {
                        acc[c] += row[sx * 4 + c] as u32;
                    }
                }
            }
            let o = (oy * w + ox) * 4;
            for c in 0..4 {
                out.bgra[o + c] = (acc[c] / n) as u8;
            }
        }
    }
    out
}

/// Fast fixed-point bilinear resize (box pre-shrink when shrinking more than 2x).
pub fn resize(src: &Frame, dw: usize, dh: usize) -> Frame {
    if dw == src.width && dh == src.height {
        return src.clone();
    }
    let k = (src.width / dw.max(1)).min(src.height / dh.max(1));
    let shrunk;
    let src = if k >= 2 {
        shrunk = box_shrink(src, k);
        &shrunk
    } else {
        src
    };
    let taps = |dst: usize, srcn: usize| -> Vec<(usize, usize, u32)> {
        (0..dst)
            .map(|d| {
                let f = ((d as f64 + 0.5) * srcn as f64 / dst as f64 - 0.5).max(0.0);
                let i0 = (f.floor() as usize).min(srcn - 1);
                let i1 = (i0 + 1).min(srcn - 1);
                (i0, i1, ((f - i0 as f64) * 256.0).round().min(256.0) as u32)
            })
            .collect()
    };
    let xs = taps(dw, src.width);
    let ys = taps(dh, src.height);
    let mut out = Frame::new(dw, dh);
    let stride = src.width * 4;
    for (oy, &(y0, y1, fy)) in ys.iter().enumerate() {
        let (r0, r1) = (&src.bgra[y0 * stride..(y0 + 1) * stride], &src.bgra[y1 * stride..(y1 + 1) * stride]);
        let orow = &mut out.bgra[oy * dw * 4..(oy + 1) * dw * 4];
        for (ox, &(x0, x1, fx)) in xs.iter().enumerate() {
            for c in 0..4 {
                let top = r0[x0 * 4 + c] as u32 * (256 - fx) + r0[x1 * 4 + c] as u32 * fx;
                let bot = r1[x0 * 4 + c] as u32 * (256 - fx) + r1[x1 * 4 + c] as u32 * fx;
                orow[ox * 4 + c] = ((top * (256 - fy) + bot * fy + 32768) >> 16) as u8;
            }
        }
    }
    out
}

pub const THUMB_WIDTH: usize = 96;

/// Grayscale 96xN area-averaged thumbnail used for cheap screen_changed / screen_stable diffs.
pub fn thumb(src: &Frame) -> Vec<u8> {
    let tw = THUMB_WIDTH;
    let th = ((THUMB_WIDTH as f64 * src.height as f64 / src.width.max(1) as f64).round_ties_even() as usize).max(1);
    let mut out = vec![0u8; tw * th];
    for ty in 0..th {
        let (y0, y1) = (ty * src.height / th, ((ty + 1) * src.height / th).max(ty * src.height / th + 1).min(src.height));
        for tx in 0..tw {
            let (x0, x1) = (tx * src.width / tw, ((tx + 1) * src.width / tw).max(tx * src.width / tw + 1).min(src.width));
            let (mut sum, mut n) = (0u64, 0u64);
            for y in y0..y1 {
                let row = &src.bgra[(y * src.width) * 4..];
                for x in x0..x1 {
                    let p = &row[x * 4..x * 4 + 3];
                    sum += ((p[0] as u32 * 29 + p[1] as u32 * 150 + p[2] as u32 * 77) >> 8) as u64;
                    n += 1;
                }
            }
            out[ty * tw + tx] = (sum / n.max(1)) as u8;
        }
    }
    out
}

/// Percent of thumbnail pixels whose luma moved by more than 24 levels.
pub fn diff_pct(a: &[u8], b: &[u8]) -> f64 {
    if a.is_empty() || a.len() != b.len() {
        return 100.0;
    }
    let changed = a.iter().zip(b).filter(|(x, y)| (**x as i32 - **y as i32).abs() > 24).count();
    100.0 * changed as f64 / a.len() as f64
}

const DIGITS: [[u8; 7]; 10] = [
    [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
    [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
    [0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111],
    [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
    [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
    [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
    [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
    [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
    [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
    [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
];
const GLYPH_SCALE: i32 = 2;
const GLYPH_W: i32 = 5 * GLYPH_SCALE;
const GLYPH_H: i32 = 7 * GLYPH_SCALE;
const PEN: [u8; 4] = [38, 38, 220, 230]; // BGRA, alpha = blend weight
const BADGE: [u8; 4] = [28, 28, 185, 235];

/// Label size in pixels for a mark id (2 px padding, 2 px letter spacing).
pub fn label_size(id: usize) -> (i32, i32) {
    let n = id.to_string().len() as i32;
    (n * (GLYPH_W + 2) - 2 + 6, GLYPH_H + 4)
}

fn blend(f: &mut Frame, x: i32, y: i32, w: i32, h: i32, c: [u8; 4]) {
    let (x0, y0) = (x.max(0), y.max(0));
    let (x1, y1) = ((x + w).min(f.width as i32), (y + h).min(f.height as i32));
    let a = c[3] as u32;
    for yy in y0..y1 {
        for xx in x0..x1 {
            let o = (yy as usize * f.width + xx as usize) * 4;
            for k in 0..3 {
                f.bgra[o + k] = ((c[k] as u32 * a + f.bgra[o + k] as u32 * (255 - a) + 127) / 255) as u8;
            }
        }
    }
}

/// Red 2 px boxes plus numbered badges, mirroring windows.ps1 Draw-Marks geometry.
pub fn draw_marks(f: &mut Frame, elements: &[Element]) {
    let (mw, mh) = (f.width as i32, f.height as i32);
    for e in elements {
        let b = e.bounds;
        let rw = (mw - b.x - 1).min(b.width).max(1);
        let rh = (mh - b.y - 1).min(b.height).max(1);
        // 2 px pen centered on the rectangle edge, like GDI+ DrawRectangle.
        blend(f, b.x - 1, b.y - 1, rw + 2, 2, PEN);
        blend(f, b.x - 1, b.y + rh - 1, rw + 2, 2, PEN);
        blend(f, b.x - 1, b.y + 1, 2, rh - 2, PEN);
        blend(f, b.x + rw - 1, b.y + 1, 2, rh - 2, PEN);
        let (lw, lh) = label_size(e.id);
        let (lx, ly) = badge_origin(&b, lw, lh, mw, mh);
        blend(f, lx, ly, lw, lh, BADGE);
        for (i, ch) in e.id.to_string().bytes().enumerate() {
            let glyph = DIGITS[(ch - b'0') as usize];
            let gx = lx + 3 + i as i32 * (GLYPH_W + 2);
            for (row, bits) in glyph.iter().enumerate() {
                for col in 0..5 {
                    if bits & (0b10000 >> col) != 0 {
                        blend(f, gx + col * GLYPH_SCALE, ly + 2 + row as i32 * GLYPH_SCALE, GLYPH_SCALE, GLYPH_SCALE, [255, 255, 255, 255]);
                    }
                }
            }
        }
    }
}

pub fn encode_png(f: &Frame) -> Result<Vec<u8>, String> {
    let mut rgb = Vec::with_capacity(f.width * f.height * 3);
    for p in f.bgra.chunks_exact(4) {
        rgb.extend_from_slice(&[p[2], p[1], p[0]]);
    }
    let mut out = Vec::with_capacity(rgb.len() / 4);
    {
        let mut enc = png::Encoder::new(&mut out, f.width as u32, f.height as u32);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Fast);
        let mut w = enc.write_header().map_err(|e| e.to_string())?;
        w.write_image_data(&rgb).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

pub fn encode_jpeg(f: &Frame, quality: u8) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(f.width * f.height / 4);
    let enc = jpeg_encoder::Encoder::new(&mut out, quality.clamp(1, 100));
    enc.encode(&f.bgra, f.width as u16, f.height as u16, jpeg_encoder::ColorType::Bgra).map_err(|e| e.to_string())?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::Rect;

    fn solid(w: usize, h: usize, v: u8) -> Frame {
        Frame { width: w, height: h, bgra: vec![v; w * h * 4] }
    }

    #[test]
    fn screen_diff_percentage() {
        let a = vec![10u8; 100];
        let mut b = a.clone();
        assert_eq!(diff_pct(&a, &b), 0.0);
        b[0] = 35; // +25 > 24
        b[1] = 34; // +24 is not a change
        assert_eq!(diff_pct(&a, &b), 1.0);
        assert_eq!(diff_pct(&a, &[]), 100.0);
        assert_eq!(diff_pct(&[], &[]), 100.0);
    }

    #[test]
    fn thumb_is_96_wide_and_averages() {
        let mut f = solid(1920, 1080, 0);
        for y in 0..1080 {
            for x in 960..1920 {
                let o = (y * 1920 + x) * 4;
                f.bgra[o..o + 3].copy_from_slice(&[255, 255, 255]);
            }
        }
        let t = thumb(&f);
        assert_eq!(t.len(), 96 * 54);
        assert_eq!(t[0], 0);
        assert_eq!(t[95], 255);
    }

    #[test]
    fn resize_keeps_flat_colors_and_sizes() {
        let f = solid(1920, 1080, 77);
        for (w, h) in [(1280, 720), (640, 360), (333, 187)] {
            let r = resize(&f, w, h);
            assert_eq!((r.width, r.height, r.bgra.len()), (w, h, w * h * 4));
            assert!(r.bgra.iter().all(|&v| v == 77));
        }
    }

    #[test]
    fn marks_layout_draws_box_and_badge() {
        let mut f = solid(200, 100, 0);
        let e = Element { id: 12, name: String::new(), control_type: "Button".into(), automation_id: String::new(), bounds: Rect { x: 50, y: 40, width: 30, height: 20 }, cx: 65, cy: 50 };
        draw_marks(&mut f, &[e]);
        let px = |x: usize, y: usize| { let o = (y * 200 + x) * 4; [f.bgra[o], f.bgra[o + 1], f.bgra[o + 2]] };
        assert!(px(50, 40)[2] > 150, "box edge is red");
        assert_eq!(px(65, 50), [0, 0, 0], "box interior untouched");
        let (lw, lh) = label_size(12);
        assert_eq!((lw, lh), (28, 18));
        assert!(px(50, 40 - lh as usize)[2] > 150, "badge sits above the box");
        assert_eq!(px(5, 5), [0, 0, 0]);
    }

    #[test]
    fn encoders_produce_valid_headers() {
        let f = solid(64, 48, 128);
        let p = encode_png(&f).unwrap();
        assert_eq!(&p[..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(u32::from_be_bytes(p[16..20].try_into().unwrap()), 64);
        assert_eq!(u32::from_be_bytes(p[20..24].try_into().unwrap()), 48);
        let j = encode_jpeg(&f, 75).unwrap();
        assert_eq!(&j[..2], &[0xFF, 0xD8]);
        assert_eq!(&j[j.len() - 2..], &[0xFF, 0xD9]);
        let s = f.sub(10, 5, 8, 8);
        assert_eq!((s.width, s.height, s.bgra.len()), (8, 8, 256));
    }
}
