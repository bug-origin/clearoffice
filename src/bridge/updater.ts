import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import type { AppLanguage } from "@/types/app";
import { getActiveLang, tr } from "@/i18n";
import { isTauri } from "./tauri";

export const APP_FALLBACK_VERSION = "0.2.1";
export const RELEASES_URL = "https://github.com/bug-origin/clearoffice/releases";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "installing"
  | "ready"
  | "error";

export interface AppUpdateState {
  status: UpdateStatus;
  currentVersion: string;
  version?: string;
  date?: string;
  notes?: string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  error?: string;
  checkedAt?: number;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function computeDownloadPercent(downloaded: number, total: number | null): number | null {
  if (!total || total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((downloaded / total) * 100)));
}

export function formatReleaseDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return undefined;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function summarizeReleaseNotes(notes?: string): string {
  if (!notes) return "";
  return notes
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s+/, "").trim())
    .filter(Boolean)
    .slice(0, 6)
    .join("\n");
}

export function formatUpdaterError(err: unknown, lang: AppLanguage = getActiveLang()): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const lower = raw.toLowerCase();
  if (!raw) return tr(lang, "updater.err.generic");
  if (lower.includes("signature") || lower.includes("minisign") || lower.includes("pubkey")) {
    return tr(lang, "updater.err.signature");
  }
  if (lower.includes("404") || lower.includes("not found") || lower.includes("release json")) {
    return tr(lang, "updater.err.manifest");
  }
  if (lower.includes("timeout") || lower.includes("timed out")) {
    return tr(lang, "updater.err.timeout");
  }
  if (lower.includes("dns") || lower.includes("connect") || lower.includes("network") || lower.includes("error sending request")) {
    return tr(lang, "updater.err.network");
  }
  if (lower.includes("permission") || lower.includes("read-only")) {
    return tr(lang, "updater.err.permission");
  }
  return raw.length > 160 ? `${raw.slice(0, 160)}...` : raw;
}

export interface UpdaterController {
  checkUpdate: (opts?: { silent?: boolean }) => Promise<AppUpdateState>;
  installUpdate: () => Promise<void>;
  relaunchApp: () => Promise<void>;
  dispose: () => void;
}

export function createUpdaterController(onState: (state: AppUpdateState) => void): UpdaterController {
  let pending: Update | null = null;
  let busy = false;
  let disposed = false;
  let currentVersion = APP_FALLBACK_VERSION;

  const emit = (next: AppUpdateState) => {
    if (!disposed) onState(next);
  };

  const releasePending = () => {
    const prev = pending;
    pending = null;
    if (prev) prev.close().catch(() => {});
  };

  const resolveCurrentVersion = async () => {
    if (isTauri()) {
      try { currentVersion = await getVersion(); } catch { /* keep fallback */ }
    }
    return currentVersion;
  };

  const checkUpdate = async ({ silent = false }: { silent?: boolean } = {}): Promise<AppUpdateState> => {
    if (busy) {
      return { status: "checking", currentVersion, downloadedBytes: 0, totalBytes: null, percent: null };
    }
    const ver = await resolveCurrentVersion();
    if (!isTauri()) {
      const state: AppUpdateState = silent
        ? { status: "idle", currentVersion: ver, downloadedBytes: 0, totalBytes: null, percent: null }
        : { status: "up-to-date", currentVersion: ver, downloadedBytes: 0, totalBytes: null, percent: null, checkedAt: Date.now() };
      emit(state);
      return state;
    }

    busy = true;
    if (!silent) {
      emit({ status: "checking", currentVersion: ver, downloadedBytes: 0, totalBytes: null, percent: null });
    }
    try {
      const found = await check({ timeout: 15_000 });
      if (disposed) {
        found?.close().catch(() => {});
        return { status: "idle", currentVersion: ver, downloadedBytes: 0, totalBytes: null, percent: null };
      }
      releasePending();
      if (found) {
        pending = found;
        const state: AppUpdateState = {
          status: "available",
          currentVersion: found.currentVersion || ver,
          version: found.version,
          date: formatReleaseDate(found.date),
          notes: summarizeReleaseNotes(found.body),
          downloadedBytes: 0,
          totalBytes: null,
          percent: null,
          checkedAt: Date.now(),
        };
        emit(state);
        return state;
      }
      const state: AppUpdateState = {
        status: "up-to-date",
        currentVersion: ver,
        downloadedBytes: 0,
        totalBytes: null,
        percent: null,
        checkedAt: Date.now(),
      };
      emit(state);
      return state;
    } catch (err) {
      const state: AppUpdateState = silent
        ? { status: "idle", currentVersion: ver, downloadedBytes: 0, totalBytes: null, percent: null }
        : { status: "error", currentVersion: ver, downloadedBytes: 0, totalBytes: null, percent: null, error: formatUpdaterError(err) };
      emit(state);
      return state;
    } finally {
      busy = false;
    }
  };

  const installUpdate = async (): Promise<void> => {
    if (!pending || busy) return;
    busy = true;
    const target = pending;
    const base = {
      currentVersion: target.currentVersion || currentVersion,
      version: target.version,
      date: formatReleaseDate(target.date),
      notes: summarizeReleaseNotes(target.body),
    };
    let downloaded = 0;
    let total: number | null = null;
    emit({ ...base, status: "downloading", downloadedBytes: 0, totalBytes: null, percent: 0 });
    try {
      await target.downloadAndInstall((ev) => {
        if (ev.event === "Started") {
          total = ev.data.contentLength ?? null;
          emit({ ...base, status: "downloading", downloadedBytes: 0, totalBytes: total, percent: computeDownloadPercent(0, total) });
        } else if (ev.event === "Progress") {
          downloaded += ev.data.chunkLength;
          emit({ ...base, status: "downloading", downloadedBytes: downloaded, totalBytes: total, percent: computeDownloadPercent(downloaded, total) });
        } else if (ev.event === "Finished") {
          emit({ ...base, status: "installing", downloadedBytes: downloaded, totalBytes: total, percent: 100 });
        }
      }, { timeout: 120_000 });
      pending = null;
      emit({ ...base, status: "ready", downloadedBytes: downloaded, totalBytes: total, percent: 100 });
      await relaunch();
    } catch (err) {
      emit({
        ...base,
        status: "error",
        downloadedBytes: downloaded,
        totalBytes: total,
        percent: computeDownloadPercent(downloaded, total),
        error: formatUpdaterError(err),
      });
    } finally {
      busy = false;
    }
  };

  const relaunchApp = async (): Promise<void> => {
    if (isTauri()) await relaunch();
  };

  return {
    checkUpdate,
    installUpdate,
    relaunchApp,
    dispose: () => { disposed = true; releasePending(); },
  };
}
