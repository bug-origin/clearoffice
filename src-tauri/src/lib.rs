mod ai;
mod ooxml;
mod storage;
mod system;

use ai::local_agent::{DiscoveredLocalAgent, LocalAgentModelOption};
use ai::{AiConfig, AiDiagnosticResult, AiStreamRegistry, ChatMessage, LocalServerProbeSnapshot};
use ooxml::convert::ConvertResult;
use ooxml::{LiteDeck, LiteDoc, LiteWorkbook};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use storage::AppSettings;
use system::SystemSetupStatus;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
#[cfg(target_os = "macos")]
use tauri::TitleBarStyle;

struct WindowRegistry {
    open_paths: Mutex<HashMap<String, String>>,
    counter: AtomicU64,
}
impl WindowRegistry {
    fn new() -> Self { Self { open_paths: Mutex::new(HashMap::new()), counter: AtomicU64::new(1) } }
    fn register_path(&self, path: String, label: String) { if let Ok(mut m) = self.open_paths.lock() { m.insert(path, label); } }
    fn remove_by_label(&self, label: &str) { if let Ok(mut m) = self.open_paths.lock() { m.retain(|_, v| v != label); } }
    fn find_by_path(&self, path: &str) -> Option<String> { self.open_paths.lock().ok().and_then(|m| m.get(path).cloned()) }
}

fn focus_window(win: &WebviewWindow) {
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
}

fn infer_kind_from_path(path: &str) -> &'static str {
    match std::path::Path::new(path).extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "xlsx" | "xls" | "csv" | "tsv" => "sheet",
        "pptx" | "ppt" => "slides",
        _ => "word",
    }
}

fn spawn_document_window_inner(app: &AppHandle, kind: &str, file_path: Option<String>) -> Result<String, String> {
    let registry = app.state::<WindowRegistry>();
    if let Some(ref p) = file_path {
        if let Some(existing) = registry.find_by_path(p) {
            if let Some(win) = app.get_webview_window(&existing) { focus_window(&win); return Ok(existing); }
            registry.remove_by_label(&existing);
        }
    }
    let id = registry.counter.fetch_add(1, Ordering::Relaxed);
    let mode = match kind { "sheet" => "sheet", "slides" => "slides", _ => "word" };
    let label = format!("{mode}-{id}");
    let mut query = format!("index.html?mode={mode}&winId={id}");
    if let Some(ref p) = file_path { query.push_str("&path="); query.push_str(&urlencoding::encode(p)); }

    let title = if let Some(ref p) = file_path {
        format!("{} — ClearOffice", std::path::Path::new(p).file_name().and_then(|s| s.to_str()).unwrap_or(p))
    } else {
        let noun = match mode { "sheet" => "Spreadsheet", "slides" => "Presentation", _ => "Document" };
        format!("Untitled {noun} {id} — ClearOffice")
    };
    let (w, h) = match mode { "sheet" => (1280.0, 820.0), "slides" => (1280.0, 800.0), _ => (1140.0, 800.0) };
    let offset = ((id % 8) as f64) * 26.0;
    let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(PathBuf::from(query)))
        .title(&title).inner_size(w, h).min_inner_size(760.0, 520.0).position(96.0 + offset, 64.0 + offset)
        .resizable(true).decorations(true).build().map_err(|e| format!("Failed to create window: {e}"))?;
    let _ = win.set_focus();

    if let Some(p) = file_path {
        registry.register_path(p.clone(), label.clone());
        let updated = storage::record_recent_file(app, &p, mode);
        let _ = app.emit("settings-updated", &updated);
    }
    let (app_handle, label_close) = (app.clone(), label.clone());
    win.on_window_event(move |ev| {
        if let WindowEvent::Destroyed = ev { app_handle.state::<WindowRegistry>().remove_by_label(&label_close); }
    });
    Ok(label)
}

fn spawn_launcher_window_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("launcher") { focus_window(&win); return Ok(()); }
    WebviewWindowBuilder::new(app, "launcher", WebviewUrl::App(PathBuf::from("index.html?mode=launcher")))
        .title("ClearOffice").inner_size(960.0, 640.0).min_inner_size(760.0, 520.0).center().resizable(true).decorations(true)
        .build().map_err(|e| format!("Failed to open launcher window: {e}"))?;
    Ok(())
}

fn spawn_utility_window(app: &AppHandle, label: &str, url: &str, title: &str, w: f64, h: f64, minimizable: bool) -> Result<(), String> {
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(PathBuf::from(url)))
        .title(title).inner_size(w, h).center().resizable(false).maximizable(false).minimizable(minimizable).decorations(true);
    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(TitleBarStyle::Overlay).hidden_title(true);
    let win = builder.build().map_err(|e| format!("Failed to open window: {e}"))?;
    let _ = win.set_focus();
    Ok(())
}

fn spawn_settings_window_inner(app: &AppHandle, section: Option<String>) -> Result<(), String> {
    let sec = section.unwrap_or_else(|| "general".into());
    if let Some(win) = app.get_webview_window("settings") { let _ = win.emit("settings-navigate", &sec); focus_window(&win); return Ok(()); }
    spawn_utility_window(app, "settings", &format!("index.html?mode=settings&section={}", urlencoding::encode(&sec)), "ClearOffice Settings", 772.0, 576.0, true)
}

fn spawn_onboarding_window_inner(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("onboarding") { focus_window(&win); return Ok(()); }
    spawn_utility_window(app, "onboarding", "index.html?mode=onboarding", "Welcome to ClearOffice", 500.0, 492.0, false)
}

#[tauri::command]
async fn open_document_window(app: AppHandle, kind: String, path: Option<String>) -> Result<String, String> {
    let resolved = path.as_deref().map(infer_kind_from_path).unwrap_or(kind.as_str()).to_string();
    spawn_document_window_inner(&app, &resolved, path)
}
#[tauri::command] async fn open_launcher_window(app: AppHandle) -> Result<(), String> { spawn_launcher_window_inner(&app) }
#[tauri::command] async fn open_settings_window(app: AppHandle, section: Option<String>) -> Result<(), String> { spawn_settings_window_inner(&app, section) }
#[tauri::command] async fn open_onboarding_window(app: AppHandle) -> Result<(), String> { spawn_onboarding_window_inner(&app) }
#[tauri::command]
async fn finish_onboarding_window(app: AppHandle, open_ai_settings: bool) -> Result<(), String> {
    if !app.webview_windows().keys().any(|l| l != "onboarding" && l != "settings") { let _ = spawn_launcher_window_inner(&app); }
    if let Some(win) = app.get_webview_window("onboarding") { let _ = win.close(); }
    if open_ai_settings { spawn_settings_window_inner(&app, Some("ai".into()))?; }
    Ok(())
}
#[tauri::command]
fn register_window_file_path(window: WebviewWindow, registry: State<'_, WindowRegistry>, path: String) {
    registry.remove_by_label(window.label());
    registry.register_path(path, window.label().into());
}

async fn blocking<T: Send + 'static>(err_ctx: &str, f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| format!("{err_ctx}: {e}"))?
}

#[tauri::command] async fn read_document(path: String) -> Result<LiteDoc, String> { blocking("Background document read failed", move || ooxml::read_document_file(&PathBuf::from(path))).await }
#[tauri::command]
async fn write_document(app: AppHandle, path: String, doc: LiteDoc) -> Result<(), String> {
    let pb = PathBuf::from(&path);
    blocking("Background document write failed", move || ooxml::write_document_file(&pb, &doc)).await?;
    let _ = app.emit("settings-updated", &storage::record_recent_file(&app, &path, "word"));
    Ok(())
}
#[tauri::command] async fn read_workbook(path: String) -> Result<LiteWorkbook, String> { blocking("Background workbook read failed", move || ooxml::read_workbook_file(&PathBuf::from(path))).await }
#[tauri::command]
async fn write_workbook(app: AppHandle, path: String, workbook: LiteWorkbook) -> Result<(), String> {
    let pb = PathBuf::from(&path);
    blocking("Background workbook write failed", move || ooxml::write_workbook_file(&pb, &workbook)).await?;
    let _ = app.emit("settings-updated", &storage::record_recent_file(&app, &path, "sheet"));
    Ok(())
}
#[tauri::command] async fn read_deck(path: String) -> Result<LiteDeck, String> { blocking("Background presentation read failed", move || ooxml::read_deck_file(&PathBuf::from(path))).await }
#[tauri::command]
async fn write_deck(app: AppHandle, path: String, deck: LiteDeck) -> Result<(), String> {
    let pb = PathBuf::from(&path);
    blocking("Background presentation write failed", move || ooxml::write_deck_file(&pb, &deck)).await?;
    let _ = app.emit("settings-updated", &storage::record_recent_file(&app, &path, "slides"));
    Ok(())
}

#[tauri::command] fn get_settings(app: AppHandle) -> AppSettings { storage::load_settings(&app) }
#[tauri::command] fn update_settings(app: AppHandle, settings: AppSettings) -> Result<(), String> { storage::save_settings(&app, &settings)?; let _ = app.emit("settings-updated", &settings); Ok(()) }
#[tauri::command] async fn get_system_setup_status() -> Result<SystemSetupStatus, String> { blocking("Failed to read system status", || Ok(system::get_system_setup_status())).await }
#[tauri::command] async fn install_to_applications() -> Result<SystemSetupStatus, String> { blocking("Installation task failed", system::install_to_applications).await }
#[tauri::command] async fn set_default_file_handlers(extensions: Vec<String>) -> Result<SystemSetupStatus, String> { blocking("Failed to update default handlers", move || system::set_default_file_handlers(extensions)).await }
#[tauri::command] fn reveal_in_applications() -> Result<(), String> { system::reveal_in_applications() }
#[tauri::command] fn reveal_path(path: String) -> Result<(), String> { system::reveal_path(&path) }
#[tauri::command] fn open_path_externally(path: String) -> Result<(), String> { system::open_path_externally(&path) }

#[tauri::command]
async fn convert_file(
    app: AppHandle,
    input_path: String,
    target_ext: String,
    output_dir: Option<String>,
    overwrite: Option<bool>,
) -> Result<ConvertResult, String> {
    ooxml::convert::convert_file(
        &app,
        PathBuf::from(input_path),
        target_ext,
        output_dir.filter(|s| !s.trim().is_empty()).map(PathBuf::from),
        overwrite.unwrap_or(false),
    )
    .await
}

#[tauri::command]
async fn export_document(app: AppHandle, doc: LiteDoc, output_path: String) -> Result<ConvertResult, String> {
    ooxml::convert::export_document(&app, doc, PathBuf::from(output_path)).await
}

#[tauri::command]
async fn export_workbook(app: AppHandle, workbook: LiteWorkbook, output_path: String) -> Result<ConvertResult, String> {
    ooxml::convert::export_workbook(&app, workbook, PathBuf::from(output_path)).await
}

#[tauri::command]
async fn export_deck(app: AppHandle, deck: LiteDeck, output_path: String) -> Result<ConvertResult, String> {
    ooxml::convert::export_deck(&app, deck, PathBuf::from(output_path)).await
}

#[tauri::command] fn ai_stream_chat(window: WebviewWindow, registry: State<'_, AiStreamRegistry>, request_id: String, config: AiConfig, messages: Vec<ChatMessage>) { ai::start_stream(&registry, window, request_id, config, messages); }
#[tauri::command] fn ai_cancel_stream(registry: State<'_, AiStreamRegistry>, request_id: String) { registry.cancel(&request_id); }
#[tauri::command] fn ai_cleanup_stream(registry: State<'_, AiStreamRegistry>, request_id: String) { ai::cleanup_stream(&registry, &request_id); }
#[tauri::command] async fn ai_probe_local_servers(registry: State<'_, AiStreamRegistry>, custom_local_url: Option<String>) -> Result<LocalServerProbeSnapshot, String> { Ok(ai::probe_local_servers(&registry, custom_local_url.as_deref()).await) }
#[tauri::command] async fn ai_probe_local_agents() -> Result<Vec<DiscoveredLocalAgent>, String> { Ok(ai::probe_local_agents().await) }
#[tauri::command] async fn ai_fetch_antigravity_models(custom_binary_path: Option<String>) -> Result<Vec<LocalAgentModelOption>, String> { ai::fetch_agy_models(custom_binary_path.as_deref()).await }
#[tauri::command] async fn ai_fetch_remote_models(registry: State<'_, AiStreamRegistry>, base_url: String, api_key: String) -> Result<Vec<String>, String> { ai::fetch_remote_models(&registry, &base_url, &api_key).await }
#[tauri::command] async fn ai_run_diagnostic(window: WebviewWindow, registry: State<'_, AiStreamRegistry>, config: AiConfig) -> Result<AiDiagnosticResult, String> { ai::run_diagnostic(&registry, window, &config).await }

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init());
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    let app = builder
        .manage(WindowRegistry::new())
        .manage(AiStreamRegistry::new())
        .invoke_handler(tauri::generate_handler![
            open_document_window, open_launcher_window, open_settings_window, open_onboarding_window,
            finish_onboarding_window, register_window_file_path, read_document, write_document,
            read_workbook, write_workbook, read_deck, write_deck, get_settings, update_settings,
            ai_stream_chat, ai_cancel_stream, ai_cleanup_stream, ai_probe_local_servers,
            ai_probe_local_agents, ai_fetch_antigravity_models, ai_fetch_remote_models, ai_run_diagnostic,
            get_system_setup_status, install_to_applications, set_default_file_handlers, reveal_in_applications,
            reveal_path, open_path_externally, convert_file, export_document, export_workbook, export_deck,
        ])
        .setup(|app| {
            let mut opened_cli = false;
            for arg in std::env::args().skip(1) {
                if std::path::Path::new(&arg).is_file() && spawn_document_window_inner(app.handle(), infer_kind_from_path(&arg), Some(arg)).is_ok() {
                    opened_cli = true;
                }
            }
            if !opened_cli {
                let _ = if !storage::load_settings(app.handle()).onboarding_completed {
                    spawn_onboarding_window_inner(app.handle())
                } else {
                    spawn_launcher_window_inner(app.handle())
                };
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building ClearOffice");

    let launch_time = Instant::now();
    app.run(move |app_handle, event| {
        #[cfg(target_os = "macos")]
        match event {
            tauri::RunEvent::Opened { urls } => {
                let mut opened_any = false;
                for url in urls {
                    if let Ok(path) = url.to_file_path() {
                        if let Some(p) = path.to_str() {
                            if spawn_document_window_inner(app_handle, infer_kind_from_path(p), Some(p.into())).is_ok() {
                                opened_any = true;
                            }
                        }
                    }
                }
                if opened_any && launch_time.elapsed() < Duration::from_secs(2) {
                    for label in ["launcher", "onboarding"] {
                        if let Some(w) = app_handle.get_webview_window(label) { let _ = w.close(); }
                    }
                }
            }
            tauri::RunEvent::Reopen { has_visible_windows, .. } if !has_visible_windows => { let _ = spawn_launcher_window_inner(app_handle); }
            _ => {}
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app_handle, event);
    });
}
