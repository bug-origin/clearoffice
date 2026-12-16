use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHandlerStatus {
    pub ext: String,
    pub uti: String,
    pub label: String,
    pub is_default: bool,
    pub current_app_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSetupStatus {
    pub platform: String,
    pub is_in_applications: bool,
    pub applications_installed: bool,
    pub current_app_path: String,
    pub version: String,
    pub handlers: Vec<FileHandlerStatus>,
}

const TRACKED_TYPES: &[(&str, &str, &str)] = &[
    ("docx", "org.openxmlformats.wordprocessingml.document", "Word Document"),
    ("xlsx", "org.openxmlformats.spreadsheetml.sheet", "Excel Spreadsheet"),
    ("pptx", "org.openxmlformats.presentationml.presentation", "PowerPoint Presentation"),
    ("csv", "public.comma-separated-values-text", "CSV Spreadsheet"),
    ("md", "net.daringfireball.markdown", "Markdown Document"),
];
#[cfg(target_os = "macos")]
const LSREGISTER: &str = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
#[cfg(target_os = "macos")]
const APPS_BUNDLE: &str = "/Applications/ClearOffice.app";

fn current_bundle_path() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let bundle = exe.parent()?.parent()?.parent()?;
    Some(if bundle.extension().and_then(|s| s.to_str()) == Some("app") { bundle.to_path_buf() } else { exe })
}

pub fn get_system_setup_status() -> SystemSetupStatus {
    let version = env!("CARGO_PKG_VERSION").into();
    let current_app_path = current_bundle_path().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    #[cfg(target_os = "macos")]
    {
        SystemSetupStatus {
            platform: "macos".into(),
            is_in_applications: current_app_path.starts_with(APPS_BUNDLE),
            applications_installed: Path::new(APPS_BUNDLE).exists(),
            current_app_path, version, handlers: query_macos_handlers(),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        SystemSetupStatus {
            platform: std::env::consts::OS.into(), is_in_applications: true, applications_installed: true,
            current_app_path, version,
            handlers: TRACKED_TYPES.iter().map(|&(e, u, l)| FileHandlerStatus { ext: e.into(), uti: u.into(), label: l.into(), is_default: false, current_app_name: String::new() }).collect(),
        }
    }
}

#[cfg(target_os = "macos")]
fn query_macos_handlers() -> Vec<FileHandlerStatus> {
    const SCRIPT: &str = r#"
import AppKit
import UniformTypeIdentifiers
for ext in ["docx", "xlsx", "pptx", "csv", "md"] {
    if let ut = UTType(filenameExtension: ext), let url = NSWorkspace.shared.urlForApplication(toOpen: ut) {
        print("\(ext)\t\(Bundle(url: url)?.bundleIdentifier ?? "")\t\(url.deletingPathExtension().lastPathComponent)")
    } else { print("\(ext)\t\t") }
}"#;
    let mut map = std::collections::HashMap::<String, (bool, String)>::new();
    if let Some(o) = Command::new("/usr/bin/swift").args(["-e", SCRIPT]).output().ok().filter(|o| o.status.success()) {
        for line in String::from_utf8_lossy(&o.stdout).lines() {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() >= 3 {
                let (ext, bid, name) = (parts[0].trim(), parts[1].trim(), parts[2].trim());
                map.insert(ext.into(), (bid == "org.clearoffice.desktop" || name.eq_ignore_ascii_case("ClearOffice"), name.into()));
            }
        }
    }
    TRACKED_TYPES.iter().map(|&(ext, uti, label)| {
        let (is_default, current_app_name) = map.get(ext).cloned().unwrap_or((false, String::new()));
        FileHandlerStatus { ext: ext.into(), uti: uti.into(), label: label.into(), is_default, current_app_name }
    }).collect()
}

pub fn install_to_applications() -> Result<SystemSetupStatus, String> {
    #[cfg(target_os = "macos")]
    {
        let target = Path::new(APPS_BUNDLE);
        let current = current_bundle_path().ok_or("Unable to locate current app bundle path")?;
        if current.extension().and_then(|s| s.to_str()) == Some("app") && current != target {
            if target.exists() { let _ = std::fs::remove_dir_all(target); }
            let ok = Command::new("/usr/bin/ditto").arg(&current).arg(target).status().map_err(|e| format!("Failed to copy to /Applications: {e}"))?.success();
            if !ok { return Err("Failed to copy to /Applications; please check folder permissions".into()); }
            let _ = Command::new(LSREGISTER).args(["-u"]).arg(&current).status();
        } else if !target.exists() {
            return Err("In development mode, build the release ClearOffice.app first or run from the packaged .app bundle".into());
        }
        let _ = Command::new(LSREGISTER).args(["-f"]).arg(target).status();
    }
    Ok(get_system_setup_status())
}

pub fn set_default_file_handlers(extensions: Vec<String>) -> Result<SystemSetupStatus, String> {
    #[cfg(target_os = "macos")]
    {
        let app_path = if Path::new(APPS_BUNDLE).exists() { PathBuf::from(APPS_BUNDLE) } else {
            let cur = current_bundle_path().ok_or("ClearOffice.app not found")?;
            if cur.extension().and_then(|s| s.to_str()) != Some("app") { return Err("Please install ClearOffice.app to /Applications first".into()); }
            cur
        };
        let _ = Command::new(LSREGISTER).args(["-f"]).arg(&app_path).status();
        let utis: Vec<&str> = extensions.iter().filter_map(|e| {
            let clean = e.trim().trim_start_matches('.').to_ascii_lowercase();
            TRACKED_TYPES.iter().find(|(ext, _, _)| *ext == clean).map(|(_, uti, _)| *uti)
        }).collect();
        if utis.is_empty() { return Err("Please select at least one file format".into()); }
        let uti_lit = utis.iter().map(|u| format!("\"{u}\"")).collect::<Vec<_>>().join(", ");
        let script = format!(r#"
import AppKit
import CoreServices
import UniformTypeIdentifiers
let appURL = URL(fileURLWithPath: "{}")
let bundleID = "org.clearoffice.desktop" as CFString
let sem = DispatchSemaphore(value: 0)
for uti in [{uti_lit}] {{
    _ = LSSetDefaultRoleHandlerForContentType(uti as CFString, .all, bundleID)
    if let ut = UTType(uti) {{
        NSWorkspace.shared.setDefaultApplication(at: appURL, toOpen: ut) {{ _ in sem.signal() }}
        _ = sem.wait(timeout: .now() + 3.0)
    }}
}}"#, app_path.to_string_lossy().replace('"', "\\\""));
        let out = Command::new("/usr/bin/swift").args(["-e", &script]).output().map_err(|e| format!("Failed to invoke system file association API: {e}"))?;
        if !out.status.success() { return Err(format!("Failed to set default handler: {}", String::from_utf8_lossy(&out.stderr).trim())); }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = extensions;
    Ok(get_system_setup_status())
}

pub fn reveal_in_applications() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let arg = if Path::new(APPS_BUNDLE).exists() { APPS_BUNDLE } else { "/Applications" };
        Command::new("/usr/bin/open").args(["-R", arg]).status().map_err(|e| format!("Failed to open Finder: {e}"))?;
    }
    Ok(())
}

pub fn reveal_path(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err(format!("Path does not exist: {path}"));
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("/usr/bin/open")
            .args(["-R", path])
            .status()
            .map_err(|e| format!("Failed to reveal in Finder: {e}"))?;
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{path}"))
            .status()
            .map_err(|e| format!("Failed to reveal in Explorer: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let target = p.parent().unwrap_or(p);
        Command::new("xdg-open")
            .arg(target)
            .status()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
    }
    Ok(())
}

pub fn open_path_externally(path: &str) -> Result<(), String> {
    let p = Path::new(path);
    if !p.exists() {
        return Err(format!("Path does not exist: {path}"));
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("/usr/bin/open")
            .arg(path)
            .status()
            .map_err(|e| format!("Failed to open file: {e}"))?;
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", path])
            .status()
            .map_err(|e| format!("Failed to open file: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(path)
            .status()
            .map_err(|e| format!("Failed to open file: {e}"))?;
    }
    Ok(())
}
