import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Button, IconButton } from "@mason-ui/react/button";
import { Surface } from "@mason-ui/react/surface";
import { Badge } from "@mason-ui/react/feedback";
import { NativeSelect } from "@mason-ui/react/field";
import { masonEaseOut } from "@mason-ui/react/motion";
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FilePlus2,
  FolderOpen,
  Loader2,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { ConvertResult, RecentFile } from "@/types/app";
import {
  convertFile,
  isTauri,
  openDocumentWindow,
  openPathExternally,
  pickConvertFiles,
  pickOutputDirectory,
  revealPath,
} from "@/bridge/tauri";
import { inferDocKind } from "@/components/EditorChrome";
import {
  CONVERT_FORMAT_META,
  fileBaseName,
  formatFileSize,
  getCommonTargets,
  getDefaultTarget,
  getSupportedTargets,
  isEditableInClearOffice,
  normalizeConvertExt,
  type ConvertFormatId,
} from "@/utils/convert";
import { useI18n, type MessageKey } from "@/i18n";

interface QueueItem {
  id: string;
  path: string;
  sourceExt: ConvertFormatId;
  targetExt: ConvertFormatId;
  status: "pending" | "running" | "done" | "error";
  result?: ConvertResult;
  error?: string;
}

interface ConverterViewProps {
  recentFiles: RecentFile[];
}

function parentFolderDisplay(path: string): string {
  const idx = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return idx > 0 ? path.slice(0, idx) : path;
}

export function ConverterView({ recentFiles }: ConverterViewProps) {
  const { t } = useI18n();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [outputDir, setOutputDir] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<{ tone: "emerald" | "amber" | "neutral"; text: string } | null>(null);
  const seqRef = useRef(0);

  const enqueuePaths = useCallback(
    (paths: string[]) => {
      if (!paths.length) return;
      let skipped = 0;
      setItems((prev) => {
        const existing = new Set(prev.map((it) => it.path));
        const added: QueueItem[] = [];
        for (const p of paths) {
          if (existing.has(p)) continue;
          const src = normalizeConvertExt(p);
          const def = src ? getDefaultTarget(src) : null;
          if (!src || !def) {
            skipped += 1;
            continue;
          }
          existing.add(p);
          seqRef.current += 1;
          added.push({
            id: `conv-${seqRef.current}`,
            path: p,
            sourceExt: src,
            targetExt: def,
            status: "pending",
          });
        }
        return added.length ? [...prev, ...added] : prev;
      });
      if (skipped > 0) {
        setNotice({ tone: "amber", text: t("convert.skippedUnsupported", { count: skipped }) });
      } else {
        setNotice(null);
      }
    },
    [t]
  );

  // Listen to native OS file drag-and-drop into the Launcher window
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    getCurrentWindow()
      .onDragDropEvent((ev) => {
        if (!alive) return;
        const p = ev.payload;
        if (p.type === "enter" || p.type === "over") setDragging(true);
        else if (p.type === "leave") setDragging(false);
        else if (p.type === "drop") {
          setDragging(false);
          if (p.paths?.length) enqueuePaths(p.paths);
        }
      })
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [enqueuePaths]);

  const handlePickFiles = async () => {
    const picked = await pickConvertFiles();
    if (picked.length) enqueuePaths(picked);
  };

  const handlePickOutputDir = async () => {
    const dir = await pickOutputDirectory();
    if (dir) setOutputDir(dir);
  };

  const updateItemTarget = (id: string, targetExt: ConvertFormatId) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === id
          ? { ...it, targetExt, status: "pending", result: undefined, error: undefined }
          : it
      )
    );
  };

  const removeItem = (id: string) => {
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const commonTargets = useMemo(
    () => getCommonTargets(items.map((it) => it.sourceExt)),
    [items]
  );

  const applyBatchTarget = (fmt: ConvertFormatId) => {
    setItems((prev) =>
      prev.map((it) =>
        getSupportedTargets(it.sourceExt).includes(fmt)
          ? { ...it, targetExt: fmt, status: "pending", result: undefined, error: undefined }
          : it
      )
    );
  };

  const pendingCount = useMemo(
    () => items.filter((it) => it.status === "pending" || it.status === "error").length,
    [items]
  );

  const runConversion = async (onlyId?: string) => {
    if (running) return;
    const targets = items.filter((it) =>
      onlyId ? it.id === onlyId : it.status === "pending" || it.status === "error"
    );
    if (!targets.length) return;

    setRunning(true);
    setNotice(null);
    let ok = 0;
    let failed = 0;

    for (const item of targets) {
      setItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, status: "running", error: undefined } : x))
      );
      try {
        const res = await convertFile(item.path, item.targetExt, outputDir, false);
        ok += 1;
        setItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, status: "done", result: res, error: undefined } : x))
        );
      } catch (err) {
        failed += 1;
        const msg = err instanceof Error ? err.message : String(err);
        setItems((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, status: "error", error: msg } : x))
        );
      }
    }

    setRunning(false);
    if (failed === 0 && ok > 0) {
      setNotice({ tone: "emerald", text: t("convert.summaryDone", { ok }) });
    } else if (failed > 0) {
      setNotice({ tone: "amber", text: t("convert.summaryPartial", { ok, failed }) });
    }
  };

  const quickRecent = useMemo(() => {
    const queued = new Set(items.map((it) => it.path));
    return recentFiles
      .filter((f) => !queued.has(f.path) && normalizeConvertExt(f.path) !== null)
      .slice(0, 5);
  }, [recentFiles, items]);

  const handleOpenResult = async (res: ConvertResult) => {
    if (isEditableInClearOffice(res.targetExt)) {
      await openDocumentWindow({ kind: inferDocKind(res.outputPath), path: res.outputPath });
    } else {
      await openPathExternally(res.outputPath);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: masonEaseOut }}
      className="max-w-[720px] mx-auto space-y-5"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-mason-ink flex items-center gap-2">
            <ArrowLeftRight className="w-4.5 h-4.5 text-mason-blue shrink-0" />
            <span>{t("convert.title")}</span>
          </h1>
          <p className="text-[12px] text-mason-muted mt-1">{t("convert.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {items.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              isDisabled={running}
              onPress={() => {
                setItems([]);
                setNotice(null);
              }}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t("convert.clearAll")}
            </Button>
          )}
          <Button variant="secondary" size="sm" isDisabled={running} onPress={handlePickFiles}>
            <FilePlus2 className="w-3.5 h-3.5" />
            {t("convert.addFiles")}
          </Button>
        </div>
      </div>

      {/* Dropzone */}
      <button
        type="button"
        disabled={running}
        onClick={handlePickFiles}
        className={`w-full rounded-mason-lg border border-dashed transition-all text-center cursor-pointer disabled:opacity-60 ${
          items.length === 0 ? "py-9 px-6" : "py-4 px-5"
        } ${
          dragging
            ? "border-mason-blue bg-mason-blue/8 scale-[1.005]"
            : "border-mason-border hover:border-mason-border-strong bg-mason-surface/50 hover:bg-mason-hover/50"
        }`}
      >
        <div className={`flex ${items.length === 0 ? "flex-col items-center gap-2.5" : "items-center justify-center gap-3"}`}>
          <div className="w-9 h-9 rounded-mason-md mason-carved text-mason-ink flex items-center justify-center shrink-0">
            <Upload className="w-4 h-4" />
          </div>
          <div className={items.length === 0 ? "space-y-1" : "text-left"}>
            <div className="text-[13px] font-semibold text-mason-ink">
              {dragging ? t("convert.dropActive") : t("convert.dropTitle")}
            </div>
            <div className="text-[11.5px] text-mason-muted">{t("convert.dropHint")}</div>
          </div>
        </div>
      </button>

      {/* Quick add from recent files */}
      {quickRecent.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-mason-muted">{t("convert.fromRecent")}</div>
          <div className="flex flex-wrap gap-1.5">
            {quickRecent.map((f) => {
              const ext = normalizeConvertExt(f.path);
              const meta = ext ? CONVERT_FORMAT_META[ext] : null;
              return (
                <button
                  key={f.path}
                  type="button"
                  disabled={running}
                  onClick={() => enqueuePaths([f.path])}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-mason-sm mason-carved text-[11.5px] text-mason-body hover:text-mason-ink transition-colors cursor-pointer max-w-[220px]"
                >
                  {meta && <span className={`font-mason-mono text-[10px] font-semibold ${meta.tint}`}>{meta.badge}</span>}
                  <span className="truncate">{f.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Status Notice */}
      {notice && (
        <div
          className={`rounded-mason-md px-3 py-2 text-[12px] flex items-center gap-2 border ${
            notice.tone === "emerald"
              ? "border-mason-emerald-border bg-mason-emerald/10 text-mason-emerald"
              : notice.tone === "amber"
              ? "border-mason-amber/30 bg-mason-amber/10 text-mason-amber"
              : "border-mason-border bg-mason-surface text-mason-body"
          }`}
        >
          {notice.tone === "emerald" ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Queue List */}
      {items.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <h2 className="text-[12px] font-medium text-mason-muted">{t("convert.queueTitle")}</h2>
              <Badge tone="neutral" mono>{items.length}</Badge>
            </div>
            {items.length > 1 && commonTargets.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-mason-muted">{t("convert.batchSet")}</span>
                {commonTargets.map((fmt) => {
                  const allMatch = items.every((it) => it.targetExt === fmt);
                  return (
                    <button
                      key={fmt}
                      type="button"
                      disabled={running}
                      onClick={() => applyBatchTarget(fmt)}
                      className={`h-6 px-2 rounded-mason-xs text-[10.5px] font-mason-mono font-semibold transition-colors cursor-pointer ${
                        allMatch
                          ? "bg-mason-ink text-mason-canvas"
                          : "mason-carved text-mason-body hover:text-mason-ink"
                      }`}
                    >
                      {CONVERT_FORMAT_META[fmt].badge}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <Surface variant="plate" radius="lg" padding="none" className="divide-y divide-mason-divider overflow-hidden">
            {items.map((item) => {
              const srcMeta = CONVERT_FORMAT_META[item.sourceExt];
              const targets = getSupportedTargets(item.sourceExt);
              return (
                <div key={item.id} className="px-3.5 py-2.5 flex items-center gap-3">
                  {/* Source badge */}
                  <div
                    className={`w-11 h-8 rounded-mason-sm mason-carved flex items-center justify-center shrink-0 font-mason-mono text-[10.5px] font-bold ${srcMeta.tint}`}
                  >
                    {srcMeta.badge}
                  </div>

                  {/* File info & result/error */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[13px] font-medium text-mason-ink truncate">
                        {fileBaseName(item.path)}
                      </span>
                      {item.status === "running" && (
                        <Badge tone="neutral">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          {t("convert.statusRunning")}
                        </Badge>
                      )}
                      {item.status === "done" && item.result && (
                        <Badge tone="emerald" mono>
                          <CheckCircle2 className="w-3 h-3" />
                          {formatFileSize(item.result.outputBytes)} · {item.result.elapsedMs}ms
                        </Badge>
                      )}
                      {item.status === "error" && (
                        <Badge tone="rose">{t("convert.statusError")}</Badge>
                      )}
                    </div>
                    <div className="text-[11px] text-mason-muted truncate font-mason-mono mt-0.5">
                      {item.status === "error" && item.error
                        ? item.error
                        : item.status === "done" && item.result
                        ? item.result.outputPath
                        : parentFolderDisplay(item.path)}
                    </div>
                  </div>

                  {/* Target selector */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <ArrowRight className="w-3.5 h-3.5 text-mason-muted" />
                    <NativeSelect
                      aria-label={t("convert.batchSet")}
                      size="sm"
                      value={item.targetExt}
                      disabled={running}
                      onChange={(e) => updateItemTarget(item.id, e.target.value as ConvertFormatId)}
                      className="w-[88px] font-mason-mono text-[11.5px]"
                    >
                      {targets.map((fmt) => (
                        <option key={fmt} value={fmt}>
                          .{fmt.toUpperCase()}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>

                  {/* Per-item actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    {item.status === "done" && item.result ? (
                      <>
                        <IconButton
                          label={
                            isEditableInClearOffice(item.result.targetExt)
                              ? t("convert.openInApp")
                              : t("convert.openExternal")
                          }
                          variant="secondary"
                          size="sm"
                          onPress={() => handleOpenResult(item.result!)}
                          className="w-7 h-7"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </IconButton>
                        <IconButton
                          label={t("convert.revealFinder")}
                          variant="secondary"
                          size="sm"
                          onPress={() => revealPath(item.result!.outputPath)}
                          className="w-7 h-7"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </IconButton>
                      </>
                    ) : item.status === "error" ? (
                      <IconButton
                        label={t("common.retry")}
                        variant="secondary"
                        size="sm"
                        isDisabled={running}
                        onPress={() => runConversion(item.id)}
                        className="w-7 h-7"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </IconButton>
                    ) : null}

                    <IconButton
                      label={t("convert.removeItem")}
                      variant="ghost"
                      size="sm"
                      isDisabled={running}
                      onPress={() => removeItem(item.id)}
                      className="w-7 h-7 text-mason-muted hover:text-mason-rose"
                    >
                      <X className="w-3.5 h-3.5" />
                    </IconButton>
                  </div>
                </div>
              );
            })}
          </Surface>

          {/* Output directory & Convert CTA */}
          <Surface
            variant="plate"
            radius="lg"
            padding="md"
            className="flex items-center justify-between gap-3 flex-wrap"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <FolderOpen className="w-4 h-4 text-mason-muted shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-mason-muted">
                  {outputDir ? t("convert.outputCustomDir") : t("convert.outputSameDir")}
                </div>
                {outputDir && (
                  <div className="text-[11.5px] font-mason-mono text-mason-ink truncate">
                    {outputDir}
                  </div>
                )}
              </div>
              <Button variant="ghost" size="sm" isDisabled={running} onPress={handlePickOutputDir}>
                {t("convert.chooseDir")}
              </Button>
              {outputDir && (
                <Button variant="ghost" size="sm" isDisabled={running} onPress={() => setOutputDir(null)}>
                  {t("convert.useSameDir")}
                </Button>
              )}
            </div>

            <Button
              variant="primary"
              size="sm"
              isPending={running}
              isDisabled={pendingCount === 0}
              onPress={() => runConversion()}
              className="shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? t("convert.converting") : t("convert.convertAll", { count: pendingCount })}
            </Button>
          </Surface>
        </section>
      )}

      {/* Supported Pipelines summary (when empty) */}
      {items.length === 0 && (
        <Surface variant="plate" radius="lg" padding="md" className="space-y-2">
          <div className="text-[11.5px] font-semibold text-mason-ink">{t("convert.supportedMatrix")}</div>
          <div className="space-y-1.5 text-[11.5px] text-mason-muted font-mason-mono leading-relaxed">
            {(["convert.pipe.docs", "convert.pipe.sheets", "convert.pipe.slides"] as MessageKey[]).map((k) => (
              <div key={k} className="truncate">{t(k)}</div>
            ))}
          </div>
        </Surface>
      )}
    </motion.div>
  );
}
