import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { AppLanguage } from "@/types/app";
import { enMessages, type MessageKey } from "./en";
import { zhMessages } from "./zh";

export type { MessageKey };

const CATALOGS: Record<AppLanguage, Record<MessageKey, string>> = {
  en: enMessages,
  zh: zhMessages,
};

let activeLang: AppLanguage = "en";

export function normalizeLanguage(raw?: string | null): AppLanguage {
  return raw === "zh" || raw?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function getActiveLang(): AppLanguage {
  return activeLang;
}

export function setActiveLang(lang: AppLanguage): void {
  activeLang = normalizeLanguage(lang);
}

export function localeTag(lang: AppLanguage): string {
  return lang === "zh" ? "zh-CN" : "en-US";
}

export function tr(
  lang: AppLanguage,
  key: MessageKey,
  vars?: Record<string, string | number>
): string {
  const dict = CATALOGS[lang] ?? enMessages;
  const template = dict[key] ?? enMessages[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k: string) =>
    vars[k] !== undefined ? String(vars[k]) : `{${k}}`
  );
}

interface I18nContextValue {
  lang: AppLanguage;
  locale: string;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  locale: "en-US",
  t: (key, vars) => tr("en", key, vars),
});

export function I18nProvider({ language, children }: { language: AppLanguage; children: ReactNode }) {
  const lang = normalizeLanguage(language);
  activeLang = lang;
  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      locale: localeTag(lang),
      t: (key, vars) => tr(lang, key, vars),
    }),
    [lang]
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
