pub mod local_agent;

use futures_util::future::{join, join3};
use futures_util::StreamExt;
use local_agent::{
    agent_display_name, fetch_antigravity_models, probe_installed_agents, run_local_agent_stream,
    DiscoveredLocalAgent, LocalAgentModelOption,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::async_runtime::JoinHandle;
use tauri::{Emitter, WebviewWindow};

pub const DEFAULT_OLLAMA_URL: &str = "http://127.0.0.1:11434";
pub const DEFAULT_LMSTUDIO_URL: &str = "http://127.0.0.1:1234";

fn def_mode() -> String { "auto".into() }
fn def_local_url() -> String { DEFAULT_OLLAMA_URL.into() }
fn def_agent_kind() -> String { "claudeCode".into() }
fn def_custom_url() -> String { "https://api.deepseek.com/v1".into() }
fn def_custom_model() -> String { "deepseek-chat".into() }
fn def_temp() -> f32 { 0.4 }

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfig {
    #[serde(default = "def_mode")] pub mode: String,
    #[serde(default = "def_local_url")] pub local_server_base_url: String,
    #[serde(default)] pub local_server_model: String,
    #[serde(default = "def_agent_kind")] pub local_agent_kind: String,
    #[serde(default)] pub local_agent_model: String,
    #[serde(default)] pub local_agent_custom_binary_path: String,
    #[serde(default)] pub local_agent_custom_command: String,
    #[serde(default = "def_custom_url", alias = "baseUrl")] pub custom_api_base_url: String,
    #[serde(default = "def_custom_model", alias = "model")] pub custom_api_model: String,
    #[serde(default, alias = "apiKey")] pub custom_api_key: String,
    #[serde(default = "def_temp")] pub temperature: f32,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            mode: def_mode(), local_server_base_url: def_local_url(), local_server_model: String::new(),
            local_agent_kind: def_agent_kind(), local_agent_model: String::new(),
            local_agent_custom_binary_path: String::new(), local_agent_custom_command: String::new(),
            custom_api_base_url: def_custom_url(), custom_api_model: def_custom_model(),
            custom_api_key: String::new(), temperature: def_temp(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage { pub role: String, pub content: String }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamPayload {
    pub request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")] pub done: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")] pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredLocalModel {
    pub engine: String,
    pub model_id: String,
    pub base_url: String,
    #[serde(skip_serializing_if = "Option::is_none")] pub size_bytes: Option<u64>,
    pub is_loaded_in_memory: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalServerProbeSnapshot {
    pub ollama_online: bool,
    pub lm_studio_online: bool,
    pub models: Vec<DiscoveredLocalModel>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiDiagnosticResult {
    pub provider_label: String,
    pub model_name: String,
    pub first_token_seconds: f64,
    pub total_seconds: f64,
    pub tokens_per_second: f64,
    pub sample_preview: String,
}

pub struct AiStreamRegistry {
    handles: Mutex<HashMap<String, JoinHandle<()>>>,
    client: reqwest::Client,
    probe_client: reqwest::Client,
}

impl AiStreamRegistry {
    pub fn new() -> Self {
        let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).build().unwrap_or_default();
        let probe_client = reqwest::Client::builder().connect_timeout(Duration::from_millis(900)).timeout(Duration::from_millis(1500)).build().unwrap_or_default();
        Self { handles: Mutex::new(HashMap::new()), client, probe_client }
    }
    pub fn cancel(&self, request_id: &str) {
        if let Ok(mut map) = self.handles.lock() { if let Some(h) = map.remove(request_id) { h.abort(); } }
    }
    fn register(&self, request_id: String, handle: JoinHandle<()>) {
        if let Ok(mut map) = self.handles.lock() { if let Some(prev) = map.insert(request_id, handle) { prev.abort(); } }
    }
    fn remove(&self, request_id: &str) {
        if let Ok(mut map) = self.handles.lock() { map.remove(request_id); }
    }
}

fn is_anthropic_url(base: &str) -> bool {
    let l = base.trim().to_ascii_lowercase();
    l.contains("anthropic.com") || l.trim_end_matches('/').ends_with("/messages")
}
fn is_native_gemini_url(base: &str) -> bool {
    let l = base.trim().to_ascii_lowercase();
    l.contains("generativelanguage.googleapis.com") && !l.contains("/openai")
}

fn resolve_endpoint(raw: &str, suffix: &str, allow_openai_seg: bool, strip_existing: bool) -> Result<String, String> {
    let mut s = raw.trim().trim_end_matches('/').to_string();
    if strip_existing {
        for ext in ["/chat/completions", "/messages"] {
            if s.to_ascii_lowercase().ends_with(ext) { s.truncate(s.len() - ext.len()); }
        }
    }
    if !s.starts_with("http://") && !s.starts_with("https://") {
        return Err("Endpoint URL must start with http:// or https://".into());
    }
    let lower = s.to_ascii_lowercase();
    if lower.ends_with(suffix) { return Ok(s); }
    let last = lower.rsplit('/').next().unwrap_or("");
    let has_ver = (allow_openai_seg && last == "openai")
        || (last.starts_with('v') && last.as_bytes().get(1).map(u8::is_ascii_digit).unwrap_or(false));
    Ok(if has_ver { format!("{s}{suffix}") } else { format!("{s}/v1{suffix}") })
}

fn friendly_host_label(raw: &str) -> String {
    let l = raw.trim().to_ascii_lowercase();
    for (needle, label) in [
        ("openai.com", "OpenAI"), ("anthropic.com", "Claude"), ("googleapis.com", "Gemini"),
        ("deepseek.com", "DeepSeek"), ("openrouter.ai", "OpenRouter"), ("siliconflow.", "SiliconFlow"),
        (":11434", "Ollama"), (":1234", "LM Studio"),
    ] {
        if l.contains(needle) { return label.into(); }
    }
    "API".into()
}

fn is_likely_chat_model(id: &str) -> bool {
    let l = id.trim().to_ascii_lowercase();
    const EXCLUDE: &[&str] = &[
        "embed", "bge-", "bge_", "rerank", "whisper", "kokoro", "tts", "dall-e", "gpt-image",
        "imagen", "sora", "moderation", "transcribe", "realtime", "audio-preview", "stable-diffusion", "flux",
    ];
    !l.is_empty() && !EXCLUDE.iter().any(|t| l.contains(t))
}

fn truncate_err(s: &str) -> String {
    let t = s.trim();
    if t.chars().count() > 200 { format!("{}…", t.chars().take(200).collect::<String>()) } else { t.into() }
}

async fn get_json(client: &reqwest::Client, url: &str) -> Option<serde_json::Value> {
    let resp = client.get(url).send().await.ok()?;
    resp.status().is_success().then_some(resp)?.json().await.ok()
}

pub async fn probe_local_servers_with(client: &reqwest::Client, custom_local_url: Option<&str>) -> LocalServerProbeSnapshot {
    let extra_norm = custom_local_url.map(|s| s.trim().trim_end_matches('/').to_string()).filter(|s| {
        let l = s.to_ascii_lowercase();
        !l.is_empty() && l != DEFAULT_OLLAMA_URL && l != DEFAULT_LMSTUDIO_URL && (l.starts_with("http://") || l.starts_with("https://"))
    });
    let ((ollama_online, o_models), (lm_studio_online, l_models), e_models) = join3(
        probe_ollama(client, DEFAULT_OLLAMA_URL),
        probe_lmstudio(client, DEFAULT_LMSTUDIO_URL),
        async { if let Some(u) = extra_norm { probe_custom_local(client, &u).await } else { Vec::new() } },
    ).await;
    let (mut seen, mut models) = (HashSet::new(), Vec::new());
    for m in o_models.into_iter().chain(l_models).chain(e_models) {
        if seen.insert(format!("{}::{}::{}", m.engine, m.base_url, m.model_id)) { models.push(m); }
    }
    models.sort_by(|a, b| b.is_loaded_in_memory.cmp(&a.is_loaded_in_memory));
    LocalServerProbeSnapshot { ollama_online, lm_studio_online, models }
}

pub async fn probe_local_servers(registry: &AiStreamRegistry, custom_local_url: Option<&str>) -> LocalServerProbeSnapshot {
    probe_local_servers_with(&registry.probe_client, custom_local_url).await
}

async fn probe_ollama(client: &reqwest::Client, base_url: &str) -> (bool, Vec<DiscoveredLocalModel>) {
    let (ps_json, tags_json) = join(get_json(client, &format!("{base_url}/api/ps")), get_json(client, &format!("{base_url}/api/tags"))).await;
    let Some(tags) = tags_json else { return (false, Vec::new()); };
    let hot: HashSet<String> = ps_json.and_then(|j| j.get("models").and_then(|v| v.as_array()).cloned()).unwrap_or_default().into_iter()
        .filter_map(|m| m.get("name").or_else(|| m.get("model")).and_then(|v| v.as_str()).map(|s| s.trim().to_string())).collect();
    let mut models: Vec<_> = tags.get("models").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|e| {
        let name = e.get("name").or_else(|| e.get("model")).and_then(|v| v.as_str())?.trim();
        is_likely_chat_model(name).then(|| DiscoveredLocalModel {
            engine: "ollama".into(), model_id: name.into(), base_url: base_url.into(),
            size_bytes: e.get("size").and_then(|v| v.as_u64()), is_loaded_in_memory: hot.contains(name),
        })
    }).collect();
    models.sort_by(|a, b| b.is_loaded_in_memory.cmp(&a.is_loaded_in_memory));
    (true, models)
}

async fn probe_lmstudio(client: &reqwest::Client, base_url: &str) -> (bool, Vec<DiscoveredLocalModel>) {
    if let Some(json) = get_json(client, &format!("{base_url}/api/v0/models")).await {
        let mut models: Vec<_> = json.get("data").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|e| {
            let id = e.get("id").and_then(|v| v.as_str())?.trim();
            if let Some(tp) = e.get("type").and_then(|v| v.as_str()) {
                if !tp.eq_ignore_ascii_case("llm") && !tp.eq_ignore_ascii_case("vlm") { return None; }
            }
            is_likely_chat_model(id).then(|| DiscoveredLocalModel {
                engine: "lmStudio".into(), model_id: id.into(), base_url: base_url.into(), size_bytes: None,
                is_loaded_in_memory: e.get("state").and_then(|v| v.as_str()).map(|s| s.eq_ignore_ascii_case("loaded")).unwrap_or(false),
            })
        }).collect();
        models.sort_by(|a, b| b.is_loaded_in_memory.cmp(&a.is_loaded_in_memory));
        return (true, models);
    }
    if let Some(json) = get_json(client, &format!("{base_url}/v1/models")).await {
        let models = json.get("data").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|e| {
            let id = e.get("id").and_then(|v| v.as_str())?.trim();
            is_likely_chat_model(id).then(|| DiscoveredLocalModel { engine: "lmStudio".into(), model_id: id.into(), base_url: base_url.into(), size_bytes: None, is_loaded_in_memory: false })
        }).collect();
        return (true, models);
    }
    (false, Vec::new())
}

async fn probe_custom_local(client: &reqwest::Client, base_url: &str) -> Vec<DiscoveredLocalModel> {
    let (ok, ollama) = probe_ollama(client, base_url).await;
    if ok && !ollama.is_empty() { return ollama; }
    if let Ok(url) = resolve_endpoint(base_url, "/models", true, true) {
        if let Some(json) = get_json(client, &url).await {
            return json.get("data").and_then(|v| v.as_array()).into_iter().flatten().filter_map(|e| {
                let id = e.get("id").and_then(|v| v.as_str())?.trim();
                is_likely_chat_model(id).then(|| DiscoveredLocalModel { engine: "customLocal".into(), model_id: id.into(), base_url: base_url.into(), size_bytes: None, is_loaded_in_memory: false })
            }).collect();
        }
    }
    Vec::new()
}

pub async fn fetch_remote_models(registry: &AiStreamRegistry, base_url: &str, api_key: &str) -> Result<Vec<String>, String> {
    let key = api_key.trim();
    if key.is_empty() { return Err("Please enter an API Key".into()); }
    let url = resolve_endpoint(base_url, "/models", true, true)?;
    let mut req = registry.client.get(&url).timeout(Duration::from_secs(10));
    req = if is_anthropic_url(base_url) { req.header("x-api-key", key).header("anthropic-version", "2023-06-01") }
          else { req.header("Authorization", format!("Bearer {key}")) };
    let resp = req.send().await.map_err(|e| format!("Failed to fetch models: {e}"))?;
    if !resp.status().is_success() {
        let st = resp.status();
        return Err(format!("HTTP {st}: {}", truncate_err(&resp.text().await.unwrap_or_default())));
    }
    let json = resp.json::<serde_json::Value>().await.map_err(|e| format!("Failed to parse model list: {e}"))?;
    let mut seen = HashSet::new();
    let mut ids: Vec<String> = json.get("data").and_then(|v| v.as_array()).into_iter().flatten()
        .filter_map(|item| item.get("id").and_then(|v| v.as_str()).map(str::trim))
        .filter(|id| is_likely_chat_model(id) && seen.insert((*id).to_string()))
        .map(str::to_string).collect();
    ids.sort_by_key(|a| a.to_ascii_lowercase());
    if ids.is_empty() { Err("Endpoint returned no models; please enter a model name manually".into()) } else { Ok(ids) }
}

pub async fn probe_local_agents() -> Vec<DiscoveredLocalAgent> { probe_installed_agents().await }
pub async fn fetch_agy_models(custom_binary_path: Option<&str>) -> Result<Vec<LocalAgentModelOption>, String> { fetch_antigravity_models(custom_binary_path).await }

pub fn start_stream(registry: &AiStreamRegistry, window: WebviewWindow, request_id: String, config: AiConfig, messages: Vec<ChatMessage>) {
    let (client, probe_client, rid_end) = (registry.client.clone(), registry.probe_client.clone(), request_id.clone());
    let handle = tauri::async_runtime::spawn(async move {
        let (win_emit, rid) = (window.clone(), rid_end.clone());
        let res = execute_unified_stream(&client, &probe_client, &config, &messages, move |delta| {
            let _ = win_emit.emit("ai-stream", AiStreamPayload { request_id: rid.clone(), delta: Some(delta.to_string()), done: None, error: None });
        }).await;
        let _ = window.emit("ai-stream", AiStreamPayload { request_id: rid_end, delta: None, done: Some(true), error: res.err() });
    });
    registry.register(request_id, handle);
}

pub fn cleanup_stream(registry: &AiStreamRegistry, request_id: &str) { registry.remove(request_id); }

async fn resolve_local_server_target(probe_client: &reqwest::Client, config: &AiConfig) -> Result<(String, String, String), String> {
    let (cfg_url, cfg_model) = (config.local_server_base_url.trim(), config.local_server_model.trim());
    if !cfg_model.is_empty() {
        let base = if cfg_url.is_empty() { DEFAULT_OLLAMA_URL } else { cfg_url };
        return Ok((base.into(), cfg_model.into(), friendly_host_label(base)));
    }
    let snap = probe_local_servers_with(probe_client, (!cfg_url.is_empty()).then_some(cfg_url)).await;
    let pick = if !cfg_url.is_empty() {
        let norm = cfg_url.trim_end_matches('/').to_ascii_lowercase();
        snap.models.iter().find(|m| m.base_url.trim_end_matches('/').to_ascii_lowercase() == norm).or_else(|| snap.models.first())
    } else { snap.models.first() };
    let Some(m) = pick else {
        return Err("No running Ollama or LM Studio models detected; start a local server or switch to Local Agent / Custom API".into());
    };
    let label = match m.engine.as_str() { "lmStudio" => "LM Studio", "ollama" => "Ollama", _ => "Local Server" };
    Ok((m.base_url.clone(), m.model_id.clone(), label.into()))
}

async fn execute_unified_stream<F: FnMut(&str) + Send>(
    client: &reqwest::Client, probe_client: &reqwest::Client, config: &AiConfig, messages: &[ChatMessage], mut on_delta: F,
) -> Result<(String, String), String> {
    match config.mode.as_str() {
        "localAgent" => {
            let (mut sys, mut conv) = (Vec::new(), Vec::new());
            for m in messages {
                if m.role == "system" { sys.push(m.content.as_str()); }
                else if m.role == "assistant" { conv.push(format!("[Assistant]\n{}", m.content)); }
                else { conv.push(m.content.clone()); }
            }
            let (_, reported) = run_local_agent_stream(
                &config.local_agent_kind, &config.local_agent_custom_binary_path, &config.local_agent_custom_command,
                &config.local_agent_model, &sys.join("\n\n"), &conv.join("\n\n"), |d| on_delta(d),
            ).await?;
            let model_name = reported.or_else(|| (!config.local_agent_model.trim().is_empty()).then(|| config.local_agent_model.trim().into())).unwrap_or_else(|| "Default Model".into());
            Ok((agent_display_name(&config.local_agent_kind).into(), model_name))
        }
        "auto" | "localServer" => {
            let (base, model, label) = resolve_local_server_target(probe_client, config).await?;
            stream_openai_compat(client, &base, &model, None, config.temperature, messages, &mut on_delta).await?;
            Ok((label, model))
        }
        _ => {
            let (base, model, key) = (config.custom_api_base_url.trim(), config.custom_api_model.trim(), config.custom_api_key.trim());
            if base.is_empty() { return Err("Please enter a Base URL".into()); }
            if model.is_empty() { return Err("Please select or enter a model name".into()); }
            if key.is_empty() { return Err("Please enter an API Key".into()); }
            if is_anthropic_url(base) { stream_claude(client, base, model, key, config.temperature, messages, &mut on_delta).await?; }
            else if is_native_gemini_url(base) { stream_gemini(client, base, model, key, config.temperature, messages, &mut on_delta).await?; }
            else { stream_openai_compat(client, base, model, Some(key), config.temperature, messages, &mut on_delta).await?; }
            Ok((friendly_host_label(base), model.into()))
        }
    }
}

pub async fn run_diagnostic(registry: &AiStreamRegistry, window: WebviewWindow, config: &AiConfig) -> Result<AiDiagnosticResult, String> {
    let started = Instant::now();
    let (mut first_token_secs, mut accumulated) = (None, String::new());
    let msgs = [
        ChatMessage { role: "system".into(), content: "Reply in Chinese with one concise sentence confirming connection.".into() },
        ChatMessage { role: "user".into(), content: "Reply in one short sentence: Connected and ready.".into() },
    ];
    let (provider_label, model_name) = execute_unified_stream(&registry.client, &registry.probe_client, config, &msgs, |delta| {
        if first_token_secs.is_none() && !delta.trim().is_empty() { first_token_secs = Some(started.elapsed().as_secs_f64()); }
        accumulated.push_str(delta);
        let _ = window.emit("ai-diagnostic-preview", accumulated.clone());
    }).await?;
    let total_seconds = started.elapsed().as_secs_f64().max(0.01);
    let ttft = first_token_secs.unwrap_or(total_seconds);
    let tps = ((accumulated.chars().count().max(1) as f64 * 0.7).max(1.0) / (total_seconds - ttft).max(0.05)).min(999.0);
    Ok(AiDiagnosticResult { provider_label, model_name, first_token_seconds: ttft, total_seconds, tokens_per_second: tps, sample_preview: accumulated.trim().into() })
}

async fn read_sse_stream<E: Fn(&serde_json::Value) -> Option<&str>, F: FnMut(&str)>(
    resp: reqwest::Response, extract: E, on_delta: &mut F,
) -> Result<(), String> {
    if !resp.status().is_success() {
        let st = resp.status();
        return Err(format!("HTTP {st}: {}", truncate_err(&resp.text().await.unwrap_or_default())));
    }
    let (mut stream, mut buf) = (resp.bytes_stream(), String::new());
    while let Some(chunk) = stream.next().await {
        buf.push_str(&String::from_utf8_lossy(&chunk.map_err(|e| format!("Stream read interrupted: {e}"))?));
        while let Some(pos) = buf.find('\n') {
            let line = buf[..pos].trim().to_string();
            buf.drain(..=pos);
            if let Some(data) = line.strip_prefix("data:").map(str::trim).filter(|d| !d.is_empty() && *d != "[DONE]") {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(data) {
                    if let Some(text) = extract(&json).filter(|t| !t.is_empty()) { on_delta(text); }
                }
            }
        }
    }
    Ok(())
}

async fn stream_openai_compat<F: FnMut(&str)>(client: &reqwest::Client, base: &str, model: &str, api_key: Option<&str>, temperature: f32, messages: &[ChatMessage], on_delta: &mut F) -> Result<(), String> {
    let url = resolve_endpoint(base, "/chat/completions", true, false)?;
    let mut req = client.post(&url).header("Content-Type", "application/json").header("Accept", "text/event-stream")
        .json(&serde_json::json!({ "model": model, "messages": messages, "temperature": temperature, "stream": true }));
    if let Some(k) = api_key.filter(|s| !s.is_empty()) { req = req.header("Authorization", format!("Bearer {k}")); }
    let resp = req.send().await.map_err(|e| format!("Failed to connect to endpoint: {e}"))?;
    read_sse_stream(resp, |j| j.pointer("/choices/0/delta/content").and_then(|v| v.as_str()), on_delta).await
}

async fn stream_claude<F: FnMut(&str)>(client: &reqwest::Client, base: &str, model: &str, api_key: &str, temperature: f32, messages: &[ChatMessage], on_delta: &mut F) -> Result<(), String> {
    let url = resolve_endpoint(base, "/messages", false, false)?;
    let (mut sys, mut non_sys) = (Vec::new(), Vec::new());
    for m in messages {
        if m.role == "system" { sys.push(m.content.as_str()); }
        else { non_sys.push(serde_json::json!({ "role": if m.role == "assistant" { "assistant" } else { "user" }, "content": m.content })); }
    }
    let mut body = serde_json::json!({ "model": model, "max_tokens": 4096, "temperature": temperature, "stream": true, "messages": non_sys });
    if !sys.is_empty() { body["system"] = serde_json::Value::String(sys.join("\n\n")); }
    let resp = client.post(&url).header("Content-Type", "application/json").header("x-api-key", api_key).header("anthropic-version", "2023-06-01")
        .json(&body).send().await.map_err(|e| format!("Claude request failed: {e}"))?;
    read_sse_stream(resp, |j| (j.get("type").and_then(|v| v.as_str()) == Some("content_block_delta")).then(|| j.pointer("/delta/text").and_then(|v| v.as_str())).flatten(), on_delta).await
}

async fn stream_gemini<F: FnMut(&str)>(client: &reqwest::Client, base: &str, model: &str, api_key: &str, temperature: f32, messages: &[ChatMessage], on_delta: &mut F) -> Result<(), String> {
    let url = format!("{}/v1beta/models/{model}:streamGenerateContent?alt=sse&key={}", base.trim_end_matches('/'), urlencoding::encode(api_key));
    let (mut sys, mut contents) = (Vec::new(), Vec::new());
    for m in messages {
        if m.role == "system" { sys.push(m.content.as_str()); }
        else { contents.push(serde_json::json!({ "role": if m.role == "assistant" { "model" } else { "user" }, "parts": [{ "text": m.content }] })); }
    }
    let mut body = serde_json::json!({ "contents": contents, "generationConfig": { "temperature": temperature } });
    if !sys.is_empty() { body["systemInstruction"] = serde_json::json!({ "parts": [{ "text": sys.join("\n\n") }] }); }
    let resp = client.post(&url).header("Content-Type", "application/json").json(&body).send().await.map_err(|e| format!("Gemini request failed: {e}"))?;
    read_sse_stream(resp, |j| j.pointer("/candidates/0/content/parts/0/text").and_then(|v| v.as_str()), on_delta).await
}
