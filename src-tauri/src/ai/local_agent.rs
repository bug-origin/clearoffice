use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredLocalAgent {
    pub kind: String,
    pub executable_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalAgentModelOption {
    pub model_id: String,
    pub display_name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentOutputMode {
    ClaudeStreamJson, CodexJsonl, AntigravityStreamJson, OpenCodeJsonl, GeminiStreamJson, PlainText,
}

#[derive(Debug, Clone)]
pub struct AgentCommandSpec {
    pub executable: String,
    pub args: Vec<String>,
    pub stdin_text: Option<String>,
    pub extra_env: HashMap<String, String>,
    pub output_mode: AgentOutputMode,
}

static CACHED_PATH: OnceLock<String> = OnceLock::new();

pub fn built_in_agent_binaries(kind: &str) -> &'static [&'static str] {
    match kind {
        "claudeCode" => &["claude"],
        "codex" => &["codex"],
        "antigravity" => &["agy", "antigravity"],
        "openCode" => &["opencode"],
        "geminiCLI" => &["gemini"],
        _ => &[],
    }
}

pub fn agent_display_name(kind: &str) -> &'static str {
    match kind {
        "claudeCode" => "Claude Code",
        "codex" => "Codex",
        "antigravity" => "Antigravity",
        "openCode" => "OpenCode",
        "geminiCLI" => "Gemini CLI",
        "custom" => "Custom CLI",
        _ => "Local Agent",
    }
}

fn standard_dev_bin_dirs() -> Vec<String> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    dirs.extend(["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", "/usr/bin", "/bin"].map(str::to_string));

    if let Some(home) = std::env::var("HOME").ok().filter(|h| !h.is_empty()) {
        for sub in [
            ".local/bin", ".bun/bin", ".cargo/bin", ".npm-global/bin", ".volta/bin",
            ".asdf/shims", ".mise/shims", ".opencode/bin", ".antigravity/bin", "Library/pnpm", ".pnpm",
        ] {
            dirs.push(format!("{home}/{sub}"));
        }
        if let Ok(entries) = std::fs::read_dir(format!("{home}/.nvm/versions/node")) {
            let mut versions: Vec<PathBuf> = entries.flatten().map(|e| e.path().join("bin")).filter(|p| p.is_dir()).collect();
            versions.sort();
            for v in versions.into_iter().rev().take(2) {
                if let Some(s) = v.to_str() { dirs.push(s.to_string()); }
            }
        }
    }
    dirs
}

pub async fn resolved_search_path() -> String {
    if let Some(cached) = CACHED_PATH.get() { return cached.clone(); }
    let mut shell_path = None;
    #[cfg(unix)]
    {
        let shell = if Path::new("/bin/zsh").exists() { "/bin/zsh" } else { "/bin/sh" };
        let fut = Command::new(shell).args(["-lc", r#"printf %s "$PATH""#]).kill_on_drop(true).output();
        if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(2), fut).await {
            if out.status.success() {
                let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !s.is_empty() { shell_path = Some(s); }
            }
        }
    }
    let (mut seen, mut parts) = (HashSet::new(), Vec::new());
    let mut push = |d: &str| {
        let t = d.trim();
        if !t.is_empty() && seen.insert(t.to_string()) { parts.push(t.to_string()); }
    };
    for d in standard_dev_bin_dirs() { push(&d); }
    if let Some(sp) = shell_path { for d in sp.split(':') { push(d); } }
    if let Ok(ep) = std::env::var("PATH") { for d in ep.split(':') { push(d); } }
    let merged = parts.join(":");
    let _ = CACHED_PATH.set(merged.clone());
    merged
}

fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() { return false; }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path).map(|m| m.permissions().mode() & 0o111 != 0).unwrap_or(false)
    }
    #[cfg(not(unix))]
    { true }
}

pub fn resolve_executable(raw: &str, search_path: &str) -> Option<String> {
    let trimmed = raw.trim();
    let expanded = match trimmed.strip_prefix("~/") {
        Some(rest) => std::env::var("HOME").map(|h| format!("{h}/{rest}")).unwrap_or_else(|_| trimmed.to_string()),
        None => trimmed.to_string(),
    };
    if expanded.is_empty() { return None; }
    if expanded.contains('/') || expanded.contains('\\') {
        return is_executable_file(Path::new(&expanded)).then_some(expanded);
    }
    search_path.split(':').filter(|d| !d.is_empty()).find_map(|dir| {
        let p = Path::new(dir).join(&expanded);
        is_executable_file(&p).then(|| p.to_str().map(str::to_string)).flatten()
    })
}

pub fn strip_ansi_escapes(raw: &str) -> String {
    if !raw.as_bytes().contains(&0x1B) { return raw.to_string(); }
    let (b, n) = (raw.as_bytes(), raw.len());
    let (mut out, mut i) = (Vec::with_capacity(n), 0);
    while i < n {
        if b[i] == 0x1B && i + 1 < n {
            if b[i + 1] == b'[' {
                let mut j = i + 2;
                while j < n && (0x30..=0x3F).contains(&b[j]) { j += 1; }
                while j < n && (0x20..=0x2F).contains(&b[j]) { j += 1; }
                if j < n && (0x40..=0x7E).contains(&b[j]) { i = j + 1; continue; }
            } else if b[i + 1] == b']' {
                let mut j = i + 2;
                while j < n && b[j] != 0x07 && b[j] != 0x1B { j += 1; }
                if j < n && b[j] == 0x07 { i = j + 1; continue; }
                if j + 1 < n && b[j] == 0x1B && b[j + 1] == b'\\' { i = j + 2; continue; }
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn strip_thinking_tags(raw: &str) -> String {
    let mut text = strip_ansi_escapes(raw);
    while let Some(open) = text.find("<think>") {
        if let Some(rel) = text[open + 7..].find("</think>") { text.replace_range(open..open + 7 + rel + 8, ""); }
        else { text.truncate(open); break; }
    }
    text
}

fn parse_version_output(raw: &str) -> Option<String> {
    for token in strip_ansi_escapes(raw).split(|c: char| c.is_whitespace() || matches!(c, '(' | ')' | ',')) {
        let t = token.trim().trim_start_matches('v');
        let mut parts = t.split('.');
        let (Some(p0), Some(p1)) = (parts.next(), parts.next()) else { continue };
        let p1_num = p1.split('-').next().unwrap_or("");
        if !p0.is_empty() && p0.bytes().all(|b| b.is_ascii_digit()) && !p1_num.is_empty() && p1_num.bytes().all(|b| b.is_ascii_digit()) {
            return Some(format!("v{t}"));
        }
    }
    None
}

async fn capture_short_output(exec: &str, args: &[&str], search_path: &str, timeout_secs: u64) -> Option<String> {
    let fut = Command::new(exec).args(args).env("PATH", search_path).env("NO_COLOR", "1").kill_on_drop(true).output();
    let out = tokio::time::timeout(Duration::from_secs(timeout_secs), fut).await.ok()?.ok()?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if !stdout.trim().is_empty() { return Some(stdout); }
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    (!stderr.trim().is_empty()).then_some(stderr)
}

pub async fn probe_installed_agents() -> Vec<DiscoveredLocalAgent> {
    let search_path = resolved_search_path().await;
    let handles: Vec<_> = ["claudeCode", "codex", "antigravity", "openCode", "geminiCLI"].iter().enumerate().map(|(idx, &kind)| {
        let sp = search_path.clone();
        tokio::spawn(async move {
            let exec = built_in_agent_binaries(kind).iter().find_map(|b| resolve_executable(b, &sp))?;
            let version = capture_short_output(&exec, &["--version"], &sp, 3).await.and_then(|s| parse_version_output(&s));
            Some((idx, DiscoveredLocalAgent { kind: kind.into(), executable_path: exec, version }))
        })
    }).collect();
    let mut found = Vec::new();
    for h in handles { if let Ok(Some(item)) = h.await { found.push(item); } }
    found.sort_by_key(|(idx, _)| *idx);
    found.into_iter().map(|(_, a)| a).collect()
}

pub async fn fetch_antigravity_models(custom_binary_path: Option<&str>) -> Result<Vec<LocalAgentModelOption>, String> {
    let sp = resolved_search_path().await;
    let exec = custom_binary_path.filter(|s| !s.trim().is_empty()).and_then(|s| resolve_executable(s, &sp))
        .or_else(|| resolve_executable("agy", &sp)).or_else(|| resolve_executable("antigravity", &sp))
        .ok_or_else(|| "agy executable not found".to_string())?;
    let raw = capture_short_output(&exec, &["models"], &sp, 8).await.ok_or_else(|| "Timed out fetching agy models; ensure you are signed in to agy".to_string())?;
    let (mut out, mut seen) = (Vec::new(), HashSet::new());
    for line in strip_ansi_escapes(&raw).replace('\r', "\n").lines().map(str::trim).filter(|l| !l.is_empty()) {
        let lower = line.to_ascii_lowercase();
        if lower.contains("fetching available models") || lower.starts_with("error:") || lower.starts_with("usage") { continue; }
        let (id, label) = line.split_once('\t').map(|(a, b)| (a.trim(), b.trim()))
            .or_else(|| line.find("  ").map(|p| (line[..p].trim(), line[p..].trim())))
            .unwrap_or((line, line));
        if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'/' | b'-')) { continue; }
        if seen.insert(id.to_string()) {
            out.push(LocalAgentModelOption { model_id: id.into(), display_name: if label.is_empty() { id } else { label }.into() });
        }
    }
    if out.is_empty() { Err("Failed to fetch agy model list; leave empty to use the default model".into()) } else { Ok(out) }
}

fn tokenize_command_template(command: &str) -> Vec<String> {
    let (mut tokens, mut cur, mut quote, mut esc) = (Vec::new(), String::new(), None::<char>, false);
    for ch in command.trim().chars() {
        if esc { cur.push(ch); esc = false; continue; }
        if ch == '\\' && quote != Some('\'') { esc = true; continue; }
        if let Some(q) = quote { if ch == q { quote = None; } else { cur.push(ch); } continue; }
        if ch == '\'' || ch == '"' { quote = Some(ch); continue; }
        if ch.is_whitespace() { if !cur.is_empty() { tokens.push(std::mem::take(&mut cur)); } } else { cur.push(ch); }
    }
    if !cur.is_empty() { tokens.push(cur); }
    tokens
}

pub fn build_command(
    kind: &str, custom_binary_path: &str, custom_command: &str, model: &str,
    system_prompt: &str, user_prompt: &str, search_path: &str,
) -> Result<AgentCommandSpec, String> {
    let trimmed_model = model.trim();
    let combined = if system_prompt.trim().is_empty() { user_prompt.trim().to_string() } else {
        format!("[Instructions]\n{}\nDo not invoke tools, run shell commands, or read/modify any files. Reply directly with ONLY the requested output text.\n\n[Input]\n{}", system_prompt.trim(), user_prompt.trim())
    };
    let mut env = HashMap::from([("NO_COLOR".into(), "1".into())]);

    if kind == "custom" {
        let tokens = tokenize_command_template(custom_command);
        let raw_bin = tokens.first().filter(|s| !s.is_empty()).ok_or("Please provide a custom CLI command template (e.g. cursor-agent -p {prompt})")?;
        let executable = resolve_executable(raw_bin, search_path).ok_or_else(|| format!("Executable not found: {raw_bin}"))?;
        let (mut uses_prompt, mut args) = (false, Vec::new());
        for tok in tokens.iter().skip(1) {
            if tok.contains("{prompt}") || tok.contains("{user}") { uses_prompt = true; }
            if tok == "{model}" && trimmed_model.is_empty() {
                if matches!(args.last().map(String::as_str), Some("-m" | "--model")) { args.pop(); }
                continue;
            }
            args.push(tok.replace("{prompt}", &combined).replace("{system}", system_prompt).replace("{user}", user_prompt).replace("{model}", trimmed_model));
        }
        return Ok(AgentCommandSpec { executable, args, stdin_text: (!uses_prompt).then_some(combined), extra_env: env, output_mode: AgentOutputMode::PlainText });
    }

    let executable = if !custom_binary_path.trim().is_empty() {
        resolve_executable(custom_binary_path, search_path)
    } else {
        built_in_agent_binaries(kind).iter().find_map(|b| resolve_executable(b, search_path))
    }.ok_or_else(|| format!("{} not found on this machine; install it or set a custom path", agent_display_name(kind)))?;

    let opt_model = |args: &mut Vec<String>| if !trimmed_model.is_empty() { args.push("--model".into()); args.push(trimmed_model.into()); };
    let (args, stdin_text, output_mode) = match kind {
        "claudeCode" => {
            let mut a: Vec<String> = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--no-session-persistence", "--tools", "", "--disable-slash-commands", "--permission-mode", "dontAsk", "--effort", "low", "--system-prompt", system_prompt].map(str::to_string).into();
            opt_model(&mut a);
            env.insert("CLAUDE_CODE_SAFE_MODE".into(), "1".into());
            (a, Some(user_prompt.to_string()), AgentOutputMode::ClaudeStreamJson)
        }
        "codex" => {
            let mut a: Vec<String> = ["exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "--color", "never", "--json", "--ignore-user-config", "-c", r#"model_reasoning_effort="low""#].map(str::to_string).into();
            opt_model(&mut a);
            a.push("-".into());
            (a, Some(combined), AgentOutputMode::CodexJsonl)
        }
        "antigravity" => {
            let mut a: Vec<String> = ["--output-format", "stream-json", "--disable-slash-commands", "--print-timeout", "90s"].map(str::to_string).into();
            if !trimmed_model.is_empty() { opt_model(&mut a); } else { a.extend(["--effort".into(), "low".into()]); }
            a.push(format!("--print={combined}"));
            (a, None, AgentOutputMode::AntigravityStreamJson)
        }
        "openCode" => {
            let mut a: Vec<String> = ["run", "--format", "json"].map(str::to_string).into();
            opt_model(&mut a);
            a.push(combined);
            (a, None, AgentOutputMode::OpenCodeJsonl)
        }
        "geminiCLI" => {
            let mut a: Vec<String> = ["-p", "", "--output-format", "stream-json"].map(str::to_string).into();
            opt_model(&mut a);
            (a, Some(combined), AgentOutputMode::GeminiStreamJson)
        }
        _ => return Err(format!("Unsupported local agent kind: {kind}")),
    };
    Ok(AgentCommandSpec { executable, args, stdin_text, extra_env: env, output_mode })
}

struct AgentStreamParser {
    mode: AgentOutputMode,
    accumulated: String,
    final_result: Option<String>,
    reported_model: Option<String>,
    reported_error: Option<String>,
    saw_structured: bool,
    received_delta: bool,
    emitted_len: usize,
    plain_fallback: Vec<String>,
}

impl AgentStreamParser {
    fn new(mode: AgentOutputMode) -> Self {
        Self { mode, accumulated: String::new(), final_result: None, reported_model: None, reported_error: None, saw_structured: false, received_delta: false, emitted_len: 0, plain_fallback: Vec::new() }
    }
    fn current_text(&self) -> String {
        if let Some(f) = self.final_result.as_ref().filter(|s| !s.is_empty()) { return f.clone(); }
        if !self.accumulated.is_empty() { return self.accumulated.clone(); }
        if !self.saw_structured && !self.plain_fallback.is_empty() { return self.plain_fallback.join("\n"); }
        String::new()
    }
    fn take_delta(&mut self) -> Option<String> {
        let cur = self.current_text();
        if cur.len() > self.emitted_len && cur.is_char_boundary(self.emitted_len) {
            let d = cur[self.emitted_len..].to_string();
            self.emitted_len = cur.len();
            return (!d.is_empty()).then_some(d);
        }
        None
    }
    fn ingest_line(&mut self, raw_line: &str) -> Option<String> {
        let stripped = strip_ansi_escapes(raw_line);
        let eff = stripped.rsplit_once('\r').map(|(_, r)| r).unwrap_or(stripped.as_str());
        if self.mode == AgentOutputMode::PlainText {
            if eff.trim().is_empty() && self.accumulated.is_empty() { return None; }
            if !self.accumulated.is_empty() { self.accumulated.push('\n'); }
            self.accumulated.push_str(eff);
            return self.take_delta();
        }
        let trimmed = eff.trim();
        if trimmed.is_empty() { return None; }
        let Ok(obj) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            if !trimmed.starts_with('[') && !trimmed.starts_with("WARN") && !trimmed.starts_with("DEBUG") { self.plain_fallback.push(eff.to_string()); }
            return None;
        };
        self.saw_structured = true;
        let str_at = |p: &str| obj.pointer(p).and_then(|v| v.as_str());
        match self.mode {
            AgentOutputMode::ClaudeStreamJson => match str_at("/type").unwrap_or("") {
                "system" if str_at("/subtype") == Some("init") => if let Some(m) = str_at("/model") { self.reported_model = Some(m.into()); },
                "stream_event" => match str_at("/event/type").unwrap_or("") {
                    "message_start" => if let Some(m) = str_at("/event/message/model") { self.reported_model = Some(m.into()); },
                    "content_block_delta" if str_at("/event/delta/type") == Some("text_delta") => if let Some(p) = str_at("/event/delta/text") { self.received_delta = true; self.accumulated.push_str(p); },
                    _ => {}
                },
                "assistant" if !self.received_delta => {
                    if let Some(m) = str_at("/message/model") { self.reported_model = Some(m.into()); }
                    if let Some(arr) = obj.pointer("/message/content").and_then(|v| v.as_array()) {
                        let txt: String = arr.iter().filter(|b| b.get("type").and_then(|v| v.as_str()) == Some("text")).filter_map(|b| b.get("text").and_then(|v| v.as_str())).collect();
                        if !txt.is_empty() { self.accumulated = txt; }
                    }
                }
                "result" => {
                    if obj.get("is_error").and_then(|v| v.as_bool()).unwrap_or(false) { if let Some(e) = str_at("/result") { self.reported_error = Some(e.into()); } }
                    else if let Some(r) = str_at("/result").filter(|s| !s.is_empty()) { self.final_result = Some(r.into()); }
                }
                _ => {}
            },
            AgentOutputMode::CodexJsonl => match str_at("/type").unwrap_or("") {
                "item.delta" | "agent_message.delta" => if let Some(p) = str_at("/delta/text").or_else(|| str_at("/delta")) { self.received_delta = true; self.accumulated.push_str(p); },
                "item.updated" | "item.completed" if matches!(str_at("/item/type"), Some("agent_message" | "message")) => {
                    if let Some(t) = str_at("/item/text").filter(|s| !s.is_empty()) { self.accumulated = t.into(); }
                    else if let Some(arr) = obj.pointer("/item/content").and_then(|v| v.as_array()) {
                        let joined: String = arr.iter().filter_map(|c| c.get("text").or_else(|| c.get("output_text")).and_then(|v| v.as_str())).collect();
                        if !joined.is_empty() { self.accumulated = joined; }
                    }
                }
                "turn.failed" | "error" => if let Some(m) = str_at("/error/message").or_else(|| str_at("/message")) { self.reported_error = Some(m.into()); },
                _ => {}
            },
            AgentOutputMode::AntigravityStreamJson => match str_at("/event").unwrap_or("") {
                "step_update" if str_at("/step_update/step_type") == Some("agent_response") => {
                    if let Some(d) = str_at("/step_update/text_delta").filter(|s| !s.is_empty()) { self.received_delta = true; self.accumulated.push_str(d); }
                    else if !self.received_delta { if let Some(t) = str_at("/step_update/text").filter(|s| !s.is_empty()) { self.accumulated = t.into(); } }
                }
                "result" => {
                    if str_at("/result/status").map(|s| s.eq_ignore_ascii_case("ERROR")).unwrap_or(false) { if let Some(e) = str_at("/result/error") { self.reported_error = Some(e.into()); } }
                    else if let Some(t) = str_at("/result/response").filter(|s| !s.is_empty()) { self.final_result = Some(t.into()); }
                }
                _ => {}
            },
            AgentOutputMode::OpenCodeJsonl => match str_at("/type").unwrap_or("") {
                "text" => if let Some(t) = str_at("/part/text").or_else(|| str_at("/text")).filter(|s| !s.is_empty()) { self.accumulated.push_str(t); },
                "error" => if let Some(m) = str_at("/error/message").or_else(|| str_at("/message")).or_else(|| str_at("/error")) { self.reported_error = Some(m.into()); },
                _ => {}
            },
            AgentOutputMode::GeminiStreamJson => match str_at("/type").unwrap_or("") {
                "init" => if let Some(m) = str_at("/model") { self.reported_model = Some(m.into()); },
                "message" if matches!(str_at("/role").map(str::to_ascii_lowercase).as_deref(), Some("assistant" | "model")) => {
                    if let Some(c) = str_at("/content") {
                        if obj.get("delta").and_then(|v| v.as_bool()).unwrap_or(false) { self.received_delta = true; self.accumulated.push_str(c); }
                        else { self.accumulated = c.into(); }
                    }
                }
                "result" => {
                    if str_at("/status") == Some("error") { if let Some(m) = str_at("/error/message").or_else(|| str_at("/error")) { self.reported_error = Some(m.into()); } }
                    else if let Some(r) = str_at("/response").filter(|s| !s.is_empty()) { self.final_result = Some(r.into()); }
                }
                _ => {}
            },
            AgentOutputMode::PlainText => {}
        }
        self.take_delta()
    }
}

pub async fn run_local_agent_stream<F: FnMut(&str)>(
    kind: &str, custom_binary_path: &str, custom_command: &str, model: &str,
    system_prompt: &str, user_prompt: &str, mut on_delta: F,
) -> Result<(String, Option<String>), String> {
    let search_path = resolved_search_path().await;
    let spec = build_command(kind, custom_binary_path, custom_command, model, system_prompt, user_prompt, &search_path)?;
    let sandbox_dir = std::env::temp_dir().join("clearoffice-agent-sandbox");
    let _ = std::fs::create_dir_all(&sandbox_dir);

    let mut cmd = Command::new(&spec.executable);
    cmd.args(&spec.args).current_dir(&sandbox_dir).env("PATH", &search_path)
        .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped()).kill_on_drop(true);
    for (k, v) in &spec.extra_env { cmd.env(k, v); }

    let mut child = cmd.spawn().map_err(|e| format!("Failed to start {}: {e}", agent_display_name(kind)))?;
    if let Some(mut stdin) = child.stdin.take() {
        if let Some(ref input) = spec.stdin_text { let _ = stdin.write_all(input.as_bytes()).await; }
    }
    let stdout = child.stdout.take().ok_or("Failed to read agent stdout")?;
    let stderr = child.stderr.take();
    let stderr_handle = tokio::spawn(async move {
        let mut buf = String::new();
        if let Some(se) = stderr {
            let mut r = BufReader::new(se).lines();
            while let Ok(Some(line)) = r.next_line().await {
                if buf.len() < 4096 { if !buf.is_empty() { buf.push('\n'); } buf.push_str(&line); }
            }
        }
        buf
    });

    let (mut parser, mut lines) = (AgentStreamParser::new(spec.output_mode), BufReader::new(stdout).lines());
    if tokio::time::timeout(Duration::from_secs(90), async {
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(delta) = parser.ingest_line(&line) { on_delta(&delta); }
        }
    }).await.is_err() {
        let _ = child.kill().await;
        return Err(format!("Local {} timed out", agent_display_name(kind)));
    }

    let status = child.wait().await.map_err(|e| format!("Failed while waiting for agent exit: {e}"))?;
    let stderr_text = stderr_handle.await.unwrap_or_default();
    if let Some(tail) = parser.take_delta() { on_delta(&tail); }

    let final_text = strip_thinking_tags(&parser.current_text()).trim().to_string();
    if let Some(err) = parser.reported_error { return Err(format!("{}: {}", agent_display_name(kind), err.trim())); }
    if !status.success() && final_text.is_empty() {
        let clean_err: String = strip_ansi_escapes(&stderr_text).lines().map(str::trim)
            .find(|l| !l.is_empty() && !l.starts_with("warning:")).unwrap_or("").chars().take(180).collect();
        let lower = clean_err.to_ascii_lowercase();
        if ["login", "auth", "401", "sign in"].iter().any(|k| lower.contains(k)) {
            return Err(format!("Local {} is not signed in or its session expired; sign in via terminal first ({clean_err})", agent_display_name(kind)));
        }
        return Err(if clean_err.is_empty() { format!("Local {} failed (exit code {:?})", agent_display_name(kind), status.code()) } else { format!("{}: {clean_err}", agent_display_name(kind)) });
    }
    if final_text.is_empty() { return Err(format!("Local {} returned no output", agent_display_name(kind))); }
    Ok((final_text, parser.reported_model))
}
