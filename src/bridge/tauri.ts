import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as dialogOpen, save as dialogSave } from "@tauri-apps/plugin-dialog";
import type {
  AiConfig,
  AiDiagnosticResult,
  AiStreamPayload,
  DiscoveredLocalAgent,
  LocalAgentModelOption,
  LocalServerProbeSnapshot,
} from "@/types/ai";
import { DEFAULT_AI_CONFIG } from "@/types/ai";
import type { AppSettings, DocKind, OpenWindowRequest, SettingsSection, SystemSetupStatus } from "@/types/app";
import type { LiteDoc } from "@/types/document";
import type { LiteWorkbook } from "@/types/sheet";
import type { LiteDeck } from "@/types/slides";

const SETTINGS_KEY = "clearoffice.settings.v1";

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const defaultSettings = (): AppSettings => ({
  theme: "system",
  ai: { ...DEFAULT_AI_CONFIG },
  recentFiles: [],
  onboardingCompleted: false,
});

function openPopup(params: string, name: string, w: number, h: number) {
  const url = `${window.location.origin}${window.location.pathname}?${params}`;
  if (!window.open(url, name, `width=${w},height=${h},noopener=no`)) window.location.href = url;
}

function downloadBlob(content: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  Object.assign(document.createElement("a"), { href: url, download: filename }).click();
  URL.revokeObjectURL(url);
}

function tauriListen<T>(event: string, cb: (payload: T) => void): () => void {
  let unlisten: (() => void) | undefined;
  let active = true;
  listen<T>(event, (ev) => { if (active) cb(ev.payload); }).then((fn) => {
    if (active) unlisten = fn;
    else fn();
  });
  return () => { active = false; unlisten?.(); };
}

export async function openDocumentWindow(req: OpenWindowRequest): Promise<void> {
  if (isTauri()) {
    await invoke("open_document_window", { kind: req.kind, path: req.path ?? null });
    return;
  }
  const q = new URLSearchParams({ mode: req.kind, winId: String(Date.now() % 10000) });
  if (req.path) q.set("path", req.path);
  openPopup(q.toString(), "_blank", req.kind === "word" ? 1140 : 1280, req.kind === "sheet" ? 820 : 800);
}

export const openLauncherWindow = async () =>
  isTauri() ? invoke<void>("open_launcher_window") : void (window.location.href = `${window.location.origin}${window.location.pathname}?mode=launcher`);

export const openSettingsWindow = async (section: SettingsSection = "general") =>
  isTauri() ? invoke<void>("open_settings_window", { section }) : openPopup(`mode=settings&section=${encodeURIComponent(section)}`, "clearoffice-settings", 772, 576);

export const openOnboardingWindow = async () =>
  isTauri() ? invoke<void>("open_onboarding_window") : openPopup("mode=onboarding", "clearoffice-onboarding", 500, 492);

export async function finishOnboardingWindow(openAiSettings = false): Promise<void> {
  if (isTauri()) return invoke("finish_onboarding_window", { openAiSettings });
  if (openAiSettings) window.location.href = `${window.location.origin}${window.location.pathname}?mode=settings&section=ai`;
  else if (window.opener && !window.opener.closed) window.close();
  else window.location.href = `${window.location.origin}${window.location.pathname}?mode=launcher`;
}

export async function closeCurrentWindow(): Promise<void> {
  if (isTauri()) { try { await getCurrentWindow().close(); } catch { /* closing */ } return; }
  if (window.opener && !window.opener.closed) window.close();
}

export const onSettingsNavigate = (cb: (section: SettingsSection) => void) =>
  isTauri()
    ? tauriListen<string>("settings-navigate", (raw) => {
        if (raw === "general" || raw === "ai" || raw === "associations" || raw === "shortcuts") cb(raw);
      })
    : () => {};

export async function setWindowTitle(title: string): Promise<void> {
  document.title = title;
  if (isTauri()) { try { await getCurrentWindow().setTitle(title); } catch { /* ignore */ } }
}

export const registerWindowFilePath = async (path: string) => {
  if (isTauri()) await invoke("register_window_file_path", { path });
};

const OPEN_FILTERS: Record<DocKind | "any", Array<{ name: string; extensions: string[] }>> = {
  word: [{ name: "文档文件", extensions: ["docx", "md", "txt"] }],
  sheet: [{ name: "表格文件", extensions: ["xlsx", "csv", "tsv"] }],
  slides: [{ name: "演示文稿", extensions: ["pptx"] }],
  any: [
    { name: "所有支持格式", extensions: ["docx", "xlsx", "pptx", "csv", "tsv", "md", "txt"] },
    { name: "Word 文档", extensions: ["docx", "md", "txt"] },
    { name: "Excel 表格", extensions: ["xlsx", "csv", "tsv"] },
    { name: "PPT 演示", extensions: ["pptx"] },
  ],
};

const SAVE_FILTERS: Record<DocKind, { ext: string; filters: Array<{ name: string; extensions: string[] }> }> = {
  word: { ext: "docx", filters: [{ name: "Word 文档 (.docx)", extensions: ["docx"] }, { name: "Markdown (.md)", extensions: ["md"] }, { name: "纯文本 (.txt)", extensions: ["txt"] }] },
  sheet: { ext: "xlsx", filters: [{ name: "Excel 工作簿 (.xlsx)", extensions: ["xlsx"] }, { name: "CSV 表格 (.csv)", extensions: ["csv"] }, { name: "TSV 表格 (.tsv)", extensions: ["tsv"] }] },
  slides: { ext: "pptx", filters: [{ name: "PowerPoint 演示文稿 (.pptx)", extensions: ["pptx"] }] },
};

export async function pickOpenFile(kind: DocKind | "any" = "any"): Promise<{ path?: string; browserFile?: File } | null> {
  if (isTauri()) {
    const selected = await dialogOpen({ multiple: false, filters: OPEN_FILTERS[kind] });
    return !selected || Array.isArray(selected) ? null : { path: selected };
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = OPEN_FILTERS[kind][0].extensions.map((e) => `.${e}`).join(",");
    input.onchange = () => resolve(input.files?.[0] ? { browserFile: input.files[0] } : null);
    input.click();
  });
}

export async function pickSaveFile(kind: DocKind, defaultName: string): Promise<string | null> {
  if (!isTauri()) return defaultName;
  const { ext, filters } = SAVE_FILTERS[kind];
  const suggested = defaultName.includes(".") ? defaultName : `${defaultName}.${ext}`;
  return (await dialogSave({ defaultPath: suggested, filters })) ?? null;
}

export async function readDocument(path: string): Promise<LiteDoc> {
  if (isTauri()) return invoke<LiteDoc>("read_document", { path });
  throw new Error("浏览器预览模式不支持直接读取本地路径，请使用桌面客户端");
}

export async function writeDocument(path: string, doc: LiteDoc): Promise<void> {
  if (isTauri()) return invoke("write_document", { path, doc });
  const lines = doc.blocks.map((b) =>
    b.type === "heading" ? `${"#".repeat(b.level)} ${b.runs.map((r) => r.text).join("")}`
      : b.type === "paragraph" ? b.runs.map((r) => r.text).join("")
      : b.type === "quote" ? `> ${b.runs.map((r) => r.text).join("")}`
      : b.type === "list" ? b.items.map((it, i) => `${b.ordered ? `${i + 1}.` : "-"} ${it.map((r) => r.text).join("")}`).join("\n")
      : b.type === "divider" ? "---"
      : b.type === "code" ? `\`\`\`\n${b.text}\n\`\`\`` : ""
  ).filter(Boolean);
  downloadBlob(lines.join("\n\n"), path.endsWith(".md") ? path : `${doc.title || "document"}.md`, "text/markdown;charset=utf-8");
}

export async function readWorkbook(path: string): Promise<LiteWorkbook> {
  if (isTauri()) return invoke<LiteWorkbook>("read_workbook", { path });
  throw new Error("浏览器预览模式不支持直接读取本地路径，请使用桌面客户端");
}

export async function writeWorkbook(path: string, workbook: LiteWorkbook): Promise<void> {
  if (isTauri()) return invoke("write_workbook", { path, workbook });
  const sheet = workbook.sheets[workbook.activeSheetIndex] ?? workbook.sheets[0];
  let maxR = 0, maxC = 0;
  for (const k of Object.keys(sheet.cells)) {
    const [r, c] = k.split(",").map(Number);
    if (r > maxR) maxR = r;
    if (c > maxC) maxC = c;
  }
  const rows: string[] = [];
  for (let r = 0; r <= maxR; r++) {
    rows.push(Array.from({ length: maxC + 1 }, (_, c) => {
      const v = sheet.cells[`${r},${c}`]?.raw ?? "";
      return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    }).join(","));
  }
  downloadBlob("\uFEFF" + rows.join("\n"), path.endsWith(".csv") ? path : `${workbook.title || "sheet"}.csv`, "text/csv;charset=utf-8");
}

export async function readDeck(path: string): Promise<LiteDeck> {
  if (isTauri()) return invoke<LiteDeck>("read_deck", { path });
  throw new Error("浏览器预览模式不支持直接读取本地 .pptx，请使用桌面客户端");
}

export async function writeDeck(path: string, deck: LiteDeck): Promise<void> {
  if (isTauri()) return invoke("write_deck", { path, deck });
  downloadBlob(JSON.stringify(deck, null, 2), `${deck.title || "slides"}.slides.json`, "application/json;charset=utf-8");
}

export async function setWindowFullscreen(fullscreen: boolean): Promise<void> {
  if (isTauri()) { try { await getCurrentWindow().setFullscreen(fullscreen); } catch { /* ignore */ } return; }
  try {
    if (fullscreen && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    else if (!fullscreen && document.fullscreenElement) await document.exitFullscreen();
  } catch { /* ignore */ }
}

export async function getSettings(): Promise<AppSettings> {
  if (isTauri()) return invoke<AppSettings>("get_settings");
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null") as Partial<AppSettings> | null;
    if (parsed) return { ...defaultSettings(), ...parsed, ai: { ...DEFAULT_AI_CONFIG, ...(parsed.ai ?? {}) } };
  } catch { /* ignore */ }
  return defaultSettings();
}

export async function updateSettings(settings: AppSettings): Promise<void> {
  if (isTauri()) return invoke("update_settings", { settings });
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  window.dispatchEvent(new CustomEvent("clearoffice-settings", { detail: settings }));
}

export function onSettingsUpdated(cb: (settings: AppSettings) => void): () => void {
  if (isTauri()) return tauriListen<AppSettings>("settings-updated", cb);
  const onS = (e: StorageEvent) => { if (e.key === SETTINGS_KEY && e.newValue) try { cb(JSON.parse(e.newValue)); } catch { /* ignore */ } };
  const onC = (e: Event) => cb((e as CustomEvent<AppSettings>).detail);
  window.addEventListener("storage", onS);
  window.addEventListener("clearoffice-settings", onC);
  return () => { window.removeEventListener("storage", onS); window.removeEventListener("clearoffice-settings", onC); };
}

export const probeLocalServers = async (customLocalUrl?: string): Promise<LocalServerProbeSnapshot> =>
  isTauri() ? invoke("ai_probe_local_servers", { customLocalUrl: customLocalUrl?.trim() || null }) : { ollamaOnline: false, lmStudioOnline: false, models: [] };

export const probeLocalAgents = async (): Promise<DiscoveredLocalAgent[]> =>
  isTauri() ? invoke("ai_probe_local_agents") : [];

export const fetchAntigravityModels = async (customBinaryPath?: string): Promise<LocalAgentModelOption[]> => {
  if (!isTauri()) throw new Error("仅桌面客户端支持拉取本机 CLI 模型");
  return invoke("ai_fetch_antigravity_models", { customBinaryPath: customBinaryPath?.trim() || null });
};

export async function fetchRemoteModels(baseUrl: string, apiKey: string): Promise<string[]> {
  if (isTauri()) return invoke("ai_fetch_remote_models", { baseUrl, apiKey });
  const res = await fetch(`${baseUrl.trim().replace(/\/+$/, "")}/models`, { headers: { Authorization: `Bearer ${apiKey.trim()}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return ((await res.json()).data ?? []).map((x: { id: string }) => x.id).filter(Boolean);
}

const MOCK_SYSTEM_STATUS: SystemSetupStatus = {
  platform: "macos", isInApplications: true, applicationsInstalled: true,
  currentAppPath: "/Applications/ClearOffice.app", version: "0.1.0",
  handlers: [
    { ext: "docx", uti: "org.openxmlformats.wordprocessingml.document", label: "Word 文档", isDefault: true, currentAppName: "ClearOffice" },
    { ext: "xlsx", uti: "org.openxmlformats.spreadsheetml.sheet", label: "Excel 表格", isDefault: true, currentAppName: "ClearOffice" },
    { ext: "pptx", uti: "org.openxmlformats.presentationml.presentation", label: "PPT 演示", isDefault: true, currentAppName: "ClearOffice" },
    { ext: "csv", uti: "public.comma-separated-values-text", label: "CSV 数据表", isDefault: true, currentAppName: "ClearOffice" },
    { ext: "md", uti: "net.daringfireball.markdown", label: "Markdown 文档", isDefault: false, currentAppName: "Xcode" },
  ],
};

export const getSystemSetupStatus = async (): Promise<SystemSetupStatus> =>
  isTauri() ? invoke("get_system_setup_status") : MOCK_SYSTEM_STATUS;

export const installToApplications = async (): Promise<SystemSetupStatus> =>
  isTauri() ? invoke("install_to_applications") : MOCK_SYSTEM_STATUS;

export async function setDefaultFileHandlers(extensions: string[]): Promise<SystemSetupStatus> {
  if (isTauri()) return invoke("set_default_file_handlers", { extensions });
  return { ...MOCK_SYSTEM_STATUS, handlers: MOCK_SYSTEM_STATUS.handlers.map((h) => extensions.includes(h.ext) ? { ...h, isDefault: true, currentAppName: "ClearOffice" } : h) };
}

export const revealInApplications = async () => { if (isTauri()) await invoke("reveal_in_applications"); };

export async function runAiDiagnostic(config: AiConfig, onPreview?: (text: string) => void): Promise<AiDiagnosticResult> {
  if (!isTauri()) throw new Error("请在桌面客户端中运行诊断测试");
  const unlisten = onPreview ? tauriListen<string>("ai-diagnostic-preview", onPreview) : undefined;
  try { return await invoke<AiDiagnosticResult>("ai_run_diagnostic", { config }); } finally { unlisten?.(); }
}

export interface StreamCallbacks { onDelta: (chunk: string) => void; onDone: () => void; onError: (message: string) => void; }

export function streamAiChat(
  config: AiConfig,
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
  callbacks: StreamCallbacks
): { cancel: () => void } {
  const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (isTauri()) {
    let finished = false;
    const cleanup = () => { if (finished) return; finished = true; unlisten(); invoke("ai_cleanup_stream", { requestId }).catch(() => {}); };
    const unlisten = tauriListen<AiStreamPayload>("ai-stream", (p) => {
      if (p.requestId !== requestId || finished) return;
      if (p.delta) callbacks.onDelta(p.delta);
      if (p.error) { cleanup(); callbacks.onError(p.error); }
      else if (p.done) { cleanup(); callbacks.onDone(); }
    });
    invoke("ai_stream_chat", { requestId, config, messages }).catch((e) => { cleanup(); callbacks.onError(String(e)); });
    return { cancel: () => { if (!finished) { invoke("ai_cancel_stream", { requestId }).catch(() => {}); cleanup(); } } };
  }

  const controller = new AbortController();
  (async () => {
    try {
      const isLocal = config.mode === "auto" || config.mode === "localServer";
      const base = (isLocal ? config.localServerBaseUrl : config.customApiBaseUrl).trim().replace(/\/+$/, "");
      const model = (isLocal ? config.localServerModel : config.customApiModel).trim();
      const apiKey = isLocal ? "" : config.customApiKey.trim();
      if (!base) throw new Error("请先填写接口地址");
      if (!isLocal && !apiKey) throw new Error("请先配置 API Key");
      const resp = await fetch(base.endsWith("/chat/completions") ? base : `${base}/chat/completions`, {
        method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model, messages, temperature: config.temperature, stream: true }),
      });
      if (!resp.ok || !resp.body) throw new Error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 180)}`);
      const reader = resp.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        for (let i; (i = buf.indexOf("\n")) !== -1;) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try { const d = JSON.parse(data).choices?.[0]?.delta?.content; if (d) callbacks.onDelta(d); } catch { /* partial */ }
        }
      }
      callbacks.onDone();
    } catch (err) {
      if ((err as Error).name !== "AbortError") callbacks.onError((err as Error).message || String(err));
    }
  })();
  return { cancel: () => controller.abort() };
}
