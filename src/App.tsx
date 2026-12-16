import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { MasonProvider } from "@mason-ui/react/provider";
import { setMasonStoneFinish, setMasonTheme } from "@mason-ui/react/theme";
import type { AppSettings, SettingsSection, WindowMode } from "@/types/app";
import { defaultSettings, getSettings, onSettingsUpdated, openOnboardingWindow, openSettingsWindow, updateSettings } from "@/bridge/tauri";
import { I18nProvider, localeTag, normalizeLanguage, setActiveLang } from "@/i18n";

const LauncherView = lazy(() => import("@/components/LauncherView").then((m) => ({ default: m.LauncherView })));
const WordEditorWindow = lazy(() => import("@/editors/word/WordEditorWindow").then((m) => ({ default: m.WordEditorWindow })));
const SheetEditorWindow = lazy(() => import("@/editors/sheet/SheetEditorWindow").then((m) => ({ default: m.SheetEditorWindow })));
const SlidesEditorWindow = lazy(() => import("@/editors/slides/SlidesEditorWindow").then((m) => ({ default: m.SlidesEditorWindow })));
const SettingsWindow = lazy(() => import("@/components/SettingsWindow").then((m) => ({ default: m.SettingsWindow })));
const OnboardingWindow = lazy(() => import("@/components/OnboardingWindow").then((m) => ({ default: m.OnboardingWindow })));

const VALID_MODES = new Set<WindowMode>(["word", "sheet", "slides", "settings", "onboarding"]);
const VALID_SECS = new Set<SettingsSection>(["ai", "associations", "shortcuts"]);

const resolveDark = (theme: AppSettings["theme"]) =>
  theme === "dark" ? true : theme === "light" ? false : (window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false);

export function App() {
  const params = useMemo(() => {
    const q = new URLSearchParams(window.location.search);
    const m = q.get("mode") as WindowMode;
    const s = q.get("section") as SettingsSection;
    return {
      mode: VALID_MODES.has(m) ? m : ("launcher" as WindowMode),
      path: q.get("path"),
      section: VALID_SECS.has(s) ? s : ("general" as SettingsSection),
    };
  }, []);

  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  const [isDark, setIsDark] = useState(() => resolveDark("system"));
  const lang = normalizeLanguage(settings.language);

  useEffect(() => {
    setActiveLang(lang);
    document.documentElement.lang = localeTag(lang);
  }, [lang]);

  useEffect(() => {
    let alive = true;
    getSettings().then((s) => alive && setSettings({ ...defaultSettings(), ...s, language: normalizeLanguage(s.language) }));
    const unsub = onSettingsUpdated((s) => alive && setSettings({ ...defaultSettings(), ...s, language: normalizeLanguage(s.language) }));
    return () => { alive = false; unsub(); };
  }, []);

  useEffect(() => {
    if (params.mode === "settings") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ",") { e.preventDefault(); openSettingsWindow("general"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [params.mode]);

  useEffect(() => {
    const apply = () => {
      const dark = resolveDark(settings.theme);
      setIsDark(dark);
      document.documentElement.classList.toggle("dark", dark);
      document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
      document.documentElement.setAttribute("data-mason-theme", dark ? "dark" : "light");
      setMasonTheme(settings.theme);
      setMasonStoneFinish(dark ? "basalt" : "limestone");
    };
    apply();
    if (settings.theme === "system") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
  }, [settings.theme]);

  const saveSettings = async (next: AppSettings) => { setSettings(next); await updateSettings(next); };

  return (
    <I18nProvider language={lang}>
      <MasonProvider locale={localeTag(lang)} toaster={{ position: "bottom-right" }}>
        <Suspense fallback={<div className="h-screen w-screen bg-mason-canvas" />}>
          {params.mode === "word" && <WordEditorWindow initialPath={params.path} settings={settings} onOpenSettings={() => openSettingsWindow("ai")} />}
          {params.mode === "sheet" && <SheetEditorWindow initialPath={params.path} settings={settings} isDark={isDark} onOpenSettings={() => openSettingsWindow("ai")} />}
          {params.mode === "slides" && <SlidesEditorWindow initialPath={params.path} settings={settings} onOpenSettings={() => openSettingsWindow("ai")} />}
          {params.mode === "launcher" && (
            <LauncherView
              settings={settings}
              isDark={isDark}
              onToggleTheme={() => saveSettings({ ...settings, theme: isDark ? "light" : "dark" })}
              onOpenSettings={(sec) => openSettingsWindow(sec ?? "general")}
              onOpenOnboarding={openOnboardingWindow}
              onRemoveRecent={(path) => saveSettings({ ...settings, recentFiles: settings.recentFiles.filter((f) => f.path !== path) })}
            />
          )}
          {params.mode === "settings" && <SettingsWindow initialSection={params.section} settings={settings} onSave={saveSettings} />}
          {params.mode === "onboarding" && <OnboardingWindow settings={settings} onUpdateSettings={saveSettings} />}
        </Suspense>
      </MasonProvider>
    </I18nProvider>
  );
}
export default App;
