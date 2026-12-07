import { normalizeAppIconColor, type AppIconColor } from "./appIcon";
import type { AppLocale } from "./i18n";

export type Appearance = "system" | "light" | "dark";
export type DefaultMessageDisplay = "expanded" | "collapsed";
export type SubscriptionDisplayMode = "topic" | "alias";
export type NotificationLevel = "all" | "errors" | "off";
export type NotificationPosition = "bottomEnd" | "bottomStart" | "topEnd" | "topStart";

export interface AppSettings {
  language: AppLocale;
  appearance: Appearance;
  appIconColor: AppIconColor;
  animationsEnabled: boolean;
  uiFont: string;
  messageFont: string;
  defaultMessageDisplay: DefaultMessageDisplay;
  defaultSubscriptionDisplay: SubscriptionDisplayMode;
  maxMessages: number;
  unlimitedMessages: boolean;
  notificationLevel: NotificationLevel;
  notificationPosition: NotificationPosition;
  notificationDurationMs: number;
  notificationMaxVisible: number;
  autoCheckUpdates: boolean;
  developerMode: boolean;
}

export const SETTINGS_STORAGE_KEY = "mqtt-pilot.settings.v1";
const LEGACY_APPEARANCE_KEY = "mqtt-pilot.appearance";

export const DEFAULT_SETTINGS: AppSettings = {
  language: "zh-CN",
  appearance: "system",
  appIconColor: "default",
  animationsEnabled: true,
  uiFont: "",
  messageFont: "",
  defaultMessageDisplay: "expanded",
  defaultSubscriptionDisplay: "topic",
  maxMessages: 500,
  unlimitedMessages: false,
  notificationLevel: "all",
  notificationPosition: "bottomEnd",
  notificationDurationMs: 5000,
  notificationMaxVisible: 3,
  autoCheckUpdates: true,
  developerMode: false,
};

export const FALLBACK_UI_FONTS = [
  "Microsoft YaHei UI",
  "PingFang SC",
  "Segoe UI",
  "Figtree",
  "Inter",
  "Noto Sans SC",
  "Arial",
];

export const FALLBACK_MESSAGE_FONTS = [
  "Cascadia Mono",
  "Consolas",
  "JetBrains Mono",
  "SF Mono",
  "Fira Code",
  "Monaco",
  "Courier New",
];

export function loadSettings(): AppSettings {
  let legacyAppearance: Appearance | undefined;
  try {
    const legacy = localStorage.getItem(LEGACY_APPEARANCE_KEY);
    if (legacy === "light" || legacy === "dark" || legacy === "system") {
      legacyAppearance = legacy;
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }

  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_SETTINGS,
        appearance: legacyAppearance ?? DEFAULT_SETTINGS.appearance,
      };
    }
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      language: parsed.language === "en-US" ? "en-US" : "zh-CN",
      appearance:
        parsed.appearance === "light" || parsed.appearance === "dark" || parsed.appearance === "system"
          ? parsed.appearance
          : (legacyAppearance ?? DEFAULT_SETTINGS.appearance),
      appIconColor: normalizeAppIconColor(parsed.appIconColor),
      animationsEnabled:
        typeof parsed.animationsEnabled === "boolean"
          ? parsed.animationsEnabled
          : DEFAULT_SETTINGS.animationsEnabled,
      uiFont: typeof parsed.uiFont === "string" ? parsed.uiFont : "",
      messageFont: typeof parsed.messageFont === "string" ? parsed.messageFont : "",
      defaultMessageDisplay:
        parsed.defaultMessageDisplay === "collapsed" ? "collapsed" : "expanded",
      defaultSubscriptionDisplay:
        parsed.defaultSubscriptionDisplay === "alias" ? "alias" : "topic",
      maxMessages:
        typeof parsed.maxMessages === "number" &&
        Number.isFinite(parsed.maxMessages) &&
        parsed.maxMessages >= 10
          ? Math.round(parsed.maxMessages)
          : DEFAULT_SETTINGS.maxMessages,
      unlimitedMessages:
        typeof parsed.unlimitedMessages === "boolean"
          ? parsed.unlimitedMessages
          : DEFAULT_SETTINGS.unlimitedMessages,
      notificationLevel:
        parsed.notificationLevel === "errors" || parsed.notificationLevel === "off"
          ? parsed.notificationLevel
          : DEFAULT_SETTINGS.notificationLevel,
      notificationPosition:
        parsed.notificationPosition === "bottomStart" ||
        parsed.notificationPosition === "topEnd" ||
        parsed.notificationPosition === "topStart"
          ? parsed.notificationPosition
          : DEFAULT_SETTINGS.notificationPosition,
      notificationDurationMs:
        typeof parsed.notificationDurationMs === "number" &&
        Number.isFinite(parsed.notificationDurationMs) &&
        parsed.notificationDurationMs >= 1000 &&
        parsed.notificationDurationMs <= 15000
          ? Math.round(parsed.notificationDurationMs)
          : DEFAULT_SETTINGS.notificationDurationMs,
      notificationMaxVisible:
        typeof parsed.notificationMaxVisible === "number" &&
        Number.isFinite(parsed.notificationMaxVisible)
          ? Math.min(5, Math.max(1, Math.round(parsed.notificationMaxVisible)))
          : DEFAULT_SETTINGS.notificationMaxVisible,
      autoCheckUpdates:
        typeof parsed.autoCheckUpdates === "boolean"
          ? parsed.autoCheckUpdates
          : DEFAULT_SETTINGS.autoCheckUpdates,
      developerMode:
        typeof parsed.developerMode === "boolean"
          ? parsed.developerMode
          : DEFAULT_SETTINGS.developerMode,
    };
  } catch {
    return {
      ...DEFAULT_SETTINGS,
      appearance: legacyAppearance ?? DEFAULT_SETTINGS.appearance,
    };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    localStorage.setItem(LEGACY_APPEARANCE_KEY, settings.appearance);
  } catch {
    // Settings still apply to the current active window.
  }
}

function quoteFontName(name: string): string {
  const safe = name.replace(/["\\]/g, "");
  return /[\s,]/.test(safe) ? `"${safe}"` : safe;
}

const DEFAULT_UI_FONT_STACK =
  'Figtree, -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei UI", "PingFang SC", Roboto, Helvetica, Arial, sans-serif';
const DEFAULT_MESSAGE_FONT_STACK =
  'ui-monospace, "SF Mono", "Cascadia Mono", Consolas, Monaco, "Courier New", monospace';

export function resolveUiFontCss(font: string): string {
  const trimmed = font.trim();
  return trimmed ? `${quoteFontName(trimmed)}, ${DEFAULT_UI_FONT_STACK}` : DEFAULT_UI_FONT_STACK;
}

export function resolveMessageFontCss(font: string): string {
  const trimmed = font.trim();
  return trimmed
    ? `${quoteFontName(trimmed)}, ${DEFAULT_MESSAGE_FONT_STACK}`
    : DEFAULT_MESSAGE_FONT_STACK;
}
