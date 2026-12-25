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
fn read_local_pdf_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let p = PathBuf::from(&path);
    let is_pdf = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    let is_file = std::fs::metadata(&p).map(|m| m.is_file()).unwrap_or(false);
    if !is_pdf || !is_file {
        return Err("Not a PDF file".into());
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("Failed to read PDF: {}", e))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn read_local_pdf(path: String) -> LocalPdfPayload {
    let p = PathBuf::from(&path);
    let name = p
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("document.pdf")
        .to_string();
    // Only ordinary .pdf files: the page may ask for a path, so never let it read anything else.
    let is_pdf = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("pdf"))
        .unwrap_or(false);
    let is_file = std::fs::metadata(&p).map(|m| m.is_file()).unwrap_or(false);
    if !is_pdf || !is_file {
        return LocalPdfPayload {
            ok: false,
            name,
            path,
            base64_data: String::new(),
            size: 0,
            error: Some("Not a PDF file".into()),
        };
    }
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

/// A link from a PDF the user chose to open: only http(s) and mailto, one plain token
/// (no spaces, quotes or control characters), so nothing but a URL reaches the handler.
fn is_safe_web_link(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let scheme_ok = lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:");
    scheme_ok
        && url.len() <= 2048
        && url.chars().all(|c| c.is_ascii_graphic() && c != '"' && c != '\\' && c != '^' && c != '`')
}

#[tauri::command]
fn open_web_link(url: String) -> Result<(), String> {
    if !is_safe_web_link(&url) {
        return Err("unsupported link".into());
    }
    // rundll32 hands the URL to the default browser / mail program; no shell parses it
    let mut cmd = std::process::Command::new("rundll32.exe");
    cmd.args(["url.dll,FileProtocolHandler", &url]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Accepts only https://github.com/Aurobindoji/FastPlanPDF/releases/download/v1.2.3/FastPlanPDF-Setup-1.2.3.exe
/// (no "..", no %-escapes, no query), so the page cannot point the updater at any other file.
fn is_release_setup_url(url: &str) -> bool {
    let rest = match url.strip_prefix(UPDATE_URL_PREFIX) {
        Some(r) => r,
        None => return false,
    };
    if rest.contains("..") || rest.contains('%') || rest.contains('?') || rest.contains('#') || rest.contains('\\') {
        return false;
    }
    let parts: Vec<&str> = rest.split('/').collect();
    if parts.len() != 2 {
        return false;
    }
    let is_ver = |v: &str| {
        let nums: Vec<&str> = v.split('.').collect();
        nums.len() == 3 && nums.iter().all(|n| !n.is_empty() && n.len() <= 4 && n.chars().all(|c| c.is_ascii_digit()))
    };
    let tag_ok = parts[0].strip_prefix('v').map(is_ver).unwrap_or(false);
    let file_ok = parts[1]
        .strip_prefix("FastPlanPDF-Setup-")
        .and_then(|f| f.strip_suffix(".exe"))
        .map(is_ver)
        .unwrap_or(false);
    tag_ok && file_ok
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{:02x}", b)).collect()
}

/// Downloads the new Setup EXE (Windows' own curl.exe), checks size + SHA-256 against the
/// GitHub release asset, starts the installer and closes this app so files can be replaced.
#[tauri::command]
async fn download_and_run_update(app: AppHandle, url: String, sha256: String, size: u64) -> Result<(), String> {
    if !is_release_setup_url(&url) {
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
            read_local_pdf_bytes,
            app_version,
            is_installed_build,
            open_releases_page,
            open_web_link,
            download_and_run_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running FastPlanPDF");
}

#[cfg(test)]
mod tests {
    use super::{is_release_setup_url, is_safe_web_link};

    #[test]
    fn update_url_must_be_a_real_setup_asset() {
        let ok = "https://github.com/Aurobindoji/FastPlanPDF/releases/download/v1.1.18/FastPlanPDF-Setup-1.1.18.exe";
        assert!(is_release_setup_url(ok));
        for bad in [
            "https://github.com/Aurobindoji/FastPlanPDF/releases/download/../../../evil/repo/releases/download/x/a-setup-.exe",
            "https://github.com/Aurobindoji/FastPlanPDF/releases/download/v1.1.18/%2e%2e/FastPlanPDF-Setup-1.1.18.exe",
            "https://github.com/Aurobindoji/FastPlanPDF/releases/download/v1.1.18/FastPlanPDF-Setup-1.1.18.exe?x=1",
            "https://github.com/Aurobindoji/FastPlanPDF/releases/download/v1.1.18/Other-Setup-1.1.18.exe",
            "https://github.com/Aurobindoji/FastPlanPDF/releases/download/latest/FastPlanPDF-Setup-1.1.18.exe",
            "https://github.com/Aurobindoji/FastPlanPDF/releases/download/v1.1.18/sub/FastPlanPDF-Setup-1.1.18.exe",
            "https://example.com/FastPlanPDF-Setup-1.1.18.exe",
        ] {
            assert!(!is_release_setup_url(bad), "{bad}");
        }
    }

    #[test]
    fn web_links_must_be_plain_http_or_mailto() {
        assert!(is_safe_web_link("https://example.com/a?b=1&c=2"));
        assert!(is_safe_web_link("mailto:someone@example.com"));
        assert!(!is_safe_web_link("file:///C:/Windows/system32/calc.exe"));
        assert!(!is_safe_web_link("javascript:alert(1)"));
        assert!(!is_safe_web_link("https://example.com/a b"));
        assert!(!is_safe_web_link("https://example.com/\"x"));
        assert!(!is_safe_web_link("https://example.com/\n"));
    }
}
