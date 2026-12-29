# On-device engine contract (Tauri / Rust side)

The web layer (`src/lib/ondevice`) calls these Tauri commands through
`window.__TAURI_INTERNALS__.invoke(cmd, args)`. Nothing imports `@tauri-apps/api`.
Every command is optional: if it is missing or errors, the web layer treats that engine as
unavailable and falls back (browser speech, rules extractor, OCR disabled). Return errors
as `Err(String)`; the UI never shows them as results.

All args are camelCase JSON. Base64 is standard (not URL-safe), no `data:` prefix.

## `ondevice_status`
Args: none.
```json
{ "stt": true, "ocr": false, "extract": true,
  "models": [ { "id": "whistle", "kind": "stt", "sizeMb": 16.9, "installed": true },
              { "id": "needle3", "kind": "extract", "sizeMb": 33.7, "installed": false },
              { "id": "mirage", "kind": "ocr", "sizeMb": 20.6, "installed": false } ] }
```
Model ids: `whistle` (stt), `needle3` (extract), `mirage` (ocr). `sizeMb` is MiB. On desktop `models` is `[]`.
`stt`/`ocr`/`extract` = engine loaded and ready (model installed AND native lib works).
`kind` is `"stt" | "ocr" | "extract"`. The result is cached by the web layer; it re-queries after a model download/delete.

## `ondevice_model_download`
Args: `{ "id": string }`. Resolves (returns `null`/`true`, any non-null-able value is fine; return `true`) when the model is installed. Rejects on failure.
Progress: emit Tauri event `ondevice://download` with payload `{ "id": string, "receivedMb": number, "totalMb": number }`.
(The web layer subscribes via the `plugin:event|listen` command.)

## `ondevice_model_delete`
Args: `{ "id": string }`. Returns `true` on success.

## `ondevice_stt_transcribe`
Args: `{ "wavBase64": string, "language": string }`
- `wavBase64`: WAV, **16 kHz, mono, 16-bit PCM**, max 60 s.
- `language`: two-letter code from `navigator.language` (e.g. `"en"`). If unsupported by the model, fall back to the model default.
Returns: `{ "text": string }` (empty string if nothing recognised).

## `ondevice_ocr`
Args: `{ "imageBase64": string }` (JPEG, longest side <= 1600 px).
Returns: `{ "text": string }` (lines joined with `\n`, top to bottom; empty when no text). The image is decoded to RGB natively (JPEG/PNG; alpha composited on white; >1600 px downscaled).

## `ondevice_extract`
Args: `{ "text": string, "today": "YYYY-MM-DD", "schema": string[] }`
`schema` is the allowed action kinds, currently `["agenda","expense","note","water"]`. Return only kinds in `schema`.
Returns `{ "actions": Action[] }` where Action is one of:
```json
{ "kind": "agenda",  "title": "Dentist", "date": "2026-12-30", "time": "16:00", "confidence": 0.9 }
{ "kind": "expense", "amount": 250, "description": "Lunch", "category": "Food", "type": "expense", "confidence": 0.9 }
{ "kind": "note",    "title": "Wifi", "content": "password is blue42", "confidence": 0.8 }
{ "kind": "water",   "glasses": 2, "confidence": 0.8 }
```
- `time` is optional `HH:mm` (24 h). `date` is `YYYY-MM-DD`; resolve relative words against `today`.
- `amount` is a positive number in major units (not cents). `type` is `"income"|"expense"`.
- `category` should be one of: Food, Travel, Shopping, Utilities, Health, Entertainment, Income, Groceries, Social, Clothing, Other (unknown values are re-mapped by rules).
- `confidence` optional, 0..1.
The web layer validates and drops malformed actions. The native side drops malformed calls, clamps lengths (title 200, description 300, note content 5000), normalises `date` to `YYYY-MM-DD` and `time` to `HH:mm` (a bad time is omitted, a bad agenda date drops the action), maps unknown categories to `Other`, caps at 10 actions and adds the engine's `confidence`. It returns `{ "actions": [] }` when nothing found; the web layer then runs its rules extractor.

## Licensing note
Model licences (Whistle, Needle 3, Mirage) are partly unverified. Keep them behind these commands; replacing an engine must not require web changes.
