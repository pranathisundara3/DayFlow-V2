//! On-device AI commands called by the web layer (see src/lib/ondevice/NATIVE_CONTRACT.md).
//!
//! Three models run through the Cactus engine, Android build only: Whistle (speech to text),
//! Needle 3 (tool-calling extraction, see `extract.rs`) and Mirage (vision / OCR, see `ocr.rs`).
//! Cactus publishes Windows binaries for the gnullvm toolchain, not MSVC, so desktop builds report
//! every engine as unavailable and the web layer falls back to the browser / rules.
//!
//! The Cactus engine keeps ONE process-global model per kind behind a non-thread-safe runtime, so
//! every call into it (of any kind, including `cactus_last_error` copies) goes through `ENGINE_LOCK`.

// The engine helpers below are only called from the Android build (they are still unit tested everywhere).
#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use serde::Serialize;
use serde_json::Value;

/// A downloadable `.cact` archive. Sizes are in MiB (what the progress event reports).
pub struct ModelSpec {
    pub id: &'static str,
    /// `"stt" | "ocr" | "extract"`
    pub kind: &'static str,
    pub file: &'static str,
    pub url: &'static str,
    pub size_mb: f64,
    /// Anything smaller is a truncated or error download.
    pub min_bytes: u64,
}

const MIB: u64 = 1024 * 1024;
pub const WHISTLE_ID: &str = "whistle";
pub const NEEDLE_ID: &str = "needle3";
pub const MIRAGE_ID: &str = "mirage";

/// Sizes checked against the Hugging Face tree API: whistle.cact ~16.9 MiB, needle3.cact 35 335 380 B
/// (33.7 MiB), mirage.cact 21 611 043 B (20.6 MiB).
pub const MODELS: [ModelSpec; 3] = [
    ModelSpec {
        id: WHISTLE_ID,
        kind: "stt",
        file: "whistle.cact",
        url: "https://huggingface.co/Cactus-Compute/whistle/resolve/main/whistle.cact?download=true",
        size_mb: 16.9,
        min_bytes: 10 * MIB,
    },
    ModelSpec {
        id: NEEDLE_ID,
        kind: "extract",
        file: "needle3.cact",
        url: "https://huggingface.co/Cactus-Compute/needle3/resolve/main/needle3.cact?download=true",
        size_mb: 33.7,
        min_bytes: 25 * MIB,
    },
    ModelSpec {
        id: MIRAGE_ID,
        kind: "ocr",
        file: "mirage.cact",
        url: "https://huggingface.co/Cactus-Compute/mirage/resolve/main/mirage.cact?download=true",
        size_mb: 20.6,
        min_bytes: 15 * MIB,
    },
];

pub fn find_model(id: &str) -> Option<&'static ModelSpec> {
    MODELS.iter().find(|m| m.id == id)
}

const WHISTLE_LANGUAGES: [&str; 7] = ["en", "de", "fr", "es", "it", "nl", "pl"];
const MAX_AUDIO_SECONDS: usize = 60;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    id: &'static str,
    kind: &'static str,
    size_mb: f64,
    installed: bool,
}

#[derive(Serialize)]
pub struct Status {
    stt: bool,
    ocr: bool,
    extract: bool,
    models: Vec<ModelInfo>,
}

/// Builds the status document; an engine is ready only when its model is installed.
pub fn build_status(installed: impl Fn(&ModelSpec) -> bool) -> Status {
    let models: Vec<ModelInfo> = MODELS
        .iter()
        .map(|m| ModelInfo { id: m.id, kind: m.kind, size_mb: m.size_mb, installed: installed(m) })
        .collect();
    let ready = |kind: &str| models.iter().any(|m| m.kind == kind && m.installed);
    Status { stt: ready("stt"), ocr: ready("ocr"), extract: ready("extract"), models }
}

#[derive(Serialize)]
pub struct Transcript {
    text: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    id: String,
    received_mb: f64,
    total_mb: f64,
}

/// Parses a 16 kHz mono 16-bit PCM WAV into f32 samples in [-1, 1].
pub fn wav_to_f32(bytes: &[u8]) -> Result<Vec<f32>, String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("audio is not a WAV file".into());
    }
    let mut pos = 12;
    let mut format_ok = false;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]]) as usize;
        let body = pos + 8;
        let end = body.checked_add(size).ok_or("corrupt WAV chunk")?.min(bytes.len());
        if id == b"fmt " {
            if end - body < 16 {
                return Err("WAV fmt chunk is too short".into());
            }
            let tag = u16::from_le_bytes([bytes[body], bytes[body + 1]]);
            let channels = u16::from_le_bytes([bytes[body + 2], bytes[body + 3]]);
            let rate = u32::from_le_bytes([bytes[body + 4], bytes[body + 5], bytes[body + 6], bytes[body + 7]]);
            let bits = u16::from_le_bytes([bytes[body + 14], bytes[body + 15]]);
            if tag != 1 || channels != 1 || rate != 16_000 || bits != 16 {
                return Err(format!(
                    "audio must be 16 kHz mono 16-bit PCM (got format {tag}, {channels} ch, {rate} Hz, {bits} bit)"
                ));
            }
            format_ok = true;
        } else if id == b"data" {
            if !format_ok {
                return Err("WAV data chunk came before the fmt chunk".into());
            }
            let samples = (end - body) / 2;
            if samples == 0 {
                return Err("audio is empty".into());
            }
            if samples > MAX_AUDIO_SECONDS * 16_000 {
                return Err(format!("audio is longer than {MAX_AUDIO_SECONDS} seconds"));
            }
            return Ok(bytes[body..body + samples * 2]
                .chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
                .collect());
        }
        // Chunks are word aligned.
        pos = body.saturating_add(size).saturating_add(size & 1);
    }
    Err("WAV has no data chunk".into())
}

/// The language code to pass to the engine, or `None` to let it detect the language.
pub fn engine_language(requested: &str) -> Option<&'static str> {
    let code = requested.trim().to_lowercase();
    let code = code.split(['-', '_']).next().unwrap_or("");
    WHISTLE_LANGUAGES.iter().copied().find(|l| *l == code)
}

/// Extracts `text` from the engine's JSON envelope.
pub fn transcript_from_json(raw: &[u8]) -> Result<String, String> {
    let end = raw.iter().position(|b| *b == 0).unwrap_or(raw.len());
    let value: Value = serde_json::from_slice(&raw[..end]).map_err(|e| format!("engine returned invalid JSON: {e}"))?;
    Ok(value.get("text").and_then(Value::as_str).unwrap_or("").trim().to_string())
}

// ---------------------------------------------------------------------------------------------
// Android: the real engine
// ---------------------------------------------------------------------------------------------
#[cfg(target_os = "android")]
mod native {
    use super::*;
    use crate::{extract, ocr};
    use base64::Engine as _;
    use std::ffi::{c_char, c_int, c_ulonglong, CStr, CString};
    use std::io::{Read, Write};
    use std::path::PathBuf;
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter, Manager};

    use cactus_sys::engine as engine;

    /// Which model kinds are loaded into the engine (weights cannot be unloaded).
    #[derive(Default)]
    struct Loaded {
        speech: bool,
        text: bool,
        vision: bool,
    }

    /// Serialises EVERY call into the process-global engine, of every kind.
    static ENGINE_LOCK: Mutex<Loaded> = Mutex::new(Loaded { speech: false, text: false, vision: false });

    fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }

    fn model_path(app: &AppHandle, spec: &ModelSpec) -> Result<PathBuf, String> {
        Ok(models_dir(app)?.join(spec.file))
    }

    fn installed(app: &AppHandle, spec: &ModelSpec) -> bool {
        model_path(app, spec)
            .ok()
            .and_then(|p| std::fs::metadata(p).ok())
            .map(|m| m.len() >= spec.min_bytes)
            .unwrap_or(false)
    }

    /// Must be called with `ENGINE_LOCK` held. The pointer is only valid until the next engine call,
    /// so the text is copied here.
    fn last_error() -> String {
        unsafe {
            let p = engine::cactus_last_error();
            if p.is_null() {
                "unknown engine error".to_string()
            } else {
                CStr::from_ptr(p).to_string_lossy().into_owned()
            }
        }
    }

    /// Loads `spec` into the engine unless that kind is already loaded. Call with the lock held.
    fn ensure_loaded(app: &AppHandle, spec: &ModelSpec, flag: &mut bool, bit: u32, what: &str) -> Result<(), String> {
        if *flag {
            return Ok(());
        }
        if !installed(app, spec) {
            return Err(format!("the {what} model is not installed"));
        }
        let weights = std::fs::read(model_path(app, spec)?).map_err(|e| e.to_string())?;
        let rc = unsafe { engine::cactus_load(weights.as_ptr(), weights.len() as c_ulonglong) };
        if rc != 0 {
            return Err(format!("could not load the {what} model: {}", last_error()));
        }
        // The weights are copied into the engine; confirm the right kind really is loaded.
        if unsafe { (engine::cactus_models() as u32) & bit } == 0 {
            return Err(format!("the loaded file is not a {what} model"));
        }
        *flag = true;
        Ok(())
    }

    pub fn status(app: &AppHandle) -> Status {
        build_status(|m| installed(app, m))
    }

    pub fn download(app: &AppHandle, id: &str) -> Result<bool, String> {
        let spec = find_model(id).ok_or_else(|| format!("unknown model: {id}"))?;
        let target = model_path(app, spec)?;
        let partial = target.with_extension("cact.part");
        let result = fetch(app, spec, &partial);
        match result {
            Ok(received) => {
                std::fs::rename(&partial, &target).map_err(|e| e.to_string())?;
                let mb = received as f64 / MIB as f64;
                let _ = app.emit("ondevice://download", DownloadProgress { id: id.to_string(), received_mb: mb, total_mb: mb });
                Ok(true)
            }
            Err(e) => {
                let _ = std::fs::remove_file(&partial);
                Err(e)
            }
        }
    }

    fn fetch(app: &AppHandle, spec: &ModelSpec, partial: &std::path::Path) -> Result<u64, String> {
        let response = ureq::get(spec.url).call().map_err(|e| format!("download failed: {e}"))?;
        let total = response
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or((spec.size_mb * MIB as f64) as u64);
        let mut reader = response.into_body().into_reader();
        let mut file = std::fs::File::create(partial).map_err(|e| e.to_string())?;
        let mut buf = [0u8; 64 * 1024];
        let mut received: u64 = 0;
        let mut last_emit = 0u64;
        let to_mb = |b: u64| b as f64 / MIB as f64;
        loop {
            let n = reader.read(&mut buf).map_err(|e| format!("download interrupted: {e}"))?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            received += n as u64;
            if received - last_emit >= 256 * 1024 {
                last_emit = received;
                let _ = app.emit(
                    "ondevice://download",
                    DownloadProgress { id: spec.id.to_string(), received_mb: to_mb(received), total_mb: to_mb(total) },
                );
            }
        }
        file.flush().map_err(|e| e.to_string())?;
        if received < spec.min_bytes {
            return Err(format!("download is too small ({received} bytes); the file is incomplete"));
        }
        Ok(received)
    }

    pub fn delete(app: &AppHandle, id: &str) -> Result<bool, String> {
        let spec = find_model(id).ok_or_else(|| format!("unknown model: {id}"))?;
        let path = model_path(app, spec)?;
        if path.exists() {
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
        // The engine cannot unload weights, so memory is only freed when the app restarts.
        Ok(true)
    }

    pub fn transcribe(app: &AppHandle, wav_base64: &str, language: &str) -> Result<Transcript, String> {
        let wav = base64::engine::general_purpose::STANDARD
            .decode(wav_base64.trim())
            .map_err(|e| format!("audio is not valid base64: {e}"))?;
        let pcm = wav_to_f32(&wav)?;
        let lang = engine_language(language).map(|l| CString::new(l).expect("static language code"));
        let lang_ptr = lang.as_ref().map_or(std::ptr::null(), |l| l.as_ptr());

        let mut state = ENGINE_LOCK.lock().map_err(|_| "engine lock was poisoned".to_string())?;
        let spec = find_model(WHISTLE_ID).expect("whistle is registered");
        ensure_loaded(app, spec, &mut state.speech, engine::CACTUS_SPEECH as u32, "speech")?;

        let mut out = vec![0u8; 64 * 1024];
        loop {
            // cactus_transcribe(pcm, samples, language, keywords, word_timestamps, out, out_capacity)
            let rc = unsafe {
                engine::cactus_transcribe(
                    pcm.as_ptr(),
                    pcm.len() as c_int,
                    lang_ptr,
                    std::ptr::null(),
                    0,
                    out.as_mut_ptr() as *mut c_char,
                    out.len() as c_int,
                )
            };
            if rc >= 0 {
                return Ok(Transcript { text: transcript_from_json(&out)? });
            }
            let message = last_error();
            // The engine never truncates: it reports the buffer is too small, so retry with a larger one.
            if message.contains("output buffer is too small") && out.len() < 4 * 1024 * 1024 {
                out.resize(out.len() * 4, 0);
                continue;
            }
            return Err(format!("transcription failed: {message}"));
        }
    }

    pub fn extract(app: &AppHandle, text: &str, today: &str, schema: &[String]) -> Result<Value, String> {
        let facts = extract::date_fact(today).ok_or("today must be a valid YYYY-MM-DD date")?;
        let tools = match extract::build_tools_json(schema) {
            Some(t) => t,
            None => return Ok(serde_json::json!({ "actions": [] })),
        };
        let query: String = text.trim().chars().take(extract::MAX_INPUT_CHARS).filter(|c| *c != '\0').collect();
        if query.is_empty() {
            return Ok(serde_json::json!({ "actions": [] }));
        }
        let system = CString::new(facts).map_err(|e| e.to_string())?;
        let tools = CString::new(tools).map_err(|e| e.to_string())?;
        let input = CString::new(query).map_err(|e| e.to_string())?;

        let mut state = ENGINE_LOCK.lock().map_err(|_| "engine lock was poisoned".to_string())?;
        let spec = find_model(NEEDLE_ID).expect("needle3 is registered");
        ensure_loaded(app, spec, &mut state.text, engine::CACTUS_TEXT as u32, "extraction")?;

        // cactus_init(system_prompt, tools_json, tool_index_path) -> tokens (>0) | <0. The tools and the
        // date fact change per call, so the prefix is rebuilt each time.
        let tokens = unsafe { engine::cactus_init(system.as_ptr(), tools.as_ptr(), std::ptr::null()) };
        if tokens <= 0 {
            return Err(format!("could not prepare the extraction model: {}", last_error()));
        }
        unsafe { engine::cactus_reset() };

        let mut out = vec![0u8; 64 * 1024];
        loop {
            // cactus_complete(input, pcm, samples, max_new_tokens, out, out_capacity) -> tokens | <0
            let rc = unsafe {
                engine::cactus_complete(input.as_ptr(), std::ptr::null(), 0, 512, out.as_mut_ptr() as *mut c_char, out.len() as c_int)
            };
            if rc < 0 {
                return Err(format!("extraction failed: {}", last_error()));
            }
            // The engine silently truncates a too-small buffer; that shows up as full-length unparsable JSON.
            let len = out.iter().position(|b| *b == 0).unwrap_or(out.len());
            let actions = extract::parse_actions(&out, schema, today);
            if actions.is_err() && len + 1 >= out.len() && out.len() < 1024 * 1024 {
                out.resize(out.len() * 4, 0);
                unsafe { engine::cactus_reset() };
                continue;
            }
            return actions.map(|a| serde_json::json!({ "actions": a }));
        }
    }

    pub fn ocr(app: &AppHandle, image_base64: &str) -> Result<Transcript, String> {
        let img = ocr::decode_image_base64(image_base64)?;
        let options = CString::new(ocr::describe_options()).expect("static options");

        let mut state = ENGINE_LOCK.lock().map_err(|_| "engine lock was poisoned".to_string())?;
        let spec = find_model(MIRAGE_ID).expect("mirage is registered");
        ensure_loaded(app, spec, &mut state.vision, engine::CACTUS_VISION as u32, "vision")?;

        let mut out = vec![0u8; 256 * 1024];
        loop {
            // cactus_describe(rgb, width, height, options, language, keywords, out, out_capacity) -> tokens | <0
            let rc = unsafe {
                engine::cactus_describe(
                    img.rgb.as_ptr(),
                    img.width as c_int,
                    img.height as c_int,
                    options.as_ptr(),
                    std::ptr::null(),
                    std::ptr::null(),
                    out.as_mut_ptr() as *mut c_char,
                    out.len() as c_int,
                )
            };
            if rc >= 0 {
                return Ok(Transcript { text: ocr::text_from_describe(&out)? });
            }
            let message = last_error();
            if message.contains("output buffer is too small") && out.len() < 8 * 1024 * 1024 {
                out.resize(out.len() * 4, 0);
                continue;
            }
            return Err(format!("could not read the image: {message}"));
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Everything else (desktop, iOS): no engine linked
// ---------------------------------------------------------------------------------------------
#[cfg(not(target_os = "android"))]
mod native {
    use super::*;
    use tauri::AppHandle;

    const UNSUPPORTED: &str = "on-device models are only available in the Android build for now";

    pub fn status(_app: &AppHandle) -> Status {
        Status { stt: false, ocr: false, extract: false, models: vec![] }
    }
    pub fn download(_app: &AppHandle, _id: &str) -> Result<bool, String> {
        Err(UNSUPPORTED.into())
    }
    pub fn delete(_app: &AppHandle, _id: &str) -> Result<bool, String> {
        Err(UNSUPPORTED.into())
    }
    pub fn transcribe(_app: &AppHandle, _wav_base64: &str, _language: &str) -> Result<Transcript, String> {
        Err(UNSUPPORTED.into())
    }
    pub fn extract(_app: &AppHandle, _text: &str, _today: &str, _schema: &[String]) -> Result<Value, String> {
        Err(UNSUPPORTED.into())
    }
    pub fn ocr(_app: &AppHandle, _image_base64: &str) -> Result<Transcript, String> {
        Err(UNSUPPORTED.into())
    }
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------
#[tauri::command]
pub fn ondevice_status(app: tauri::AppHandle) -> Status {
    native::status(&app)
}

#[tauri::command]
pub async fn ondevice_model_download(app: tauri::AppHandle, id: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || native::download(&app, &id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn ondevice_model_delete(app: tauri::AppHandle, id: String) -> Result<bool, String> {
    native::delete(&app, &id)
}

#[tauri::command]
pub async fn ondevice_stt_transcribe(app: tauri::AppHandle, wav_base64: String, language: String) -> Result<Transcript, String> {
    tauri::async_runtime::spawn_blocking(move || native::transcribe(&app, &wav_base64, &language))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ondevice_ocr(app: tauri::AppHandle, image_base64: String) -> Result<Transcript, String> {
    tauri::async_runtime::spawn_blocking(move || native::ocr(&app, &image_base64))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ondevice_extract(app: tauri::AppHandle, text: String, today: String, schema: Vec<String>) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || native::extract(&app, &text, &today, &schema))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(rate: u32, channels: u16, bits: u16, samples: &[i16]) -> Vec<u8> {
        let data: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        let mut v = Vec::new();
        v.extend_from_slice(b"RIFF");
        v.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
        v.extend_from_slice(b"WAVEfmt ");
        v.extend_from_slice(&16u32.to_le_bytes());
        v.extend_from_slice(&1u16.to_le_bytes());
        v.extend_from_slice(&channels.to_le_bytes());
        v.extend_from_slice(&rate.to_le_bytes());
        v.extend_from_slice(&(rate * channels as u32 * bits as u32 / 8).to_le_bytes());
        v.extend_from_slice(&(channels * bits / 8).to_le_bytes());
        v.extend_from_slice(&bits.to_le_bytes());
        v.extend_from_slice(b"data");
        v.extend_from_slice(&(data.len() as u32).to_le_bytes());
        v.extend_from_slice(&data);
        v
    }

    #[test]
    fn parses_valid_wav_to_unit_range() {
        let pcm = wav_to_f32(&wav(16_000, 1, 16, &[0, 16384, -16384, 32767, -32768])).unwrap();
        assert_eq!(pcm.len(), 5);
        assert_eq!(pcm[0], 0.0);
        assert!((pcm[1] - 0.5).abs() < 1e-6);
        assert!((pcm[2] + 0.5).abs() < 1e-6);
        assert!(pcm[3] < 1.0 && pcm[4] == -1.0);
    }

    #[test]
    fn rejects_wrong_format() {
        assert!(wav_to_f32(&wav(44_100, 1, 16, &[1, 2])).is_err());
        assert!(wav_to_f32(&wav(16_000, 2, 16, &[1, 2])).is_err());
        assert!(wav_to_f32(&wav(16_000, 1, 8, &[1, 2])).is_err());
        assert!(wav_to_f32(b"not a wav at all, definitely not").is_err());
        assert!(wav_to_f32(&wav(16_000, 1, 16, &[])).is_err());
    }

    #[test]
    fn rejects_audio_over_the_limit() {
        let too_long = vec![0i16; MAX_AUDIO_SECONDS * 16_000 + 2];
        assert!(wav_to_f32(&wav(16_000, 1, 16, &too_long)).is_err());
    }

    #[test]
    fn picks_supported_languages_only() {
        assert_eq!(engine_language("en-US"), Some("en"));
        assert_eq!(engine_language("DE"), Some("de"));
        assert_eq!(engine_language("pl_PL"), Some("pl"));
        assert_eq!(engine_language("hi-IN"), None);
        assert_eq!(engine_language(""), None);
    }

    #[test]
    fn reads_text_from_the_engine_envelope() {
        let raw = b"{\"text\":\" hello world \",\"language\":\"en\",\"ttft_ms\":1.0,\"decode_tps\":2.0}\0\0\0";
        assert_eq!(transcript_from_json(raw).unwrap(), "hello world");
        assert_eq!(transcript_from_json(b"{\"language\":\"en\"}").unwrap(), "");
        assert!(transcript_from_json(b"nope").is_err());
    }

    #[test]
    fn registry_is_consistent() {
        assert_eq!(MODELS.len(), 3);
        for m in &MODELS {
            assert!(m.url.starts_with("https://huggingface.co/Cactus-Compute/") && m.url.contains(m.file));
            assert!(m.file.ends_with(".cact"));
            assert!((m.min_bytes as f64) < m.size_mb * MIB as f64);
            assert_eq!(find_model(m.id).unwrap().file, m.file);
        }
        assert!(find_model("nope").is_none());
        assert_eq!(find_model(WHISTLE_ID).unwrap().kind, "stt");
        assert_eq!(find_model(NEEDLE_ID).unwrap().kind, "extract");
        assert_eq!(find_model(MIRAGE_ID).unwrap().kind, "ocr");
    }

    #[test]
    fn status_flags_follow_installed_models() {
        let none = build_status(|_| false);
        assert!(!none.stt && !none.ocr && !none.extract && none.models.len() == 3);
        let only_needle = build_status(|m| m.id == NEEDLE_ID);
        assert!(!only_needle.stt && !only_needle.ocr && only_needle.extract);
        let all = build_status(|_| true);
        assert!(all.stt && all.ocr && all.extract);
        let json = serde_json::to_value(&only_needle).unwrap();
        assert_eq!(json["models"][1], serde_json::json!({ "id": "needle3", "kind": "extract", "sizeMb": 33.7, "installed": true }));
    }
}
