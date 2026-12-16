import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button, IconButton } from "@mason-ui/react/button";
import { Badge } from "@mason-ui/react/feedback";
import { masonSpringSheet } from "@mason-ui/react/motion";
import {
  ArrowDownToLine, Calculator, Check, Copy, Layers, Play, Plus, Replace, Send,
  Settings2, Sparkles, Square, StickyNote, Table2, Trash2, Wand2, X,
} from "lucide-react";
import type { AiChatMessage, AiConfig } from "@/types/ai";
import type { LiteSlide } from "@/types/slides";
import { parseAiSlidesOutput } from "@/editors/slides/slideAi";
import { streamAiChat } from "@/bridge/tauri";
import { useI18n } from "@/i18n";
import {
  buildSystemPrompt, computeTextDiff, describeAction, getQuickPrompts, parseCopilotResponse,
  type CopilotMode, type CopilotPlan,
} from "./copilot";

export interface PendingAiTask { id: number; prompt: string; label?: string; }

interface AiSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  mode: CopilotMode;
  config: AiConfig;
  contextBadge: string;
  getContextPrompt: () => string;
  onOpenSettings: () => void;
  pendingTask?: PendingAiTask | null;
  onClearPendingTask?: () => void;
  selectedText?: string;
  hasSelection?: boolean;
  onExecutePlan?: (plan: CopilotPlan) => string | void;
  onInsertMarkdown?: (markdown: string) => void;
  onReplaceSelection?: (markdown: string) => void;
  onApplyFormula?: (formula: string) => void;
  onApplyTableData?: (rows: string[][]) => void;
  slideBg?: string;
  onReplaceDeckSlides?: (slides: LiteSlide[]) => void;
  onAppendSlides?: (slides: LiteSlide[]) => void;
  onApplySlideNotes?: (notes: string) => void;
}

const extractFormula = (t: string) => t.match(/`(=[^`\n]+)`/)?.[1]?.trim() ?? t.match(/^(=[A-Z_][A-Z0-9_]*\(.+\))$/m)?.[1]?.trim() ?? null;

function extractTable(t: string): string[][] | null {
  const rows = t.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("|") && l.endsWith("|"))
    .map((l) => l.slice(1, -1).split("|").map((c) => c.trim()))
    .filter((cells) => cells.length > 0 && !cells.every((c) => /^[-:\s]+$/.test(c)));
  return rows.length >= 2 ? rows : null;
}

export function AiSidebar(props: AiSidebarProps) {
  const { isOpen, onClose, mode, config, contextBadge, getContextPrompt, onOpenSettings, pendingTask, onClearPendingTask } = props;
  const { lang, t } = useI18n();
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [appliedIds, setAppliedIds] = useState<Record<string, string>>({});
  const cancelRef = useRef<(() => void) | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingDeltaRef = useRef("");
  const flushRafRef = useRef(0);
  const selectionSnapshotRef = useRef<Record<string, string>>({});

  const quickPrompts = useMemo(() => getQuickPrompts(mode, Boolean(props.hasSelection), lang), [mode, props.hasSelection, lang]);
  const scrollBottom = () => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; };

  const runPrompt = (userText: string) => {
    const trimmed = userText.trim();
    if (!trimmed || streaming) return;
    const now = Date.now(), assistantId = `a-${now + 1}`;
    if (props.selectedText?.trim()) selectionSnapshotRef.current[assistantId] = props.selectedText.trim();
    const nextHistory: AiChatMessage[] = [...messages, { id: `u-${now}`, role: "user", content: trimmed, createdAt: now }];
    setMessages([...nextHistory, { id: assistantId, role: "assistant", content: "", createdAt: now + 1 }]);
    setInput("");
    setStreaming(true);
    pendingDeltaRef.current = "";
    requestAnimationFrame(scrollBottom);

    const flush = () => {
      flushRafRef.current = 0;
      const batch = pendingDeltaRef.current;
      if (!batch) return;
      pendingDeltaRef.current = "";
      setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + batch } : m)));
      requestAnimationFrame(scrollBottom);
    };
    const finish = () => {
      if (flushRafRef.current) { cancelAnimationFrame(flushRafRef.current); flushRafRef.current = 0; }
      flush();
      setStreaming(false);
      cancelRef.current = null;
    };

    cancelRef.current = streamAiChat(
      config,
      [{ role: "system", content: buildSystemPrompt(mode, getContextPrompt(), lang) }, ...nextHistory.slice(-8).map(({ role, content }) => ({ role, content }))],
      {
        onDelta: (chunk) => { pendingDeltaRef.current += chunk; if (!flushRafRef.current) flushRafRef.current = requestAnimationFrame(flush); },
        onDone: finish,
        onError: (errMsg) => {
          finish();
          setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, content: m.content ? `${m.content}\n\n${errMsg}` : errMsg } : m)));
        },
      }
    ).cancel;
  };

  useEffect(() => {
    if (isOpen && pendingTask) { runPrompt(pendingTask.prompt); onClearPendingTask?.(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, pendingTask]);

  useEffect(() => () => { cancelRef.current?.(); if (flushRafRef.current) cancelAnimationFrame(flushRafRef.current); }, []);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ x: "100%", opacity: 0.4 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: "100%", opacity: 0.4 }}
          transition={masonSpringSheet}
          className="no-print lite-glass-panel absolute right-0 top-0 bottom-0 w-[332px] border-l border-mason-border shadow-2xl flex flex-col z-30"
        >
          <div className="h-10 px-3 border-b border-mason-divider flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-mason-ink shrink-0" />
              <span className="text-[12px] font-semibold text-mason-ink">{t("copilot.title")}</span>
              <Badge tone="neutral" mono className="truncate max-w-[132px]">{contextBadge}</Badge>
            </div>
            <div className="flex items-center gap-0.5">
              {messages.length > 0 && <IconButton label={t("copilot.clearChat")} variant="ghost" size="sm" onPress={() => { setMessages([]); setAppliedIds({}); }} className="w-7 h-7"><Trash2 className="w-3.5 h-3.5" /></IconButton>}
              <IconButton label={t("copilot.settings")} variant="ghost" size="sm" onPress={onOpenSettings} className="w-7 h-7"><Settings2 className="w-3.5 h-3.5" /></IconButton>
              <IconButton label={t("copilot.close")} variant="ghost" size="sm" onPress={onClose} className="w-7 h-7"><X className="w-3.5 h-3.5" /></IconButton>
            </div>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
            {messages.length === 0 ? (
              <div className="space-y-2.5 pt-0.5">
                <div className="text-[11px] text-mason-muted px-0.5">
                  {mode === "word" && props.hasSelection ? t("copilot.selectionHint") : t("copilot.defaultHint")}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {quickPrompts.map((q) => (
                    <button
                      key={q.label}
                      type="button"
                      onClick={() => runPrompt(q.prompt)}
                      className="text-left p-2.5 rounded-mason-md mason-carved hover:bg-mason-hover transition-colors cursor-pointer space-y-0.5"
                    >
                      <div className="text-[12px] font-semibold text-mason-ink flex items-center gap-1">
                        <Wand2 className="w-3 h-3 text-mason-muted shrink-0" />
                        <span className="truncate">{q.label}</span>
                      </div>
                      <div className="text-[10.5px] text-mason-muted leading-snug line-clamp-2">{q.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg, msgIdx) => {
                const isLast = msgIdx === messages.length - 1;
                const isThisStreaming = streaming && isLast && msg.role === "assistant";
                const parsed = msg.role === "assistant" ? parseCopilotResponse(msg.content, isThisStreaming) : null;
                const isAsstReady = msg.role === "assistant" && !isThisStreaming && Boolean(msg.content);
                const plan = parsed?.plan ?? null;
                const shownText = parsed ? parsed.displayText : msg.content;
                const formula = isAsstReady && !plan && mode === "sheet" ? extractFormula(shownText) : null;
                const table = isAsstReady && !plan && mode === "sheet" ? extractTable(shownText) : null;
                const slides = isAsstReady && !plan && mode === "slides" ? parseAiSlidesOutput(shownText, props.slideBg ?? "#FFFFFF") : null;
                const appliedNote = appliedIds[msg.id];
                const snapSel = selectionSnapshotRef.current[msg.id];
                const replaceSelAction = plan?.actions.find((a) => a.type === "replaceSelection");
                const replaceTextAction = plan?.actions.find((a) => a.type === "replaceText");

                return (
                  <div key={msg.id} className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}>
                    {(shownText || isThisStreaming) && (
                      <div className={`max-w-[95%] rounded-mason-md px-3 py-2 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words ${msg.role === "user" ? "mason-extruded-primary text-mason-cta-ink" : "mason-carved text-mason-ink"}`}>
                        {shownText || (isThisStreaming ? t("copilot.thinking") : "")}
                      </div>
                    )}

                    {isThisStreaming && parsed?.hasIncompleteBlock && (
                      <div className="mt-1.5 px-2.5 py-1.5 rounded-mason-sm border border-mason-border bg-mason-panel text-[11px] text-mason-muted inline-flex items-center gap-1.5 animate-pulse">
                        <Wand2 className="w-3 h-3" />{t("copilot.buildingPlan")}
                      </div>
                    )}

                    {isAsstReady && plan && props.onExecutePlan && (
                      <div className="mt-2 w-full rounded-mason-md border border-mason-border bg-mason-panel p-2.5 space-y-2 shadow-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-semibold text-mason-ink inline-flex items-center gap-1 truncate">
                            <Wand2 className="w-3.5 h-3.5 text-mason-blue shrink-0" />
                            <span className="truncate">{plan.summary || t("copilot.planTitle")}</span>
                          </span>
                          <Badge tone="neutral" mono>{t("copilot.stepsCount", { count: plan.actions.length })}</Badge>
                        </div>

                        <ul className="space-y-1 text-[11px] text-mason-body">
                          {plan.actions.map((act, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              <span className="font-mason-mono text-mason-muted shrink-0">{idx + 1}.</span>
                              <span className="break-words">{describeAction(act, lang)}</span>
                            </li>
                          ))}
                        </ul>

                        {replaceTextAction && replaceTextAction.type === "replaceText" && replaceTextAction.pairs.length > 0 && (
                          <div className="max-h-[120px] overflow-y-auto space-y-1 rounded-mason-xs mason-carved p-2 text-[11px]">
                            {replaceTextAction.pairs.slice(0, 8).map((p, i) => (
                              <div key={i} className="leading-snug">
                                <span className="line-through text-red-500/90 bg-red-500/10 px-1 rounded">{p.find}</span>
                                <span className="mx-1 text-mason-muted">→</span>
                                <span className="text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-1 rounded font-medium">{p.replace}</span>
                                {p.reason && <span className="ml-1 text-[10px] text-mason-muted">({p.reason})</span>}
                              </div>
                            ))}
                          </div>
                        )}

                        {mode === "word" && snapSel && replaceSelAction && replaceSelAction.type === "replaceSelection" && (
                          <div className="max-h-[120px] overflow-y-auto rounded-mason-xs mason-carved p-2 text-[11px] leading-relaxed">
                            <div className="text-[10px] text-mason-muted mb-1">{t("copilot.diffPreview")}</div>
                            {computeTextDiff(snapSel, replaceSelAction.markdown).map((sp, i) => (
                              <span
                                key={i}
                                className={
                                  sp.kind === "del"
                                    ? "line-through text-red-500/90 bg-red-500/10 rounded-[2px]"
                                    : sp.kind === "add"
                                    ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/12 rounded-[2px]"
                                    : "text-mason-ink"
                                }
                              >
                                {sp.text}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="text-[10.5px] text-mason-muted">{appliedNote ? appliedNote : t("copilot.undoHint")}</span>
                          <Button
                            size="sm"
                            variant={appliedNote ? "secondary" : "primary"}
                            onPress={() => {
                              const note = props.onExecutePlan?.(plan);
                              setAppliedIds((prev) => ({ ...prev, [msg.id]: note || t("copilot.applied") }));
                            }}
                            className="h-7 px-2.5 text-[11.5px] gap-1 shrink-0"
                          >
                            {appliedNote ? <><Check className="w-3.5 h-3.5 text-sheet" />{t("copilot.applyAgain")}</> : <><Play className="w-3 h-3 fill-current" />{t("copilot.applyNow")}</>}
                          </Button>
                        </div>
                      </div>
                    )}

                    {isAsstReady && (
                      <div className="flex flex-wrap items-center gap-1 mt-1.5">
                        <button type="button" onClick={() => { navigator.clipboard?.writeText(shownText || msg.content); setCopiedId(msg.id); setTimeout(() => setCopiedId(null), 1200); }} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-ink-muted hover:text-ink hover:bg-canvas cursor-pointer">
                          {copiedId === msg.id ? <Check className="w-3 h-3 text-sheet" /> : <Copy className="w-3 h-3" />}{t("common.copy")}
                        </button>
                        {!plan && mode === "word" && props.onInsertMarkdown && <button type="button" onClick={() => props.onInsertMarkdown!(shownText)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-word bg-word/10 hover:bg-word/15 font-medium cursor-pointer"><ArrowDownToLine className="w-3 h-3" />{t("copilot.insert")}</button>}
                        {!plan && mode === "word" && props.hasSelection && props.onReplaceSelection && <button type="button" onClick={() => props.onReplaceSelection!(shownText)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-ai bg-ai/10 hover:bg-ai/15 font-medium cursor-pointer"><Replace className="w-3 h-3" />{t("copilot.replace")}</button>}
                        {!plan && mode === "sheet" && formula && props.onApplyFormula && <button type="button" onClick={() => props.onApplyFormula!(formula)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-sheet bg-sheet/10 hover:bg-sheet/15 font-medium cursor-pointer"><Calculator className="w-3 h-3" />{t("copilot.applyFormula")}</button>}
                        {!plan && mode === "sheet" && table && props.onApplyTableData && <button type="button" onClick={() => props.onApplyTableData!(table)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-sheet bg-sheet/10 hover:bg-sheet/15 font-medium cursor-pointer"><Table2 className="w-3 h-3" />{t("copilot.writeTable")}</button>}
                        {!plan && mode === "slides" && slides && props.onReplaceDeckSlides && <button type="button" onClick={() => props.onReplaceDeckSlides!(slides)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-slides bg-slides/12 hover:bg-slides/20 font-medium cursor-pointer"><Layers className="w-3 h-3" />{t("copilot.applyDeck", { count: slides.length })}</button>}
                        {!plan && mode === "slides" && slides && props.onAppendSlides && <button type="button" onClick={() => props.onAppendSlides!(slides)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-ink-muted hover:text-ink bg-canvas cursor-pointer"><Plus className="w-3 h-3" />{t("copilot.appendSlides")}</button>}
                        {!plan && mode === "slides" && !slides && props.onApplySlideNotes && <button type="button" onClick={() => props.onApplySlideNotes!(shownText)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-slides bg-slides/12 hover:bg-slides/20 font-medium cursor-pointer"><StickyNote className="w-3 h-3" />{t("copilot.writeNotes")}</button>}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="p-2.5 border-t border-mason-divider bg-mason-sheet shrink-0">
            <div className="flex items-end gap-1.5 rounded-mason-md mason-carved px-2.5 py-1.5">
              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); runPrompt(input); } }}
                placeholder={mode === "sheet" ? t("copilot.ph.sheet") : mode === "slides" ? t("copilot.ph.slides") : t("copilot.ph.word")}
                className="flex-1 bg-transparent resize-none text-[13px] text-mason-ink placeholder:text-mason-placeholder focus:outline-none leading-snug"
              />
              {streaming ? (
                <Button size="sm" isIconOnly variant="danger-soft" onPress={() => { cancelRef.current?.(); cancelRef.current = null; setStreaming(false); }}><Square className="w-3.5 h-3.5 fill-current" /></Button>
              ) : (
                <Button size="sm" isIconOnly variant="primary" isDisabled={!input.trim()} onPress={() => runPrompt(input)}><Send className="w-3.5 h-3.5" /></Button>
              )}
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
