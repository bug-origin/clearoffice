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
import type { AppSettings, ConvertResult, DocKind, OpenWindowRequest, SettingsSection, SystemSetupStatus } from "@/types/app";
import type { LiteDoc } from "@/types/document";
import type { LiteWorkbook } from "@/types/sheet";
import type { LiteDeck } from "@/types/slides";
import { ALL_CONVERTIBLE_SOURCE_EXTS, CONVERT_FORMAT_META, type ConvertFormatId } from "@/utils/convert";
import { getActiveLang, normalizeLanguage, tr } from "@/i18n";

const SETTINGS_KEY = "clearoffice.settings.v1";

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const defaultSettings = (): AppSettings => ({
  theme: "system",
  language: "en",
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

function getOpenFilters(kind: DocKind | "any"): Array<{ name: string; extensions: string[] }> {
  const lang = getActiveLang();
  const map: Record<DocKind | "any", Array<{ name: string; extensions: string[] }>> = {
    word: [{ name: tr(lang, "format.docFiles"), extensions: ["docx", "md", "txt"] }],
    sheet: [{ name: tr(lang, "format.sheetFiles"), extensions: ["xlsx", "csv", "tsv"] }],
    slides: [{ name: tr(lang, "format.slidesFiles"), extensions: ["pptx"] }],
    any: [
      { name: tr(lang, "format.allSupported"), extensions: ["docx", "xlsx", "pptx", "csv", "tsv", "md", "txt"] },
      { name: tr(lang, "format.wordDoc"), extensions: ["docx", "md", "txt"] },
      { name: tr(lang, "format.excelSheet"), extensions: ["xlsx", "csv", "tsv"] },
      { name: tr(lang, "format.pptDeck"), extensions: ["pptx"] },
    ],
  };
  return map[kind];
}

function getSaveFilters(kind: DocKind): { ext: string; filters: Array<{ name: string; extensions: string[] }> } {
  const lang = getActiveLang();
  const map: Record<DocKind, { ext: string; filters: Array<{ name: string; extensions: string[] }> }> = {
    word: { ext: "docx", filters: [{ name: tr(lang, "format.wordDocExt"), extensions: ["docx"] }, { name: tr(lang, "format.markdownExt"), extensions: ["md"] }, { name: tr(lang, "format.plainText"), extensions: ["txt"] }] },
    sheet: { ext: "xlsx", filters: [{ name: tr(lang, "format.excelExt"), extensions: ["xlsx"] }, { name: tr(lang, "format.csvExt"), extensions: ["csv"] }, { name: tr(lang, "format.tsvExt"), extensions: ["tsv"] }] },
    slides: { ext: "pptx", filters: [{ name: tr(lang, "format.pptExt"), extensions: ["pptx"] }] },
  };
  return map[kind];
}

export async function pickOpenFile(kind: DocKind | "any" = "any"): Promise<{ path?: string; browserFile?: File } | null> {
  const filters = getOpenFilters(kind);
  if (isTauri()) {
    const selected = await dialogOpen({ multiple: false, filters });
    return !selected || Array.isArray(selected) ? null : { path: selected };
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = filters[0].extensions.map((e) => `.${e}`).join(",");
    input.onchange = () => resolve(input.files?.[0] ? { browserFile: input.files[0] } : null);
    input.click();
  });
}

export async function pickSaveFile(kind: DocKind, defaultName: string): Promise<string | null> {
  if (!isTauri()) return defaultName;
  const { ext, filters } = getSaveFilters(kind);
  const suggested = defaultName.includes(".") ? defaultName : `${defaultName}.${ext}`;
  return (await dialogSave({ defaultPath: suggested, filters })) ?? null;
}

export async function readDocument(path: string): Promise<LiteDoc> {
  if (isTauri()) return invoke<LiteDoc>("read_document", { path });
  throw new Error(tr(getActiveLang(), "bridge.desktopOnlyRead"));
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
  throw new Error(tr(getActiveLang(), "bridge.desktopOnlyRead"));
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
  throw new Error(tr(getActiveLang(), "bridge.desktopOnlyPptx"));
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
  if (isTauri()) {
    const s = await invoke<AppSettings>("get_settings");
    return { ...defaultSettings(), ...s, language: normalizeLanguage(s.language) };
  }
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null") as Partial<AppSettings> | null;
    if (parsed) return { ...defaultSettings(), ...parsed, language: normalizeLanguage(parsed.language), ai: { ...DEFAULT_AI_CONFIG, ...(parsed.ai ?? {}) } };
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
  if (!isTauri()) throw new Error(tr(getActiveLang(), "bridge.desktopOnlyCliModels"));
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
  currentAppPath: "/Applications/ClearOffice.app", version: "0.2.3",
  handlers: [
    { ext: "docx", uti: "org.openxmlformats.wordprocessingml.document", label: "Word Document", isDefault: true, currentAppName: "ClearOffice" },
    { ext: "xlsx", uti: "org.openxmlformats.spreadsheetml.sheet", label: "Excel Spreadsheet", isDefault: true, currentAppName: "ClearOffice" },
    { ext: "pptx", uti: "org.openxmlformats.presentationml.presentation", label: "PPT Presentation", isDefault: true, currentAppName: "ClearOffice" },
    { ext: "csv", uti: "public.comma-separated-values-text", label: "CSV Table", isDefault: true, currentAppName: "ClearOffice" },
    { ext: "md", uti: "net.daringfireball.markdown", label: "Markdown Document", isDefault: false, currentAppName: "Xcode" },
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
export const revealPath = async (path: string) => { if (isTauri()) await invoke("reveal_path", { path }); };
export const openPathExternally = async (path: string) => { if (isTauri()) await invoke("open_path_externally", { path }); };

export async function pickConvertFiles(): Promise<string[]> {
  if (!isTauri()) return [];
  const lang = getActiveLang();
  const selected = await dialogOpen({
    multiple: true,
    filters: [
      { name: tr(lang, "convert.filterAll"), extensions: [...ALL_CONVERTIBLE_SOURCE_EXTS] },
      { name: tr(lang, "format.wordDoc"), extensions: ["docx", "md", "markdown", "txt", "html", "htm"] },
      { name: tr(lang, "format.excelSheet"), extensions: ["xlsx", "csv", "tsv", "json"] },
      { name: tr(lang, "format.pptDeck"), extensions: ["pptx"] },
      { name: "PDF (.pdf)", extensions: ["pdf"] },
    ],
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickOutputDirectory(): Promise<string | null> {
  if (!isTauri()) return null;
  const selected = await dialogOpen({ directory: true, multiple: false });
  return !selected || Array.isArray(selected) ? null : selected;
}

export async function pickExportFile(defaultStem: string, targetExt: ConvertFormatId): Promise<string | null> {
  const meta = CONVERT_FORMAT_META[targetExt];
  const cleanStem = defaultStem.replace(/\.[^./\\]+$/, "") || "export";
  const suggested = `${cleanStem}.${meta.ext}`;
  if (!isTauri()) return suggested;
  return (await dialogSave({
    defaultPath: suggested,
    filters: [{ name: `${meta.badge} (.${meta.ext})`, extensions: [meta.ext] }],
  })) ?? null;
}

export async function convertFile(
  inputPath: string,
  targetExt: ConvertFormatId,
  outputDir?: string | null,
  overwrite = false
): Promise<ConvertResult> {
  if (!isTauri()) throw new Error(tr(getActiveLang(), "convert.desktopOnly"));
  return invoke<ConvertResult>("convert_file", {
    inputPath,
    targetExt,
    outputDir: outputDir?.trim() || null,
    overwrite,
  });
}

export async function exportDocument(doc: LiteDoc, outputPath: string): Promise<ConvertResult> {
  if (isTauri()) return invoke<ConvertResult>("export_document", { doc, outputPath });
  await writeDocument(outputPath, doc);
  return { inputPath: "", outputPath, sourceExt: "docx", targetExt: "md", outputBytes: 0, elapsedMs: 0 };
}

export async function exportWorkbook(workbook: LiteWorkbook, outputPath: string): Promise<ConvertResult> {
  if (isTauri()) return invoke<ConvertResult>("export_workbook", { workbook, outputPath });
  await writeWorkbook(outputPath, workbook);
  return { inputPath: "", outputPath, sourceExt: "xlsx", targetExt: "csv", outputBytes: 0, elapsedMs: 0 };
}

export async function exportDeck(deck: LiteDeck, outputPath: string): Promise<ConvertResult> {
  if (isTauri()) return invoke<ConvertResult>("export_deck", { deck, outputPath });
  await writeDeck(outputPath, deck);
  return { inputPath: "", outputPath, sourceExt: "pptx", targetExt: "json", outputBytes: 0, elapsedMs: 0 };
}

export async function runAiDiagnostic(config: AiConfig, onPreview?: (text: string) => void): Promise<AiDiagnosticResult> {
  if (!isTauri()) throw new Error(tr(getActiveLang(), "bridge.desktopOnlyDiag"));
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
      if (!base) throw new Error(tr(getActiveLang(), "bridge.enterBaseUrl"));
      if (!isLocal && !apiKey) throw new Error(tr(getActiveLang(), "bridge.enterApiKey"));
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
