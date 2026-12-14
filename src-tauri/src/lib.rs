use base64::Engine;
use serde::Serialize;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, Window};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

// In-app update: only Setup files from this repo's GitHub releases are accepted
const UPDATE_URL_PREFIX: &str = "https://github.com/Aurobindoji/FastPlanPDF/releases/download/";
const RELEASES_PAGE: &str = "https://github.com/Aurobindoji/FastPlanPDF/releases/latest";
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

#[tauri::command]
fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// True when running from the per-user NSIS install folder (%LOCALAPPDATA%\FastPlanPDF);
/// the portable EXE is updated by opening the releases page instead.
#[tauri::command]
fn is_installed_build() -> bool {
    let exe = match std::env::current_exe() {
        Ok(p) => p,
        Err(_) => return false,
    };
    let local = match std::env::var("LOCALAPPDATA") {
        Ok(v) => PathBuf::from(v).join("FastPlanPDF"),
        Err(_) => return false,
    };
    exe.to_string_lossy()
        .to_lowercase()
        .starts_with(&local.to_string_lossy().to_lowercase())
}

#[tauri::command]
fn open_releases_page() -> Result<(), String> {
    let mut cmd = std::process::Command::new("cmd");
    cmd.args(["/C", "start", "", RELEASES_PAGE]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{:02x}", b)).collect()
}

/// Downloads the new Setup EXE (Windows' own curl.exe), checks size + SHA-256 against the
/// GitHub release asset, starts the installer and closes this app so files can be replaced.
#[tauri::command]
async fn download_and_run_update(app: AppHandle, url: String, sha256: String, size: u64) -> Result<(), String> {
    let lower = url.to_lowercase();
    if !url.starts_with(UPDATE_URL_PREFIX) || !lower.ends_with(".exe") || !lower.contains("-setup-") {
        return Err("Not a FastPlanPDF Setup file".into());
    }
    let want_sha = sha256.trim().to_lowercase();
    if want_sha.len() != 64 || !want_sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Missing checksum".into());
    }
    let dir = std::env::temp_dir().join("FastPlanPDF-update");
    let file = dir.join("FastPlanPDF-Setup.exe");

    let file2 = file.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_file(&file2);
        let curl = std::env::var("SystemRoot")
            .map(|r| PathBuf::from(r).join("System32").join("curl.exe"))
            .unwrap_or_else(|_| PathBuf::from("curl.exe"));
        let mut cmd = std::process::Command::new(curl);
        cmd.args([
            "-L", "--fail", "--silent", "--show-error",
            "--proto", "=https", "--proto-redir", "=https",
            "--max-filesize", "209715200",
            "-o",
        ]);
        cmd.arg(&file2).arg(&url);
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let out = cmd.output().map_err(|e| format!("Download failed: {}", e))?;
        if !out.status.success() {
            let _ = std::fs::remove_file(&file2);
            return Err(format!("Download failed: {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
        let bytes = std::fs::read(&file2).map_err(|e| e.to_string())?;
        if size > 0 && bytes.len() as u64 != size {
            let _ = std::fs::remove_file(&file2);
            return Err("Size mismatch".into());
        }
        if sha256_hex(&bytes) != want_sha {
            let _ = std::fs::remove_file(&file2);
            return Err("Checksum mismatch".into());
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?;
    result?;

    // Same switches Tauri's own updater uses: /P = passive (progress bar only, no wizard pages),
    // /UPDATE = replace the installed version quietly (keeps app data + shortcuts, refuses downgrades),
    // /R = start the app again when the installer is done.
    std::process::Command::new(&file)
        .args(["/P", "/UPDATE", "/R"])
        .spawn()
        .map_err(|e| format!("Cannot start installer: {}", e))?;
    // Give the installer a moment, then close so it can replace the program files
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(800));
        app.exit(0);
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Only one FastPlanPDF window: a second launch (double-clicked PDF, Open With, installer
        // restart) hands its PDF paths to the running window, which opens them as new tabs.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let files: Vec<String> = args
                .iter()
                .skip(1)
                .filter(|a| a.to_lowercase().ends_with(".pdf"))
                .cloned()
                .collect();
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
                if !files.is_empty() {
                    let _ = win.emit("open-files", files);
                }
            }
        }))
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
            read_local_pdf,
            app_version,
            is_installed_build,
            open_releases_page,
            download_and_run_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running FastPlanPDF");
}
