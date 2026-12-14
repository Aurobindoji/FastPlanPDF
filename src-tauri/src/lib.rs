use base64::Engine;
use serde::Serialize;
use std::path::PathBuf;
use tauri::{Manager, Window};

#[derive(Serialize)]
struct LocalPdfPayload {
    ok: bool,
    name: String,
    path: String,
    #[serde(rename = "base64Data")]
    base64_data: String,
    size: usize,
    error: Option<String>,
}

#[tauri::command]
fn show_main_window(window: Window) {
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
fn get_launch_files() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .filter(|a| a.to_lowercase().ends_with(".pdf"))
        .collect()
}

#[tauri::command]
fn read_local_pdf(path: String) -> LocalPdfPayload {
    let p = PathBuf::from(&path);
    let name = p
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("document.pdf")
        .to_string();
    match std::fs::read(&p) {
        Ok(bytes) => {
            let size = bytes.len();
            let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
            LocalPdfPayload {
                ok: true,
                name,
                path,
                base64_data: b64,
                size,
                error: None,
            }
        }
        Err(e) => LocalPdfPayload {
            ok: false,
            name,
            path,
            base64_data: String::new(),
            size: 0,
            error: Some(format!("Failed to read PDF: {}", e)),
        },
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.maximize();
                let _ = win.show();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            show_main_window,
            get_launch_files,
            read_local_pdf
        ])
        .run(tauri::generate_context!())
        .expect("error while running FastPlanPDF");
}
