import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button, IconButton } from "@mason-ui/react/button";
import { Surface } from "@mason-ui/react/surface";
import { Input, NativeSelect } from "@mason-ui/react/field";
import { SegmentedControl } from "@mason-ui/react/navigation";
import { Badge, Spinner, StatusBeacon } from "@mason-ui/react/feedback";
import { masonEaseOut } from "@mason-ui/react/motion";
import { AlertTriangle, ArrowDownCircle, ArrowRight, Check, CheckCircle2, Eye, EyeOff, Globe, RefreshCw, Server, ShieldCheck, Sparkles, Terminal, Trash2, Zap } from "lucide-react";
import {
  CUSTOM_API_PRESETS, DEFAULT_LMSTUDIO_URL, DEFAULT_OLLAMA_URL, LOCAL_AGENTS,
  detectLocalScope, detectWireProtocolLabel, formatActiveAiSummary, formatBytes, matchCustomPreset,
  type AiConfig, type AiDiagnosticResult, type AiProviderMode, type DiscoveredLocalAgent, type LocalAgentModelOption, type LocalServerProbeSnapshot,
} from "@/types/ai";
import { fetchAntigravityModels, fetchRemoteModels, probeLocalAgents, probeLocalServers, runAiDiagnostic } from "@/bridge/tauri";

const MODES: Array<{ id: AiProviderMode; label: string; icon: typeof Sparkles }> = [
  { id: "auto", label: "自动本地", icon: Sparkles },
  { id: "localServer", label: "本地服务", icon: Server },
  { id: "localAgent", label: "本地 Agent", icon: Terminal },
  { id: "customAPI", label: "自定义 API", icon: Globe },
];

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-center gap-2">
    <label className="w-14 text-[11.5px] text-mason-muted shrink-0">{label}</label>
    {children}
  </div>
);

const Pill = ({ label, active, onlineDot, onClick }: { label: string; active: boolean; onlineDot?: boolean; onClick: () => void }) => (
  <Button variant={active ? "primary" : "secondary"} size="sm" onPress={onClick} className="h-[26px] px-2 text-[11px] shrink-0">
    {onlineDot !== undefined && <span className={`w-1.5 h-1.5 rounded-full ${onlineDot ? "bg-mason-emerald" : "bg-mason-muted/40"}`} />}
    {label}
  </Button>
);

export function AiEngineCard({ activeAi, onApplyAi }: { activeAi: AiConfig; onApplyAi: (nextAi: AiConfig) => Promise<void> | void }) {
  const [draft, setDraft] = useState<AiConfig>(activeAi);
  const [keyDraft, setKeyDraft] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [showBinOverride, setShowBinOverride] = useState(false);
  const [localSnap, setLocalSnap] = useState<LocalServerProbeSnapshot>({ ollamaOnline: false, lmStudioOnline: false, models: [] });
  const [agents, setAgents] = useState<DiscoveredLocalAgent[]>([]);
  const [agyModels, setAgyModels] = useState<LocalAgentModelOption[]>([]);
  const [remoteModels, setRemoteModels] = useState<{ url: string; list: string[] }>({ url: "", list: [] });
  const [busy, setBusy] = useState<{ local?: boolean; agents?: boolean; agy?: boolean; remote?: boolean; diag?: boolean }>({});
  const [err, setErr] = useState<{ agy?: string; remote?: string; diag?: string }>({});
  const [diag, setDiag] = useState<{ preview: string; res: AiDiagnosticResult | null }>({ preview: "", res: null });
  const [confirmed, setConfirmed] = useState(false);

  const scanLocal = useCallback(async (extraUrl?: string) => {
    setBusy((b) => ({ ...b, local: true }));
    try { setLocalSnap(await probeLocalServers(extraUrl)); } finally { setBusy((b) => ({ ...b, local: false })); }
  }, []);

  const scanAgents = useCallback(async () => {
    setBusy((b) => ({ ...b, agents: true }));
    try { setAgents(await probeLocalAgents()); } finally { setBusy((b) => ({ ...b, agents: false })); }
  }, []);

  useEffect(() => setDraft(activeAi), [activeAi]);
  useEffect(() => { scanLocal(activeAi.localServerBaseUrl); scanAgents(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const hasPendingKey = keyDraft.trim().length > 0;
  const hasStoredKey = draft.customApiKey.trim().length > 0;
  const effectiveDraft = useMemo<AiConfig>(() => ({ ...draft, customApiKey: hasPendingKey ? keyDraft.trim() : draft.customApiKey }), [draft, keyDraft, hasPendingKey]);
  const isViewingActive = draft.mode === activeAi.mode;

  const hasPendingChanges = !isViewingActive || (
    draft.mode === "auto" || draft.mode === "localServer"
      ? draft.localServerBaseUrl !== activeAi.localServerBaseUrl || draft.localServerModel !== activeAi.localServerModel
      : draft.mode === "localAgent"
      ? draft.localAgentKind !== activeAi.localAgentKind || draft.localAgentModel !== activeAi.localAgentModel || draft.localAgentCustomBinaryPath !== activeAi.localAgentCustomBinaryPath || draft.localAgentCustomCommand !== activeAi.localAgentCustomCommand
      : draft.customApiBaseUrl !== activeAi.customApiBaseUrl || draft.customApiModel !== activeAi.customApiModel || draft.customApiKey !== activeAi.customApiKey || hasPendingKey
  );

  const activeSummary = formatActiveAiSummary(activeAi);
  const activePreset = matchCustomPreset(draft.customApiBaseUrl);
  const wireProto = detectWireProtocolLabel(draft.customApiBaseUrl);
  const localScope = detectLocalScope(draft.localServerBaseUrl);
  const ollamaModels = localSnap.models.filter((m) => m.engine === "ollama");
  const lmModels = localSnap.models.filter((m) => m.engine === "lmStudio");
  const selMeta = LOCAL_AGENTS.find((a) => a.kind === draft.localAgentKind) ?? LOCAL_AGENTS[0];
  const selDisc = agents.find((a) => a.kind === draft.localAgentKind);

  const confirm = async (override?: AiConfig) => {
    const next = override ?? effectiveDraft;
    await onApplyAi(next);
    setDraft(next);
    setKeyDraft("");
    setShowKey(false);
    setConfirmed(true);
    window.setTimeout(() => setConfirmed(false), 1800);
  };

  const renderModelRibbon = (includeAutoHot: boolean) => (
    <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
      {includeAutoHot && (
        <Button variant={!draft.localServerModel.trim() ? "primary" : "secondary"} size="sm" onPress={() => setDraft((p) => ({ ...p, localServerBaseUrl: "", localServerModel: "" }))} className="h-7 px-2.5 text-[11px] shrink-0">
          <Zap className="w-3 h-3" />自动热模型
        </Button>
      )}
      {localSnap.models.map((m) => {
        const active = draft.localServerModel === m.modelId || (!includeAutoHot && !draft.localServerModel && localSnap.models[0]?.modelId === m.modelId);
        const sz = formatBytes(m.sizeBytes);
        return (
          <Button key={`${m.engine}-${m.baseUrl}-${m.modelId}`} variant={active ? "primary" : "secondary"} size="sm" onPress={() => setDraft((p) => ({ ...p, localServerBaseUrl: m.baseUrl, localServerModel: m.modelId }))} className="h-7 px-2.5 text-[11px] shrink-0">
            {m.isLoadedInMemory && <Zap className="w-3 h-3 text-mason-emerald" />}
            <span>{m.modelId}</span>
            {sz && <span className="opacity-65 text-[10px]">{sz}</span>}
          </Button>
        );
      })}
    </div>
  );

  return (
    <Surface variant="plate" radius="lg" padding="none" className="overflow-hidden">
      <div className="px-4 py-3 border-b border-mason-divider flex items-center justify-between gap-3">
        <span className="text-[12.5px] font-semibold text-mason-ink">AI 引擎</span>
        <Badge tone={activeSummary.ready ? "emerald" : "amber"} dot mono className="max-w-[260px] truncate">当前：{activeSummary.label}</Badge>
      </div>

      <div className="px-3.5 py-3 border-b border-mason-divider">
        <SegmentedControl<AiProviderMode>
          value={draft.mode}
          onChange={(mode) => {
            setDraft((p) => ({
              ...p, mode,
              localAgentKind: mode === "localAgent" && p.localAgentKind !== "custom" && !agents.some((a) => a.kind === p.localAgentKind) && agents.length > 0 ? agents[0].kind : p.localAgentKind,
            }));
            setConfirmed(false);
            setDiag({ preview: "", res: null });
            setErr((e) => ({ ...e, diag: undefined }));
          }}
          fullWidth
          size="sm"
          layoutId="masonAiModeTab"
          ariaLabel="选择 AI 接入模式"
          options={MODES.map(({ id, label, icon: Icon }) => ({
            id,
            icon: <Icon className="w-3 h-3" />,
            label: (
              <span className="inline-flex items-center gap-1">
                <span>{label}</span>
                {activeAi.mode === id && <span className="w-1.5 h-1.5 rounded-full bg-mason-emerald shrink-0" />}
              </span>
            ),
          }))}
        />
      </div>

      <div className="px-3.5 py-3 overflow-x-hidden">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={draft.mode} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -3 }} transition={{ duration: 0.13, ease: masonEaseOut }} className="space-y-3">
            {draft.mode === "auto" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-medium text-mason-muted">本机服务探测</span>
                  <Button variant="secondary" size="sm" isDisabled={busy.local} onPress={() => scanLocal(draft.localServerBaseUrl)} className="h-7 px-2.5 text-[11px]">
                    <RefreshCw className={`w-3 h-3 ${busy.local ? "animate-spin" : ""}`} />刷新探测
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { title: "Ollama", on: localSnap.ollamaOnline, list: ollamaModels, port: ":11434", hot: "热加载" },
                    { title: "LM Studio", on: localSnap.lmStudioOnline, list: lmModels, port: ":1234", hot: "已载入" },
                  ].map(({ title, on, list, port, hot }) => {
                    const ready = on && list.length > 0;
                    const status = !on ? `未启动 (${port})` : !list.length ? "运行中 · 0 模型" : list.some((m) => m.isLoadedInMemory) ? `${list.length} 模型 · ${hot}` : `${list.length} 模型`;
                    return (
                      <div key={title} className={`p-2.5 rounded-mason-md mason-carved ${ready ? "border border-mason-emerald-border" : ""}`}>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11.5px] font-semibold text-mason-ink">{title}</span>
                          <StatusBeacon status={ready ? "online" : on ? "working" : "offline"} pulse={false} />
                        </div>
                        <div className={`text-[10.5px] mt-1 font-mason-mono ${ready ? "text-mason-emerald" : "text-mason-muted"}`}>{status}</div>
                      </div>
                    );
                  })}
                </div>
                {localSnap.models.length > 0 ? renderModelRibbon(true) : agents.length > 0 && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-mason-md mason-carved">
                    <div className="flex items-center gap-2 min-w-0 text-[11.5px] text-mason-ink">
                      <Terminal className="w-3.5 h-3.5 text-mason-lavender shrink-0" />
                      <span className="truncate">已发现本机 Agent：{agents.slice(0, 3).map((a) => LOCAL_AGENTS.find((m) => m.kind === a.kind)?.name ?? a.kind).join(" · ")}</span>
                    </div>
                    <Button variant="secondary" size="sm" onPress={() => { const n: AiConfig = { ...draft, mode: "localAgent", localAgentKind: agents[0].kind }; setDraft(n); confirm(n); }} className="h-6 px-2.5 text-[10.5px] shrink-0">
                      一键切换<ArrowRight className="w-3 h-3" />
                    </Button>
                  </div>
                )}
              </>
            )}

            {draft.mode === "localServer" && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Pill label="Ollama :11434" active={!draft.localServerBaseUrl.trim() || draft.localServerBaseUrl.includes(":11434")} onlineDot={localSnap.ollamaOnline} onClick={() => { setDraft((p) => ({ ...p, localServerBaseUrl: DEFAULT_OLLAMA_URL })); scanLocal(DEFAULT_OLLAMA_URL); }} />
                    <Pill label="LM Studio :1234" active={draft.localServerBaseUrl.includes(":1234")} onlineDot={localSnap.lmStudioOnline} onClick={() => { setDraft((p) => ({ ...p, localServerBaseUrl: DEFAULT_LMSTUDIO_URL })); scanLocal(DEFAULT_LMSTUDIO_URL); }} />
                  </div>
                  <Button variant="secondary" size="sm" isDisabled={busy.local} onPress={() => scanLocal(draft.localServerBaseUrl)} className="h-7 px-2.5 text-[11px]">
                    <RefreshCw className={`w-3 h-3 ${busy.local ? "animate-spin" : ""}`} />刷新探测
                  </Button>
                </div>
                {localSnap.models.length > 0 && renderModelRibbon(false)}
                <div className="space-y-2">
                  <Row label="服务地址">
                    <Input size="sm" value={draft.localServerBaseUrl} onChange={(e) => setDraft((p) => ({ ...p, localServerBaseUrl: e.target.value }))} placeholder={DEFAULT_OLLAMA_URL} className="flex-1 font-mason-mono text-[11.5px]" />
                    <Badge tone={localScope.kind === "local" ? "emerald" : localScope.kind === "lan" ? "lavender" : "amber"} className="shrink-0">{localScope.label}</Badge>
                  </Row>
                  <Row label="模型名称">
                    <Input size="sm" value={draft.localServerModel} onChange={(e) => setDraft((p) => ({ ...p, localServerModel: e.target.value }))} placeholder="留空自动选热模型" className="flex-1 font-mason-mono text-[11.5px]" />
                    {localSnap.models.length > 0 && (
                      <NativeSelect size="sm" value={draft.localServerModel} onChange={(e) => { const id = e.target.value; const f = localSnap.models.find((m) => m.modelId === id); setDraft((p) => ({ ...p, localServerModel: id, localServerBaseUrl: f?.baseUrl ?? p.localServerBaseUrl })); }} className="w-[132px] shrink-0">
                        <option value="">自动热模型</option>
                        {localSnap.models.map((m) => <option key={`${m.baseUrl}-${m.modelId}`} value={m.modelId}>{m.isLoadedInMemory ? "⚡ " : ""}{m.modelId}</option>)}
                      </NativeSelect>
                    )}
                  </Row>
                </div>
              </>
            )}

            {draft.mode === "localAgent" && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-medium text-mason-muted">本机 CLI（免填 API Key）</span>
                  <Button variant="secondary" size="sm" isDisabled={busy.agents} onPress={scanAgents} className="h-7 px-2.5 text-[11px]">
                    <RefreshCw className={`w-3 h-3 ${busy.agents ? "animate-spin" : ""}`} />刷新探测
                  </Button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {LOCAL_AGENTS.map((meta) => {
                    const disc = agents.find((a) => a.kind === meta.kind);
                    const isCustomReady = meta.kind === "custom" && draft.localAgentCustomCommand.trim().length > 0;
                    const installed = Boolean(disc) || isCustomReady;
                    const isLive = activeAi.mode === "localAgent" && activeAi.localAgentKind === meta.kind;
                    const status = meta.kind === "custom" ? (isCustomReady ? "已配置" : "任意 CLI") : disc ? (disc.version ? `${disc.version} · 就绪` : "就绪") : "未安装";
                    return (
                      <button
                        key={meta.kind}
                        type="button"
                        onClick={() => { setDraft((p) => (p.localAgentKind === meta.kind ? p : { ...p, localAgentKind: meta.kind, localAgentModel: "", localAgentCustomBinaryPath: "" })); setShowBinOverride(false); setConfirmed(false); }}
                        className={`p-2.5 rounded-mason-md text-left cursor-pointer transition-all ${draft.localAgentKind === meta.kind ? "mason-extruded mason-selected-surface" : "mason-carved opacity-85 hover:opacity-100"}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11.5px] font-semibold text-mason-ink truncate">{meta.name}</span>
                          {isLive ? <CheckCircle2 className="w-3.5 h-3.5 text-mason-emerald shrink-0" /> : <StatusBeacon status={installed ? "online" : "offline"} pulse={false} className="shrink-0" />}
                        </div>
                        <div className={`text-[10px] mt-1 font-mason-mono truncate ${installed ? "text-mason-emerald" : "text-mason-muted"}`}>{status}</div>
                      </button>
                    );
                  })}
                </div>
                {draft.localAgentKind === "custom" ? (
                  <div className="space-y-2">
                    <Row label="命令模板"><Input size="sm" value={draft.localAgentCustomCommand} onChange={(e) => setDraft((p) => ({ ...p, localAgentCustomCommand: e.target.value }))} placeholder="cursor-agent -p {prompt}" className="flex-1 font-mason-mono text-[11.5px]" /></Row>
                    <Row label="模型名称"><Input size="sm" value={draft.localAgentModel} onChange={(e) => setDraft((p) => ({ ...p, localAgentModel: e.target.value }))} placeholder="{model}" className="flex-1 font-mason-mono text-[11.5px]" /></Row>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selDisc && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-mason-sm mason-carved text-[10.5px]">
                        <span className="inline-flex items-center gap-1.5 font-mason-mono text-mason-muted truncate"><CheckCircle2 className="w-3 h-3 text-mason-emerald shrink-0" /><span className="truncate">{selDisc.executablePath}</span></span>
                        <button type="button" onClick={() => setShowBinOverride((v) => !v)} className="text-mason-muted hover:text-mason-ink shrink-0 cursor-pointer">{showBinOverride ? "收起" : "路径"}</button>
                      </div>
                    )}
                    <Row label="模型覆盖">
                      <Input size="sm" value={draft.localAgentModel} onChange={(e) => setDraft((p) => ({ ...p, localAgentModel: e.target.value }))} placeholder={selMeta.modelPlaceholder} className="flex-1 font-mason-mono text-[11.5px]" />
                      {(selMeta.suggestedModels.length > 0 || (draft.localAgentKind === "antigravity" && agyModels.length > 0)) && (
                        <NativeSelect size="sm" value={draft.localAgentModel} onChange={(e) => setDraft((p) => ({ ...p, localAgentModel: e.target.value }))} className="w-[126px] shrink-0">
                          <option value="">默认</option>
                          {selMeta.suggestedModels.map((m) => <option key={m} value={m}>{m}</option>)}
                          {draft.localAgentKind === "antigravity" && agyModels.map((m) => <option key={m.modelId} value={m.modelId}>{m.displayName}</option>)}
                        </NativeSelect>
                      )}
                      {draft.localAgentKind === "antigravity" && (
                        <Button variant="secondary" size="sm" isPending={busy.agy} isDisabled={!selDisc} onPress={async () => {
                          setBusy((b) => ({ ...b, agy: true })); setErr((e) => ({ ...e, agy: undefined }));
                          try { setAgyModels(await fetchAntigravityModels(draft.localAgentCustomBinaryPath)); } catch (e) { setErr((x) => ({ ...x, agy: e instanceof Error ? e.message : String(e) })); } finally { setBusy((b) => ({ ...b, agy: false })); }
                        }} className="shrink-0">
                          {!busy.agy && <ArrowDownCircle className="w-3 h-3" />}拉取
                        </Button>
                      )}
                    </Row>
                    {err.agy && draft.localAgentKind === "antigravity" && <p className="text-[10.5px] text-mason-amber pl-16">{err.agy}</p>}
                    {(!selDisc || showBinOverride || draft.localAgentCustomBinaryPath.trim()) && (
                      <Row label="程序路径"><Input size="sm" value={draft.localAgentCustomBinaryPath} onChange={(e) => setDraft((p) => ({ ...p, localAgentCustomBinaryPath: e.target.value }))} placeholder={`/opt/homebrew/bin/${selMeta.binary}`} className="flex-1 font-mason-mono text-[11.5px]" /></Row>
                    )}
                  </div>
                )}
              </>
            )}

            {draft.mode === "customAPI" && (
              <>
                <div className="flex items-start gap-2">
                  <span className="w-14 text-[11.5px] text-mason-muted shrink-0 leading-[26px]">服务商</span>
                  <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0">
                    {CUSTOM_API_PRESETS.map((p) => (
                      <Pill key={p.id} label={p.label} active={activePreset?.id === p.id} onClick={() => { setDraft((d) => ({ ...d, customApiBaseUrl: p.baseUrl, customApiModel: p.defaultModel })); setErr((e) => ({ ...e, remote: undefined })); }} />
                    ))}
                    <Pill label="自定义" active={activePreset === null} onClick={() => activePreset && setDraft((d) => ({ ...d, customApiBaseUrl: "", customApiModel: "" }))} />
                  </div>
                </div>
                <Row label="Base URL">
                  <Input size="sm" value={draft.customApiBaseUrl} onChange={(e) => setDraft((p) => ({ ...p, customApiBaseUrl: e.target.value }))} placeholder="https://api.openai.com/v1" className="flex-1 font-mason-mono text-[11.5px]" />
                  <Badge tone={wireProto.isAnthropic ? "lavender" : "neutral"} className="shrink-0">{wireProto.label}</Badge>
                </Row>
                <div className="space-y-1">
                  <Row label="模型名称">
                    <Input size="sm" value={draft.customApiModel} onChange={(e) => setDraft((p) => ({ ...p, customApiModel: e.target.value }))} placeholder={activePreset?.defaultModel ?? "gpt-4.1-mini"} className="flex-1 font-mason-mono text-[11.5px]" />
                    <NativeSelect size="sm" value={draft.customApiModel} onChange={(e) => setDraft((p) => ({ ...p, customApiModel: e.target.value }))} className="w-[116px] shrink-0">
                      <option value={draft.customApiModel}>选择</option>
                      <optgroup label="推荐模型">{(activePreset?.suggestedModels ?? CUSTOM_API_PRESETS[0].suggestedModels).map((m) => <option key={m} value={m}>{m}</option>)}</optgroup>
                      {remoteModels.list.length > 0 && remoteModels.url === draft.customApiBaseUrl.trim().toLowerCase() && (
                        <optgroup label={`接口拉取 (${remoteModels.list.length})`}>{remoteModels.list.slice(0, 60).map((m) => <option key={`r-${m}`} value={m}>{m}</option>)}</optgroup>
                      )}
                    </NativeSelect>
                    <Button variant="secondary" size="sm" isPending={busy.remote} isDisabled={!hasStoredKey && !hasPendingKey} onPress={async () => {
                      const key = effectiveDraft.customApiKey.trim();
                      if (!key) return setErr((e) => ({ ...e, remote: "请先填写 API Key" }));
                      setBusy((b) => ({ ...b, remote: true })); setErr((e) => ({ ...e, remote: undefined }));
                      try {
                        const list = await fetchRemoteModels(draft.customApiBaseUrl, key);
                        setRemoteModels({ url: draft.customApiBaseUrl.trim().toLowerCase(), list });
                        if (hasPendingKey) { setDraft((p) => ({ ...p, customApiKey: key })); setKeyDraft(""); }
                      } catch (e) { setErr((x) => ({ ...x, remote: e instanceof Error ? e.message : String(e) })); }
                      finally { setBusy((b) => ({ ...b, remote: false })); }
                    }} className="shrink-0">
                      {!busy.remote && <ArrowDownCircle className="w-3 h-3" />}拉取
                    </Button>
                  </Row>
                  {err.remote && <p className="text-[10.5px] text-mason-amber pl-16">{err.remote}</p>}
                </div>
                <Row label="API Key">
                  <div className="relative flex-1">
                    <Input
                      size="sm"
                      type={showKey ? "text" : "password"}
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      placeholder={hasStoredKey ? "已保存 · 粘贴替换" : activePreset?.keyPlaceholder ?? "sk-..."}
                      className="w-full font-mason-mono text-[11.5px]"
                      trailingIcon={keyDraft ? <button type="button" onClick={() => setShowKey((s) => !s)} className="text-mason-muted hover:text-mason-ink cursor-pointer" aria-label="显示或隐藏 Key">{showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}</button> : undefined}
                    />
                  </div>
                  {hasStoredKey && !hasPendingKey && (
                    <>
                      <Badge tone="emerald" icon={<ShieldCheck className="w-3 h-3" />}>已保存</Badge>
                      <IconButton label="清除 Key" variant="secondary" size="sm" onPress={() => setDraft((p) => ({ ...p, customApiKey: "" }))}><Trash2 className="w-3 h-3" /></IconButton>
                    </>
                  )}
                </Row>
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="px-3.5 py-2.5 border-t border-mason-divider space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] min-w-0">
            <StatusBeacon
              status={!isViewingActive ? "working" : hasPendingChanges ? "thinking" : "online"}
              pulse={false}
              label={
                <span className={confirmed && !hasPendingChanges ? "text-mason-emerald font-medium" : "text-mason-muted truncate"}>
                  {!isViewingActive ? `未生效 · 当前：${MODES.find((m) => m.id === activeAi.mode)?.label}` : hasPendingChanges ? "配置已修改" : confirmed ? "已生效" : `使用中 · ${MODES.find((m) => m.id === activeAi.mode)?.label}`}
                </span>
              }
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="secondary" size="sm" isPending={busy.diag} onPress={async () => {
              setBusy((b) => ({ ...b, diag: true })); setDiag({ preview: "", res: null }); setErr((e) => ({ ...e, diag: undefined }));
              try { const res = await runAiDiagnostic(effectiveDraft, (preview) => setDiag((d) => ({ ...d, preview }))); setDiag({ preview: "", res }); }
              catch (e) { setErr((x) => ({ ...x, diag: e instanceof Error ? e.message : String(e) })); }
              finally { setBusy((b) => ({ ...b, diag: false })); }
            }}>
              {!busy.diag && <Zap className="w-3 h-3" />}测试连接
            </Button>
            {hasPendingChanges ? (
              <Button variant="primary" size="sm" onPress={() => confirm()}><Check className="w-3 h-3" />{isViewingActive ? "确认应用" : "确认使用"}</Button>
            ) : (
              <Badge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" />} className="h-mason-sm px-2.5">已启用</Badge>
            )}
          </div>
        </div>
        {busy.diag && <div className="flex items-center gap-2 px-3 py-2 rounded-mason-sm mason-carved text-[11.5px] text-mason-ink"><Spinner size="sm" /><span className="truncate">{diag.preview || "连接中…"}</span></div>}
        {!busy.diag && diag.res && (
          <div className="px-3 py-2 rounded-mason-sm mason-carved border border-mason-emerald-border space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-mason-ink truncate"><CheckCircle2 className="w-3.5 h-3.5 text-mason-emerald shrink-0" />{diag.res.providerLabel} · {diag.res.modelName}</span>
              <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                <Badge tone="emerald" mono>首字 {diag.res.firstTokenSeconds.toFixed(2)}s</Badge>
                <Badge tone="neutral" mono>~{Math.round(diag.res.tokensPerSecond)} tok/s</Badge>
              </div>
            </div>
            <p className="text-[11px] text-mason-muted line-clamp-2">{diag.res.samplePreview}</p>
          </div>
        )}
        {!busy.diag && err.diag && (
          <div className="flex items-start gap-2 px-3 py-2 rounded-mason-sm mason-carved border border-mason-amber-border text-[11px] text-mason-ink">
            <AlertTriangle className="w-3.5 h-3.5 text-mason-amber shrink-0 mt-0.5" /><span className="break-all">{err.diag}</span>
          </div>
        )}
      </div>
    </Surface>
  );
}
