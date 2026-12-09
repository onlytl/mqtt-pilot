import { normalizeAppIconColor, type AppIconColor } from "./appIcon";
import type { AppLocale } from "./i18n";

export type Appearance = "system" | "light" | "dark";
export type DefaultMessageDisplay = "expanded" | "collapsed";
export type SubscriptionDisplayMode = "topic" | "alias";
export type NotificationLevel = "all" | "errors" | "off";
export type NotificationPosition = "bottomEnd" | "bottomStart" | "topEnd" | "topStart";
export type UiDensity = "compact" | "standard" | "comfortable";
export type TimestampFormat = "full" | "timeMs" | "relative";
export type PublishShortcutMode = "ctrlEnter" | "enter";

export interface AppSettings {
  language: AppLocale;
  appearance: Appearance;
  appIconColor: AppIconColor;
  animationsEnabled: boolean;
  uiFont: string;
  messageFont: string;
  messageFontSize: number;
  uiDensity: UiDensity;
  defaultMessageDisplay: DefaultMessageDisplay;
  defaultSubscriptionDisplay: SubscriptionDisplayMode;
  maxMessages: number;
  unlimitedMessages: boolean;
  timestampFormat: TimestampFormat;
  longPayloadThreshold: number;
  jsonIndent: 2 | 4;
  defaultProtocolVersion: "5.0" | "3.1.1";
  defaultKeepAlive: number;
  defaultConnectTimeout: number;
  defaultClientIdPrefix: string;
  publishShortcutMode: PublishShortcutMode;
  clearPayloadAfterPublish: boolean;
  defaultPublishQos: 0 | 1 | 2;
  restoreTabsOnStartup: boolean;
  autoReconnectLastActive: boolean;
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
  messageFontSize: 12,
  uiDensity: "standard",
  defaultMessageDisplay: "expanded",
  defaultSubscriptionDisplay: "topic",
  maxMessages: 500,
  unlimitedMessages: false,
  timestampFormat: "full",
  longPayloadThreshold: 12000,
  jsonIndent: 2,
  defaultProtocolVersion: "5.0",
  defaultKeepAlive: 60,
  defaultConnectTimeout: 10,
  defaultClientIdPrefix: "mqtt-pilot-",
  publishShortcutMode: "ctrlEnter",
  clearPayloadAfterPublish: false,
  defaultPublishQos: 0,
  restoreTabsOnStartup: true,
  autoReconnectLastActive: false,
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
      messageFontSize:
        typeof parsed.messageFontSize === "number" &&
        Number.isFinite(parsed.messageFontSize)
          ? Math.min(16, Math.max(11, Math.round(parsed.messageFontSize)))
          : DEFAULT_SETTINGS.messageFontSize,
      uiDensity:
        parsed.uiDensity === "compact" || parsed.uiDensity === "comfortable"
          ? parsed.uiDensity
          : DEFAULT_SETTINGS.uiDensity,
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
      timestampFormat:
        parsed.timestampFormat === "timeMs" || parsed.timestampFormat === "relative"
          ? parsed.timestampFormat
          : DEFAULT_SETTINGS.timestampFormat,
      longPayloadThreshold:
        typeof parsed.longPayloadThreshold === "number" &&
        Number.isFinite(parsed.longPayloadThreshold)
          ? Math.min(100000, Math.max(1000, Math.round(parsed.longPayloadThreshold)))
          : DEFAULT_SETTINGS.longPayloadThreshold,
      jsonIndent: parsed.jsonIndent === 4 ? 4 : DEFAULT_SETTINGS.jsonIndent,
      defaultProtocolVersion:
        parsed.defaultProtocolVersion === "3.1.1"
          ? "3.1.1"
          : DEFAULT_SETTINGS.defaultProtocolVersion,
      defaultKeepAlive:
        typeof parsed.defaultKeepAlive === "number" &&
        Number.isFinite(parsed.defaultKeepAlive)
          ? Math.min(65535, Math.max(0, Math.round(parsed.defaultKeepAlive)))
          : DEFAULT_SETTINGS.defaultKeepAlive,
      defaultConnectTimeout:
        typeof parsed.defaultConnectTimeout === "number" &&
        Number.isFinite(parsed.defaultConnectTimeout)
          ? Math.min(300, Math.max(1, Math.round(parsed.defaultConnectTimeout)))
          : DEFAULT_SETTINGS.defaultConnectTimeout,
      defaultClientIdPrefix:
        typeof parsed.defaultClientIdPrefix === "string" && parsed.defaultClientIdPrefix.trim() !== ""
          ? parsed.defaultClientIdPrefix.trim().slice(0, 32)
          : DEFAULT_SETTINGS.defaultClientIdPrefix,
      publishShortcutMode:
        parsed.publishShortcutMode === "enter" ? "enter" : DEFAULT_SETTINGS.publishShortcutMode,
      clearPayloadAfterPublish:
        typeof parsed.clearPayloadAfterPublish === "boolean"
          ? parsed.clearPayloadAfterPublish
          : DEFAULT_SETTINGS.clearPayloadAfterPublish,
      defaultPublishQos:
        parsed.defaultPublishQos === 1 || parsed.defaultPublishQos === 2
          ? parsed.defaultPublishQos
          : DEFAULT_SETTINGS.defaultPublishQos,
      restoreTabsOnStartup:
        typeof parsed.restoreTabsOnStartup === "boolean"
          ? parsed.restoreTabsOnStartup
          : DEFAULT_SETTINGS.restoreTabsOnStartup,
      autoReconnectLastActive:
        typeof parsed.autoReconnectLastActive === "boolean"
          ? parsed.autoReconnectLastActive
          : DEFAULT_SETTINGS.autoReconnectLastActive,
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

export interface RuntimeEnvironmentInfo {
  webViewSummary: string;
  screenInfo: string;
}

export function parseRuntimeEnvironment(): RuntimeEnvironmentInfo {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  let webViewSummary = "Desktop WebView";
  const edgeMatch = ua.match(/Edg(?:A|iOS)?\/([\d.]+)/);
  const chromeMatch = ua.match(/Chrome\/([\d.]+)/);
  const safariMatch = ua.match(/Version\/([\d.]+).*Safari/);
  const webkitMatch = ua.match(/AppleWebKit\/([\d.]+)/);
  if (edgeMatch) {
    webViewSummary = `Edge WebView2 ${edgeMatch[1]}`;
  } else if (chromeMatch) {
    webViewSummary = `Chromium ${chromeMatch[1]}`;
  } else if (safariMatch) {
    webViewSummary = `WebKit / Safari ${safariMatch[1]}`;
  } else if (webkitMatch) {
    webViewSummary = `WebKit ${webkitMatch[1]}`;
  }

  let screenInfo = "Unknown";
  if (typeof window !== "undefined" && typeof window.screen !== "undefined") {
    const dpr = Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1;
    screenInfo = `${window.screen.width}x${window.screen.height} @ ${dpr.toFixed(dpr % 1 === 0 ? 0 : 2)}x`;
  }
  return { webViewSummary, screenInfo };
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export interface SupportInfoDetails {
  version: string;
  os: string;
  arch: string;
  goVersion?: string;
  mygoVersion?: string;
  gitCommit?: string;
  buildTime?: string;
  dataDir?: string;
  dbSizeBytes?: number;
  schemaVersion?: number;
  connectionCount?: number;
  subscriptionCount?: number;
  messageCount?: number;
  templateCount?: number;
}

export function formatSupportInfoText(
  info: SupportInfoDetails,
  settings: Pick<AppSettings, "language" | "appearance" | "uiDensity" | "developerMode">,
  runtimeEnv: RuntimeEnvironmentInfo = parseRuntimeEnvironment(),
): string {
  const lines = [
    `MQTT Pilot v${info.version}`,
    `OS: ${info.os} (${info.arch})`,
  ];
  if (info.goVersion) lines.push(`Go: ${info.goVersion}`);
  if (info.mygoVersion) lines.push(`MyGo: ${info.mygoVersion}`);
  if (info.gitCommit || info.buildTime) {
    lines.push(
      `Build: ${[info.gitCommit, info.buildTime].filter(Boolean).join(" / ")}`,
    );
  }
  lines.push(`WebView: ${runtimeEnv.webViewSummary}`);
  lines.push(`Display: ${runtimeEnv.screenInfo}`);
  lines.push(
    `Preferences: locale=${settings.language}, theme=${settings.appearance}, density=${settings.uiDensity}, devMode=${settings.developerMode ? "on" : "off"}`,
  );
  return lines.join("\n");
}

export function buildGitHubIssueUrl(repoUrl: string, supportInfoText: string): string {
  const base = repoUrl.replace(/\/+$/, "");
  const body = [
    "### Description",
    "<!-- Please describe the issue or suggestion here -->",
    "",
    "### Environment / Support Info",
    "```text",
    supportInfoText,
    "```",
  ].join("\n");
  return `${base}/issues/new?body=${encodeURIComponent(body)}`;
}

const SENSITIVE_PROP_KEYS = [
  "auth",
  "token",
  "secret",
  "password",
  "passwd",
  "cookie",
  "key",
  "sig",
  "credential",
];

function isSensitivePropKey(key: string): boolean {
  const lower = key.trim().toLowerCase();
  if (!lower) return false;
  return SENSITIVE_PROP_KEYS.some((tok) => lower.includes(tok));
}

export function sanitizeWorkspaceJsonForExport(rawJson: string): string {
  const parsed = JSON.parse(rawJson) as {
    connections?: Array<
      Record<string, unknown> & {
        password?: string;
        wsHeaders?: Array<{ key: string; value: string }>;
        connectUserProperties?: Array<{ key: string; value: string }>;
      }
    >;
  };
  if (Array.isArray(parsed.connections)) {
    parsed.connections = parsed.connections.map((conn) => ({
      ...conn,
      password: conn.password ? "***REDACTED***" : conn.password,
      wsHeaders: Array.isArray(conn.wsHeaders)
        ? conn.wsHeaders.map((h) =>
            isSensitivePropKey(h.key) && h.value ? { ...h, value: "***REDACTED***" } : h,
          )
        : conn.wsHeaders,
      connectUserProperties: Array.isArray(conn.connectUserProperties)
        ? conn.connectUserProperties.map((p) =>
            isSensitivePropKey(p.key) && p.value ? { ...p, value: "***REDACTED***" } : p,
          )
        : conn.connectUserProperties,
    }));
  }
  return JSON.stringify(parsed, null, 2);
}
