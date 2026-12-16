export type AiProviderMode = "auto" | "localServer" | "localAgent" | "customAPI";
export type LocalCLIAgentKind = "claudeCode" | "codex" | "antigravity" | "openCode" | "geminiCLI" | "custom";

export interface AiConfig {
  mode: AiProviderMode;
  localServerBaseUrl: string;
  localServerModel: string;
  localAgentKind: LocalCLIAgentKind;
  localAgentModel: string;
  localAgentCustomBinaryPath: string;
  localAgentCustomCommand: string;
  customApiBaseUrl: string;
  customApiModel: string;
  customApiKey: string;
  temperature: number;
}

export interface DiscoveredLocalModel {
  engine: "ollama" | "lmStudio" | "customLocal";
  modelId: string;
  baseUrl: string;
  sizeBytes?: number;
  isLoadedInMemory: boolean;
}
export interface LocalServerProbeSnapshot { ollamaOnline: boolean; lmStudioOnline: boolean; models: DiscoveredLocalModel[]; }
export interface DiscoveredLocalAgent { kind: LocalCLIAgentKind; executablePath: string; version?: string; }
export interface LocalAgentModelOption { modelId: string; displayName: string; }
export interface AiDiagnosticResult { providerLabel: string; modelName: string; firstTokenSeconds: number; totalSeconds: number; tokensPerSecond: number; samplePreview: string; }
export interface CustomApiPreset { id: string; label: string; baseUrl: string; defaultModel: string; suggestedModels: string[]; keyPlaceholder: string; }
export interface LocalAgentMeta { kind: LocalCLIAgentKind; name: string; binary: string; modelPlaceholder: string; suggestedModels: string[]; }
export interface AiChatMessage { id: string; role: "user" | "assistant"; content: string; createdAt: number; }
export interface AiStreamPayload { requestId: string; delta?: string; done?: boolean; error?: string; }

export const CUSTOM_API_PRESETS: CustomApiPreset[] = [
  { id: "openAI", label: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4.1-mini", suggestedModels: ["gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o-mini", "gpt-5-mini"], keyPlaceholder: "sk-..." },
  { id: "claude", label: "Claude", baseUrl: "https://api.anthropic.com/v1", defaultModel: "claude-haiku-4-5", suggestedModels: ["claude-haiku-4-5", "claude-sonnet-4-5", "claude-3-5-haiku-latest"], keyPlaceholder: "sk-ant-..." },
  { id: "gemini", label: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", defaultModel: "gemini-2.5-flash", suggestedModels: ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"], keyPlaceholder: "AIza..." },
  { id: "deepSeek", label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", suggestedModels: ["deepseek-chat", "deepseek-reasoner"], keyPlaceholder: "sk-..." },
  { id: "openRouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", defaultModel: "google/gemini-2.5-flash", suggestedModels: ["google/gemini-2.5-flash", "anthropic/claude-haiku-4.5", "openai/gpt-4.1-mini", "deepseek/deepseek-chat-v3-0324"], keyPlaceholder: "sk-or-v1-..." },
];

export const LOCAL_AGENTS: LocalAgentMeta[] = [
  { kind: "claudeCode", name: "Claude Code", binary: "claude", modelPlaceholder: "默认（可选 haiku / sonnet / opus）", suggestedModels: ["haiku", "sonnet", "opus"] },
  { kind: "codex", name: "Codex", binary: "codex", modelPlaceholder: "默认", suggestedModels: [] },
  { kind: "antigravity", name: "Antigravity", binary: "agy", modelPlaceholder: "默认（可点右侧拉取）", suggestedModels: [] },
  { kind: "openCode", name: "OpenCode", binary: "opencode", modelPlaceholder: "默认（如 anthropic/claude-sonnet-4-5）", suggestedModels: [] },
  { kind: "geminiCLI", name: "Gemini CLI", binary: "gemini", modelPlaceholder: "默认（如 gemini-2.5-flash）", suggestedModels: ["gemini-2.5-flash", "gemini-2.5-pro"] },
  { kind: "custom", name: "自定义 CLI", binary: "agent", modelPlaceholder: "可选 {model}", suggestedModels: [] },
];

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
export const DEFAULT_LMSTUDIO_URL = "http://127.0.0.1:1234";

export const DEFAULT_AI_CONFIG: AiConfig = {
  mode: "auto", localServerBaseUrl: DEFAULT_OLLAMA_URL, localServerModel: "",
  localAgentKind: "claudeCode", localAgentModel: "", localAgentCustomBinaryPath: "", localAgentCustomCommand: "",
  customApiBaseUrl: "https://api.deepseek.com/v1", customApiModel: "deepseek-chat", customApiKey: "", temperature: 0.4,
};

export function matchCustomPreset(baseUrl: string): CustomApiPreset | null {
  try {
    const h = new URL(baseUrl.trim().toLowerCase()).host;
    return CUSTOM_API_PRESETS.find((p) => { const ph = new URL(p.baseUrl).host; return h === ph || h.endsWith(`.${ph}`); }) ?? null;
  } catch { return null; }
}

export function detectWireProtocolLabel(baseUrl: string): { label: string; isAnthropic: boolean } {
  const l = baseUrl.trim().toLowerCase();
  const isAnthropic = l.includes("anthropic.com") || l.replace(/\/+$/, "").endsWith("/messages");
  return { label: isAnthropic ? "Anthropic 原生" : "OpenAI 兼容", isAnthropic };
}

export function detectLocalScope(baseUrl: string): { label: string; kind: "local" | "lan" | "invalid" } {
  const t = baseUrl.trim();
  if (!t) return { label: "本机", kind: "local" };
  try {
    const h = new URL(t).hostname.toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]" ? { label: "本机", kind: "local" } : { label: "局域网", kind: "lan" };
  } catch { return { label: "无效", kind: "invalid" }; }
}

export function formatActiveAiSummary(ai: AiConfig): { label: string; ready: boolean } {
  if (ai.mode === "auto") return { label: ai.localServerModel || "自动本地", ready: true };
  if (ai.mode === "localServer") return { label: ai.localServerModel || (ai.localServerBaseUrl.includes(":1234") ? "LM Studio" : "Ollama"), ready: true };
  if (ai.mode === "localAgent") {
    const name = LOCAL_AGENTS.find((a) => a.kind === ai.localAgentKind)?.name ?? "本地 Agent";
    return { label: ai.localAgentModel ? `${name} · ${ai.localAgentModel}` : name, ready: ai.localAgentKind !== "custom" || Boolean(ai.localAgentCustomCommand.trim()) };
  }
  return { label: ai.customApiModel || "自定义 API", ready: Boolean(ai.customApiKey.trim() && ai.customApiBaseUrl.trim()) };
}

export const formatBytes = (bytes?: number) =>
  !bytes || bytes <= 0 ? null : bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)}G` : `${Math.round(bytes / 1048576)}M`;
