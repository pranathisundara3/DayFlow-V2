//! Mirage OCR helpers: image decoding and parsing of the `cactus_describe` document.
//! Pure (no engine calls), unit tested on every platform.
//!
//! Engine facts used (docs.rs/cactus-sys `cactus_describe`):
//! `cactus_describe(rgb, width, height, options, language, keywords, out, out_capacity) -> tokens | <0`
//! * `rgb`: packed 8-bit RGB, `width*height*3` bytes, rows top to bottom, any positive size; the engine
//!   fits it to its own 512-pixel canvas (so very small print may be unreadable).
//! * `options`: JSON object, e.g. `{"sections":["text"],"max_text_lines":N,"max_tokens":N}`. Unknown keys
//!   and non-JSON strings are silently ignored.
//! * Output document: `{"scene":..,"objects":[..],"text":[{"string","bbox":[l,t,r,b],"score"}],..}` with
//!   positions on a 0..1000 scale. `out` is never truncated; too small fails with
//!   `output buffer is too small: <n> bytes needed`.
//! Not documented: reading order of `text`, or OCR accuracy; lines are sorted top-to-bottom here.

// Only called from the Android build (still unit tested everywhere).
#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use image::{imageops::FilterType, DynamicImage, ImageFormat, RgbImage};
use serde_json::Value;

const MAX_IMAGE_BYTES: usize = 16 * 1024 * 1024;
const MAX_SOURCE_SIDE: u32 = 8000;
/// The web layer already limits the longest side to 1600 px; enforce it here too.
const MAX_SIDE: u32 = 1600;
const MAX_TEXT_CHARS: usize = 20_000;

pub struct RgbPixels {
    pub width: u32,
    pub height: u32,
    pub rgb: Vec<u8>,
}

/// Decodes a JPEG/PNG (standard base64, optional `data:` prefix tolerated) into packed RGB.
/// Transparent pixels are composited onto white; the longest side is capped at 1600 px.
pub fn decode_image_base64(b64: &str) -> Result<RgbPixels, String> {
    use base64::Engine as _;
    let b64 = b64.trim();
    let b64 = b64.split_once("base64,").map(|(_, rest)| rest).unwrap_or(b64);
    if b64.len() > MAX_IMAGE_BYTES * 4 / 3 + 8 {
        return Err("image is too large".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| format!("image is not valid base64: {e}"))?;
    decode_image(&bytes)
}

pub fn decode_image(bytes: &[u8]) -> Result<RgbPixels, String> {
    let format = image::guess_format(bytes).map_err(|_| "image is not a JPEG or PNG".to_string())?;
    if format != ImageFormat::Jpeg && format != ImageFormat::Png {
        return Err("image must be a JPEG or PNG".into());
    }
    let img = image::load_from_memory_with_format(bytes, format).map_err(|e| format!("could not decode the image: {e}"))?;
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 || w > MAX_SOURCE_SIDE || h > MAX_SOURCE_SIDE {
        return Err("image dimensions are not supported".into());
    }
    let rgb: RgbImage = if img.color().has_alpha() {
        let rgba = img.to_rgba8();
        let mut out = RgbImage::new(w, h);
        for (x, y, p) in rgba.enumerate_pixels() {
            let a = p[3] as u32;
            let blend = |c: u8| ((c as u32 * a + 255 * (255 - a) + 127) / 255) as u8;
            out.put_pixel(x, y, image::Rgb([blend(p[0]), blend(p[1]), blend(p[2])]));
        }
        out
    } else {
        img.to_rgb8()
    };
    let rgb = if w.max(h) > MAX_SIDE {
        let scale = MAX_SIDE as f64 / w.max(h) as f64;
        let nw = ((w as f64 * scale).round() as u32).max(1);
        let nh = ((h as f64 * scale).round() as u32).max(1);
        DynamicImage::ImageRgb8(rgb).resize_exact(nw, nh, FilterType::Triangle).to_rgb8()
    } else {
        rgb
    };
    Ok(RgbPixels { width: rgb.width(), height: rgb.height(), rgb: rgb.into_raw() })
}

/// The `options` JSON for `cactus_describe`: only the text section, bounded work.
pub fn describe_options() -> &'static str {
    r#"{"sections":["text"],"max_text_lines":120,"max_tokens":2048}"#
}

/// Extracts the recognised lines from the describe document, top to bottom then left to right.
/// Returns an empty string when the image has no text.
pub fn text_from_describe(raw: &[u8]) -> Result<String, String> {
    let end = raw.iter().position(|b| *b == 0).unwrap_or(raw.len());
    let doc: Value = serde_json::from_slice(&raw[..end]).map_err(|e| format!("engine returned invalid JSON: {e}"))?;
    let lines = match doc.get("text").and_then(Value::as_array) {
        Some(l) => l,
        None => return Ok(String::new()),
    };
    let mut found: Vec<(f64, f64, String)> = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let s = match line.get("string").and_then(Value::as_str) {
            Some(s) => s.trim(),
            None => continue,
        };
        if s.is_empty() {
            continue;
        }
        let (top, left, bottom) = match line.get("bbox").and_then(Value::as_array).map(|b| b.iter().map(|v| v.as_f64()).collect::<Vec<_>>()) {
            Some(b) if b.len() == 4 && b.iter().all(Option::is_some) => (b[1].unwrap(), b[0].unwrap(), b[3].unwrap()),
            _ => (i as f64 * 1000.0, 0.0, i as f64 * 1000.0), // no box: keep the engine's order
        };
        found.push(((top + bottom) / 2.0, left, s.to_string()));
    }
    found.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal)));
    let joined = found.into_iter().map(|(_, _, s)| s).collect::<Vec<_>>().join("\n");
    Ok(joined.chars().take(MAX_TEXT_CHARS).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;
    use std::io::Cursor;

    fn encode(img: DynamicImage, fmt: ImageFormat) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        img.write_to(&mut buf, fmt).unwrap();
        buf.into_inner()
    }

    #[test]
    fn decodes_png_and_jpeg_to_packed_rgb() {
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(7, 3, image::Rgb([200, 100, 50])));
        let png = decode_image(&encode(img.clone(), ImageFormat::Png)).unwrap();
        assert_eq!((png.width, png.height, png.rgb.len()), (7, 3, 7 * 3 * 3));
        assert_eq!(&png.rgb[0..3], &[200, 100, 50]);
        let jpg = decode_image(&encode(img, ImageFormat::Jpeg)).unwrap();
        assert_eq!((jpg.width, jpg.height, jpg.rgb.len()), (7, 3, 63));
    }

    #[test]
    fn composites_transparency_onto_white() {
        let img = DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(2, 2, image::Rgba([0, 0, 0, 0])));
        let out = decode_image(&encode(img, ImageFormat::Png)).unwrap();
        assert!(out.rgb.iter().all(|b| *b == 255));
    }

    #[test]
    fn caps_the_longest_side() {
        let img = DynamicImage::ImageRgb8(RgbImage::new(3200, 800));
        let out = decode_image(&encode(img, ImageFormat::Png)).unwrap();
        assert_eq!((out.width, out.height), (1600, 400));
        assert_eq!(out.rgb.len(), 1600 * 400 * 3);
    }

    #[test]
    fn rejects_bad_input() {
        assert!(decode_image(b"not an image").is_err());
        assert!(decode_image(b"GIF89a....").is_err());
        assert!(decode_image_base64("@@@").is_err());
        let png = encode(DynamicImage::ImageRgb8(RgbImage::new(2, 2)), ImageFormat::Png);
        let b64 = base64::engine::general_purpose::STANDARD.encode(&png);
        assert!(decode_image_base64(&b64).is_ok());
        assert!(decode_image_base64(&format!("data:image/png;base64,{b64}")).is_ok());
        assert!(decode_image(&png[..png.len() / 2]).is_err());
    }

    #[test]
    fn orders_lines_top_to_bottom() {
        let doc = br#"{"text":[
            {"string":"Total 7.75","bbox":[100,600,500,640],"score":0.9},
            {"string":"  GreenMart ","bbox":[100,100,500,140],"score":0.9},
            {"string":"","bbox":[0,0,1,1],"score":0.1},
            {"string":"oat milk 3.50","bbox":[100,300,500,340],"score":0.8}
        ]}"#;
        assert_eq!(text_from_describe(doc).unwrap(), "GreenMart\noat milk 3.50\nTotal 7.75");
    }

    #[test]
    fn handles_missing_boxes_and_empty_documents() {
        assert_eq!(text_from_describe(br#"{"text":[{"string":"a"},{"string":"b"}]}"#).unwrap(), "a\nb");
        assert_eq!(text_from_describe(br#"{"scene":{}}"#).unwrap(), "");
        assert_eq!(text_from_describe(br#"{"text":[]}"#).unwrap(), "");
        assert!(text_from_describe(b"{\"text\":[{\"str").is_err());
    }

    #[test]
    fn options_are_valid_json() {
        let v: Value = serde_json::from_str(describe_options()).unwrap();
        assert_eq!(v["sections"][0], "text");
    }
}
