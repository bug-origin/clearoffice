import type { AiConfig } from "./ai";

export type DocKind = "word" | "sheet" | "slides";
export type WindowMode = "launcher" | "word" | "sheet" | "slides" | "settings" | "onboarding";
export type SettingsSection = "general" | "ai" | "associations" | "shortcuts";
export type ThemeMode = "system" | "light" | "dark";
export type AppLanguage = "en" | "zh";

export interface RecentFile {
  path: string;
  name: string;
  kind: DocKind;
  updatedAt: number;
}

export interface AppSettings {
  theme: ThemeMode;
  language: AppLanguage;
  ai: AiConfig;
  recentFiles: RecentFile[];
  onboardingCompleted: boolean;
}

export interface OpenWindowRequest {
  kind: DocKind;
  path?: string;
}

export interface FileHandlerStatus {
  ext: string;
  uti: string;
  label: string;
  isDefault: boolean;
  currentAppName: string;
}

export interface SystemSetupStatus {
  platform: string;
  isInApplications: boolean;
  applicationsInstalled: boolean;
  currentAppPath: string;
  version: string;
  handlers: FileHandlerStatus[];
}

export interface ConvertResult {
  inputPath: string;
  outputPath: string;
  sourceExt: string;
  targetExt: string;
  outputBytes: number;
  elapsedMs: number;
}
