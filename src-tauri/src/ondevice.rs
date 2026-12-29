//! On-device AI commands called by the web layer (see src/lib/ondevice/NATIVE_CONTRACT.md).
//!
//! Only speech-to-text (Whistle, through the Cactus engine) exists so far, and only in the Android
//! build: Cactus publishes Windows binaries for the gnullvm toolchain, not MSVC, so desktop builds
//! report every engine as unavailable and the web layer falls back to the browser / rules.
//! OCR (Mirage) and extraction (Needle 3) are not wired yet and always report unavailable.
//!
//! The Cactus engine keeps ONE process-global model per kind behind a non-thread-safe runtime, so
//! every call into it goes through `ENGINE_LOCK`.

// The engine helpers below are only called from the Android build (they are still unit tested everywhere).
#![cfg_attr(not(target_os = "android"), allow(dead_code))]

use serde::Serialize;
use serde_json::Value;

const WHISTLE_ID: &str = "whistle";
const WHISTLE_FILE: &str = "whistle.cact";
const WHISTLE_URL: &str = "https://huggingface.co/Cactus-Compute/whistle/resolve/main/whistle.cact?download=true";
const WHISTLE_SIZE_MB: f64 = 16.9;
/// A real `whistle.cact` is ~17 MB. Anything far smaller is a truncated or error download.
const WHISTLE_MIN_BYTES: u64 = 10 * 1024 * 1024;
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
    use base64::Engine as _;
    use std::ffi::{c_char, c_int, c_ulonglong, CStr, CString};
    use std::io::{Read, Write};
    use std::path::PathBuf;
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter, Manager};

    use cactus_sys::engine as engine;

    /// Serialises every call into the process-global engine. `true` once Whistle is loaded.
    static ENGINE_LOCK: Mutex<bool> = Mutex::new(false);

    fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("models");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }

    fn whistle_path(app: &AppHandle) -> Result<PathBuf, String> {
        Ok(models_dir(app)?.join(WHISTLE_FILE))
    }

    fn whistle_installed(app: &AppHandle) -> bool {
        whistle_path(app)
            .ok()
            .and_then(|p| std::fs::metadata(p).ok())
            .map(|m| m.len() >= WHISTLE_MIN_BYTES)
            .unwrap_or(false)
    }

    /// Must be called with `ENGINE_LOCK` held. The pointer is only valid until the next engine call.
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

    pub fn status(app: &AppHandle) -> Status {
        let installed = whistle_installed(app);
        Status {
            stt: installed,
            ocr: false,
            extract: false,
            models: vec![ModelInfo { id: WHISTLE_ID, kind: "stt", size_mb: WHISTLE_SIZE_MB, installed }],
        }
    }

    pub fn download(app: &AppHandle, id: &str) -> Result<bool, String> {
        if id != WHISTLE_ID {
            return Err(format!("unknown model: {id}"));
        }
        let target = whistle_path(app)?;
        let partial = target.with_extension("cact.part");
        let response = ureq::get(WHISTLE_URL).call().map_err(|e| format!("download failed: {e}"))?;
        let total = response
            .headers()
            .get("content-length")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or((WHISTLE_SIZE_MB * 1024.0 * 1024.0) as u64);
        let mut reader = response.into_body().into_reader();
        let mut file = std::fs::File::create(&partial).map_err(|e| e.to_string())?;
        let mut buf = [0u8; 64 * 1024];
        let mut received: u64 = 0;
        let mut last_emit = 0u64;
        let to_mb = |b: u64| b as f64 / (1024.0 * 1024.0);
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
                    DownloadProgress { id: id.to_string(), received_mb: to_mb(received), total_mb: to_mb(total) },
                );
            }
        }
        file.flush().map_err(|e| e.to_string())?;
        drop(file);
        if received < WHISTLE_MIN_BYTES {
            let _ = std::fs::remove_file(&partial);
            return Err(format!("download is too small ({received} bytes); the file is incomplete"));
        }
        std::fs::rename(&partial, &target).map_err(|e| e.to_string())?;
        let _ = app.emit(
            "ondevice://download",
            DownloadProgress { id: id.to_string(), received_mb: to_mb(received), total_mb: to_mb(received) },
        );
        Ok(true)
    }

    pub fn delete(app: &AppHandle, id: &str) -> Result<bool, String> {
        if id != WHISTLE_ID {
            return Err(format!("unknown model: {id}"));
        }
        let path = whistle_path(app)?;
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

        let mut loaded = ENGINE_LOCK.lock().map_err(|_| "speech engine lock was poisoned".to_string())?;
        if !*loaded {
            if !whistle_installed(app) {
                return Err("the Whistle speech model is not installed".into());
            }
            let weights = std::fs::read(whistle_path(app)?).map_err(|e| e.to_string())?;
            let rc = unsafe { engine::cactus_load(weights.as_ptr(), weights.len() as c_ulonglong) };
            if rc != 0 {
                return Err(format!("could not load the speech model: {}", last_error()));
            }
            // The weights are copied into the engine; confirm the speech model really is loaded.
            let speech = unsafe { (engine::cactus_models() as u32) & (engine::CACTUS_SPEECH as u32) } != 0;
            if !speech {
                return Err("the loaded model is not a speech model".into());
            }
            *loaded = true;
        }

        let mut out = vec![0u8; 64 * 1024];
        loop {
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
pub fn ondevice_ocr(_image_base64: String) -> Result<Transcript, String> {
    Err("on-device OCR (Mirage) is not wired yet".into())
}

#[tauri::command]
pub fn ondevice_extract(_text: String, _today: String, _schema: Vec<String>) -> Result<Value, String> {
    Err("on-device extraction (Needle 3) is not wired yet".into())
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
}
