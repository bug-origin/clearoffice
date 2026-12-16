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
  detectLocalScope, detectWireProtocolLabel, formatActiveAiSummary, formatBytes, getLocalAgentDisplayName, matchCustomPreset,
  type AiConfig, type AiDiagnosticResult, type AiProviderMode, type DiscoveredLocalAgent, type LocalAgentModelOption, type LocalServerProbeSnapshot,
} from "@/types/ai";
import { fetchAntigravityModels, fetchRemoteModels, probeLocalAgents, probeLocalServers, runAiDiagnostic } from "@/bridge/tauri";
import { useI18n, type MessageKey } from "@/i18n";

const MODES: Array<{ id: AiProviderMode; labelKey: MessageKey; icon: typeof Sparkles }> = [
  { id: "auto", labelKey: "ai.mode.auto", icon: Sparkles },
  { id: "localServer", labelKey: "ai.mode.localServer", icon: Server },
  { id: "localAgent", labelKey: "ai.mode.localAgent", icon: Terminal },
  { id: "customAPI", labelKey: "ai.mode.customAPI", icon: Globe },
];

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-center gap-2">
    <label className="w-16 text-[11.5px] text-mason-muted shrink-0">{label}</label>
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
  const { lang, t } = useI18n();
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

  const activeSummary = formatActiveAiSummary(activeAi, lang);
  const activePreset = matchCustomPreset(draft.customApiBaseUrl);
  const wireProto = detectWireProtocolLabel(draft.customApiBaseUrl, lang);
  const localScope = detectLocalScope(draft.localServerBaseUrl, lang);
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
          <Zap className="w-3 h-3" />{t("ai.autoHotModel")}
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
        <span className="text-[12.5px] font-semibold text-mason-ink">{t("ai.engineTitle")}</span>
        <Badge tone={activeSummary.ready ? "emerald" : "amber"} dot mono className="max-w-[260px] truncate">{t("ai.currentPrefix", { label: activeSummary.label })}</Badge>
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
          ariaLabel={t("ai.modeAria")}
          options={MODES.map(({ id, labelKey, icon: Icon }) => ({
            id,
            icon: <Icon className="w-3 h-3" />,
            label: (
              <span className="inline-flex items-center gap-1">
                <span>{t(labelKey)}</span>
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
                  <span className="text-[11.5px] font-medium text-mason-muted">{t("ai.localProbe")}</span>
                  <Button variant="secondary" size="sm" isDisabled={busy.local} onPress={() => scanLocal(draft.localServerBaseUrl)} className="h-7 px-2.5 text-[11px]">
                    <RefreshCw className={`w-3 h-3 ${busy.local ? "animate-spin" : ""}`} />{t("ai.rescan")}
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { title: "Ollama", on: localSnap.ollamaOnline, list: ollamaModels, port: ":11434" },
                    { title: "LM Studio", on: localSnap.lmStudioOnline, list: lmModels, port: ":1234" },
                  ].map(({ title, on, list, port }) => {
                    const ready = on && list.length > 0;
                    const status = !on
                      ? t("ai.notRunning", { port })
                      : !list.length
                      ? t("ai.runningZeroModels")
                      : list.some((m) => m.isLoadedInMemory)
                      ? t("ai.modelsLoaded", { count: list.length })
                      : t("ai.modelsCount", { count: list.length });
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
                      <span className="truncate">{t("ai.foundLocalAgents", { list: agents.slice(0, 3).map((a) => getLocalAgentDisplayName(a.kind, lang)).join(" · ") })}</span>
                    </div>
                    <Button variant="secondary" size="sm" onPress={() => { const n: AiConfig = { ...draft, mode: "localAgent", localAgentKind: agents[0].kind }; setDraft(n); confirm(n); }} className="h-6 px-2.5 text-[10.5px] shrink-0">
                      {t("ai.switchNow")}<ArrowRight className="w-3 h-3" />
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
                    <RefreshCw className={`w-3 h-3 ${busy.local ? "animate-spin" : ""}`} />{t("ai.rescan")}
                  </Button>
                </div>
                {localSnap.models.length > 0 && renderModelRibbon(false)}
                <div className="space-y-2">
                  <Row label={t("ai.serverUrl")}>
                    <Input size="sm" value={draft.localServerBaseUrl} onChange={(e) => setDraft((p) => ({ ...p, localServerBaseUrl: e.target.value }))} placeholder={DEFAULT_OLLAMA_URL} className="flex-1 font-mason-mono text-[11.5px]" />
                    <Badge tone={localScope.kind === "local" ? "emerald" : localScope.kind === "lan" ? "lavender" : "amber"} className="shrink-0">{localScope.label}</Badge>
                  </Row>
                  <Row label={t("ai.modelName")}>
                    <Input size="sm" value={draft.localServerModel} onChange={(e) => setDraft((p) => ({ ...p, localServerModel: e.target.value }))} placeholder={t("ai.leaveBlankHot")} className="flex-1 font-mason-mono text-[11.5px]" />
                    {localSnap.models.length > 0 && (
                      <NativeSelect size="sm" value={draft.localServerModel} onChange={(e) => { const id = e.target.value; const f = localSnap.models.find((m) => m.modelId === id); setDraft((p) => ({ ...p, localServerModel: id, localServerBaseUrl: f?.baseUrl ?? p.localServerBaseUrl })); }} className="w-[132px] shrink-0">
                        <option value="">{t("ai.autoHotModel")}</option>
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
                  <span className="text-[11.5px] font-medium text-mason-muted">{t("ai.localCliHint")}</span>
                  <Button variant="secondary" size="sm" isDisabled={busy.agents} onPress={scanAgents} className="h-7 px-2.5 text-[11px]">
                    <RefreshCw className={`w-3 h-3 ${busy.agents ? "animate-spin" : ""}`} />{t("ai.rescan")}
                  </Button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {LOCAL_AGENTS.map((meta) => {
                    const disc = agents.find((a) => a.kind === meta.kind);
                    const isCustomReady = meta.kind === "custom" && draft.localAgentCustomCommand.trim().length > 0;
                    const installed = Boolean(disc) || isCustomReady;
                    const isLive = activeAi.mode === "localAgent" && activeAi.localAgentKind === meta.kind;
                    const status = meta.kind === "custom"
                      ? (isCustomReady ? t("ai.agent.configured") : t("ai.agent.anyCli"))
                      : disc
                      ? (disc.version ? `${disc.version} · ${t("ai.agent.ready")}` : t("ai.agent.ready"))
                      : t("ai.agent.notInstalled");
                    return (
                      <button
                        key={meta.kind}
                        type="button"
                        onClick={() => { setDraft((p) => (p.localAgentKind === meta.kind ? p : { ...p, localAgentKind: meta.kind, localAgentModel: "", localAgentCustomBinaryPath: "" })); setShowBinOverride(false); setConfirmed(false); }}
                        className={`p-2.5 rounded-mason-md text-left cursor-pointer transition-all ${draft.localAgentKind === meta.kind ? "mason-extruded mason-selected-surface" : "mason-carved opacity-85 hover:opacity-100"}`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11.5px] font-semibold text-mason-ink truncate">{getLocalAgentDisplayName(meta.kind, lang)}</span>
                          {isLive ? <CheckCircle2 className="w-3.5 h-3.5 text-mason-emerald shrink-0" /> : <StatusBeacon status={installed ? "online" : "offline"} pulse={false} className="shrink-0" />}
                        </div>
                        <div className={`text-[10px] mt-1 font-mason-mono truncate ${installed ? "text-mason-emerald" : "text-mason-muted"}`}>{status}</div>
                      </button>
                    );
                  })}
                </div>
                {draft.localAgentKind === "custom" ? (
                  <div className="space-y-2">
                    <Row label={t("ai.cmdTemplate")}><Input size="sm" value={draft.localAgentCustomCommand} onChange={(e) => setDraft((p) => ({ ...p, localAgentCustomCommand: e.target.value }))} placeholder="cursor-agent -p {prompt}" className="flex-1 font-mason-mono text-[11.5px]" /></Row>
                    <Row label={t("ai.modelName")}><Input size="sm" value={draft.localAgentModel} onChange={(e) => setDraft((p) => ({ ...p, localAgentModel: e.target.value }))} placeholder="{model}" className="flex-1 font-mason-mono text-[11.5px]" /></Row>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selDisc && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-mason-sm mason-carved text-[10.5px]">
                        <span className="inline-flex items-center gap-1.5 font-mason-mono text-mason-muted truncate"><CheckCircle2 className="w-3 h-3 text-mason-emerald shrink-0" /><span className="truncate">{selDisc.executablePath}</span></span>
                        <button type="button" onClick={() => setShowBinOverride((v) => !v)} className="text-mason-muted hover:text-mason-ink shrink-0 cursor-pointer">{showBinOverride ? t("ai.hidePath") : t("ai.pathBtn")}</button>
                      </div>
                    )}
                    <Row label={t("ai.modelOverride")}>
                      <Input size="sm" value={draft.localAgentModel} onChange={(e) => setDraft((p) => ({ ...p, localAgentModel: e.target.value }))} placeholder={t(selMeta.modelPlaceholderKey)} className="flex-1 font-mason-mono text-[11.5px]" />
                      {(selMeta.suggestedModels.length > 0 || (draft.localAgentKind === "antigravity" && agyModels.length > 0)) && (
                        <NativeSelect size="sm" value={draft.localAgentModel} onChange={(e) => setDraft((p) => ({ ...p, localAgentModel: e.target.value }))} className="w-[126px] shrink-0">
                          <option value="">{t("common.default")}</option>
                          {selMeta.suggestedModels.map((m) => <option key={m} value={m}>{m}</option>)}
                          {draft.localAgentKind === "antigravity" && agyModels.map((m) => <option key={m.modelId} value={m.modelId}>{m.displayName}</option>)}
                        </NativeSelect>
                      )}
                      {draft.localAgentKind === "antigravity" && (
                        <Button variant="secondary" size="sm" isPending={busy.agy} isDisabled={!selDisc} onPress={async () => {
                          setBusy((b) => ({ ...b, agy: true })); setErr((e) => ({ ...e, agy: undefined }));
                          try { setAgyModels(await fetchAntigravityModels(draft.localAgentCustomBinaryPath)); } catch (e) { setErr((x) => ({ ...x, agy: e instanceof Error ? e.message : String(e) })); } finally { setBusy((b) => ({ ...b, agy: false })); }
                        }} className="shrink-0">
                          {!busy.agy && <ArrowDownCircle className="w-3 h-3" />}{t("ai.fetch")}
                        </Button>
                      )}
                    </Row>
                    {err.agy && draft.localAgentKind === "antigravity" && <p className="text-[10.5px] text-mason-amber pl-18">{err.agy}</p>}
                    {(!selDisc || showBinOverride || draft.localAgentCustomBinaryPath.trim()) && (
                      <Row label={t("ai.binaryPath")}><Input size="sm" value={draft.localAgentCustomBinaryPath} onChange={(e) => setDraft((p) => ({ ...p, localAgentCustomBinaryPath: e.target.value }))} placeholder={`/opt/homebrew/bin/${selMeta.binary}`} className="flex-1 font-mason-mono text-[11.5px]" /></Row>
                    )}
                  </div>
                )}
              </>
            )}

            {draft.mode === "customAPI" && (
              <>
                <div className="flex items-start gap-2">
                  <span className="w-16 text-[11.5px] text-mason-muted shrink-0 leading-[26px]">{t("ai.provider")}</span>
                  <div className="flex flex-wrap items-center gap-1 flex-1 min-w-0">
                    {CUSTOM_API_PRESETS.map((p) => (
                      <Pill key={p.id} label={p.label} active={activePreset?.id === p.id} onClick={() => { setDraft((d) => ({ ...d, customApiBaseUrl: p.baseUrl, customApiModel: p.defaultModel })); setErr((e) => ({ ...e, remote: undefined })); }} />
                    ))}
                    <Pill label={t("common.custom")} active={activePreset === null} onClick={() => activePreset && setDraft((d) => ({ ...d, customApiBaseUrl: "", customApiModel: "" }))} />
                  </div>
                </div>
                <Row label="Base URL">
                  <Input size="sm" value={draft.customApiBaseUrl} onChange={(e) => setDraft((p) => ({ ...p, customApiBaseUrl: e.target.value }))} placeholder="https://api.openai.com/v1" className="flex-1 font-mason-mono text-[11.5px]" />
                  <Badge tone={wireProto.isAnthropic ? "lavender" : "neutral"} className="shrink-0">{wireProto.label}</Badge>
                </Row>
                <div className="space-y-1">
                  <Row label={t("ai.modelName")}>
                    <Input size="sm" value={draft.customApiModel} onChange={(e) => setDraft((p) => ({ ...p, customApiModel: e.target.value }))} placeholder={activePreset?.defaultModel ?? "gpt-4.1-mini"} className="flex-1 font-mason-mono text-[11.5px]" />
                    <NativeSelect size="sm" value={draft.customApiModel} onChange={(e) => setDraft((p) => ({ ...p, customApiModel: e.target.value }))} className="w-[116px] shrink-0">
                      <option value={draft.customApiModel}>{t("ai.selectOption")}</option>
                      <optgroup label={t("ai.recommendedModels")}>{(activePreset?.suggestedModels ?? CUSTOM_API_PRESETS[0].suggestedModels).map((m) => <option key={m} value={m}>{m}</option>)}</optgroup>
                      {remoteModels.list.length > 0 && remoteModels.url === draft.customApiBaseUrl.trim().toLowerCase() && (
                        <optgroup label={t("ai.fetchedModels", { count: remoteModels.list.length })}>{remoteModels.list.slice(0, 60).map((m) => <option key={`r-${m}`} value={m}>{m}</option>)}</optgroup>
                      )}
                    </NativeSelect>
                    <Button variant="secondary" size="sm" isPending={busy.remote} isDisabled={!hasStoredKey && !hasPendingKey} onPress={async () => {
                      const key = effectiveDraft.customApiKey.trim();
                      if (!key) return setErr((e) => ({ ...e, remote: t("bridge.enterApiKey") }));
                      setBusy((b) => ({ ...b, remote: true })); setErr((e) => ({ ...e, remote: undefined }));
                      try {
                        const list = await fetchRemoteModels(draft.customApiBaseUrl, key);
                        setRemoteModels({ url: draft.customApiBaseUrl.trim().toLowerCase(), list });
                        if (hasPendingKey) { setDraft((p) => ({ ...p, customApiKey: key })); setKeyDraft(""); }
                      } catch (e) { setErr((x) => ({ ...x, remote: e instanceof Error ? e.message : String(e) })); }
                      finally { setBusy((b) => ({ ...b, remote: false })); }
                    }} className="shrink-0">
                      {!busy.remote && <ArrowDownCircle className="w-3 h-3" />}{t("ai.fetch")}
                    </Button>
                  </Row>
                  {err.remote && <p className="text-[10.5px] text-mason-amber pl-18">{err.remote}</p>}
                </div>
                <Row label="API Key">
                  <div className="relative flex-1">
                    <Input
                      size="sm"
                      type={showKey ? "text" : "password"}
                      value={keyDraft}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      placeholder={hasStoredKey ? t("ai.keySavedPlaceholder") : activePreset?.keyPlaceholder ?? "sk-..."}
                      className="w-full font-mason-mono text-[11.5px]"
                      trailingIcon={keyDraft ? <button type="button" onClick={() => setShowKey((s) => !s)} className="text-mason-muted hover:text-mason-ink cursor-pointer" aria-label={t("ai.toggleKeyAria")}>{showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}</button> : undefined}
                    />
                  </div>
                  {hasStoredKey && !hasPendingKey && (
                    <>
                      <Badge tone="emerald" icon={<ShieldCheck className="w-3 h-3" />}>{t("ai.savedBadge")}</Badge>
                      <IconButton label={t("ai.clearKey")} variant="secondary" size="sm" onPress={() => setDraft((p) => ({ ...p, customApiKey: "" }))}><Trash2 className="w-3 h-3" /></IconButton>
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
                  {!isViewingActive
                    ? t("ai.statusInactive", { mode: t(MODES.find((m) => m.id === activeAi.mode)?.labelKey ?? "ai.mode.auto") })
                    : hasPendingChanges
                    ? t("ai.statusModified")
                    : confirmed
                    ? t("ai.statusApplied")
                    : t("ai.statusActive", { mode: t(MODES.find((m) => m.id === activeAi.mode)?.labelKey ?? "ai.mode.auto") })}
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
              {!busy.diag && <Zap className="w-3 h-3" />}{t("ai.testConnection")}
            </Button>
            {hasPendingChanges ? (
              <Button variant="primary" size="sm" onPress={() => confirm()}><Check className="w-3 h-3" />{isViewingActive ? t("ai.confirmApply") : t("ai.confirmUse")}</Button>
            ) : (
              <Badge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" />} className="h-mason-sm px-2.5">{t("ai.enabledBadge")}</Badge>
            )}
          </div>
        </div>
        {busy.diag && <div className="flex items-center gap-2 px-3 py-2 rounded-mason-sm mason-carved text-[11.5px] text-mason-ink"><Spinner size="sm" /><span className="truncate">{diag.preview || t("ai.connecting")}</span></div>}
        {!busy.diag && diag.res && (
          <div className="px-3 py-2 rounded-mason-sm mason-carved border border-mason-emerald-border space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-semibold text-mason-ink truncate"><CheckCircle2 className="w-3.5 h-3.5 text-mason-emerald shrink-0" />{diag.res.providerLabel} · {diag.res.modelName}</span>
              <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                <Badge tone="emerald" mono>{t("ai.firstToken", { sec: diag.res.firstTokenSeconds.toFixed(2) })}</Badge>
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
