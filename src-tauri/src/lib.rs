mod extract;
mod ocr;
mod ondevice;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .invoke_handler(tauri::generate_handler![
            ondevice::ondevice_status,
            ondevice::ondevice_model_download,
            ondevice::ondevice_model_delete,
            ondevice::ondevice_stt_transcribe,
            ondevice::ondevice_ocr,
            ondevice::ondevice_extract,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DayFlow");
}
