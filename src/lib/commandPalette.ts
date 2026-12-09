import type { I18nKey } from "./i18n";

export interface ShortcutKeySpec {
  key: string;
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
  labelOverride?: string;
}

export type ShortcutGroup = "navigation" | "connections" | "messages" | "system";

export interface ShortcutCatalogEntry {
  id: string;
  group: ShortcutGroup;
  labelKey: I18nKey;
  spec: ShortcutKeySpec;
}

export type CommandPaletteCategory =
  | "recent"
  | "connections"
  | "topics"
  | "actions"
  | "preferences";

export interface CommandPaletteItem {
  id: string;
  category: Exclude<CommandPaletteCategory, "recent">;
  title: string;
  subtitle?: string;
  keywords?: string[];
  shortcut?: ShortcutKeySpec;
  statusDot?: "connected" | "connecting" | "disconnected";
  active?: boolean;
  onRun: () => void;
  onAltRun?: () => void;
}

export interface PaletteGroupSection {
  category: CommandPaletteCategory;
  items: CommandPaletteItem[];
}

const RECENT_COMMANDS_KEY = "mqtt-pilot.recentCommands.v1";
const MAX_RECENT_COMMANDS = 6;

export const KEYBOARD_SHORTCUTS: readonly ShortcutCatalogEntry[] = [
  // Navigation
  {
    id: "palette",
    group: "navigation",
    labelKey: "shortcuts.item.palette",
    spec: { key: "k", mod: true },
  },
  {
    id: "shortcutsHelp",
    group: "navigation",
    labelKey: "shortcuts.item.shortcutsHelp",
    spec: { key: "/", mod: true },
  },
  {
    id: "switchTabNumber",
    group: "navigation",
    labelKey: "shortcuts.item.switchTabNumber",
    spec: { key: "1–9", mod: true, labelOverride: "1–9" },
  },
  {
    id: "closeTab",
    group: "navigation",
    labelKey: "shortcuts.item.closeTab",
    spec: { key: "w", mod: true },
  },
  {
    id: "toggleSplit",
    group: "navigation",
    labelKey: "shortcuts.item.toggleSplit",
    spec: { key: "\\", mod: true },
  },
  {
    id: "toggleConnectionsSidebar",
    group: "navigation",
    labelKey: "shortcuts.item.toggleConnectionsSidebar",
    spec: { key: "b", mod: true },
  },
  // Connections
  {
    id: "newConnection",
    group: "connections",
    labelKey: "shortcuts.item.newConnection",
    spec: { key: "n", mod: true },
  },
  {
    id: "toggleConnect",
    group: "connections",
    labelKey: "shortcuts.item.toggleConnect",
    spec: { key: "c", mod: true, shift: true },
  },
  {
    id: "openCodecs",
    group: "connections",
    labelKey: "shortcuts.item.openCodecs",
    spec: { key: "b", mod: true, shift: true },
  },
  // Messages & Publish
  {
    id: "focusSearch",
    group: "messages",
    labelKey: "shortcuts.item.focusSearch",
    spec: { key: "f", mod: true },
  },
  {
    id: "togglePublish",
    group: "messages",
    labelKey: "shortcuts.item.togglePublish",
    spec: { key: "j", mod: true },
  },
  {
    id: "publishNow",
    group: "messages",
    labelKey: "shortcuts.item.publishNow",
    spec: { key: "Enter", mod: true },
  },
  {
    id: "toggleTopicTree",
    group: "messages",
    labelKey: "shortcuts.item.toggleTopicTree",
    spec: { key: "t", mod: true, shift: true },
  },
  {
    id: "togglePause",
    group: "messages",
    labelKey: "shortcuts.item.togglePause",
    spec: { key: "m", mod: true, shift: true },
  },
  {
    id: "clearMessages",
    group: "messages",
    labelKey: "shortcuts.item.clearMessages",
    spec: { key: "k", mod: true, shift: true },
  },
  // System
  {
    id: "settings",
    group: "system",
    labelKey: "shortcuts.item.settings",
    spec: { key: ",", mod: true },
  },
  {
    id: "devTools",
    group: "system",
    labelKey: "shortcuts.item.devTools",
    spec: { key: "F12" },
  },
];

export const SHORTCUT_BY_ID: Record<string, ShortcutKeySpec> = Object.fromEntries(
  KEYBOARD_SHORTCUTS.map((entry) => [entry.id, entry.spec]),
);

/** Detects whether the active UI platform uses macOS Command modifier semantics. */
export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const platform = navigator.platform || "";
  const ua = navigator.userAgent || "";
  return /mac/i.test(platform) || /mac os x/i.test(ua);
}

/** Formats a shortcut specification into ordered display keycap tokens. */
export function formatShortcutTokens(spec: ShortcutKeySpec, isMac = isMacPlatform()): string[] {
  const tokens: string[] = [];
  if (spec.mod) tokens.push(isMac ? "⌘" : "Ctrl");
  if (spec.alt) tokens.push(isMac ? "⌥" : "Alt");
  if (spec.shift) tokens.push(isMac ? "⇧" : "Shift");

  if (spec.labelOverride) {
    tokens.push(spec.labelOverride);
  } else if (spec.key === "Enter") {
    tokens.push("↵");
  } else if (spec.key === "Escape") {
    tokens.push("Esc");
  } else if (spec.key.length === 1) {
    tokens.push(spec.key.toUpperCase());
  } else {
    tokens.push(spec.key);
  }
  return tokens;
}

/** Returns true if a keyboard event matches the specified modifier+key combination. */
export function matchesShortcut(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
  spec: ShortcutKeySpec,
  isMac = isMacPlatform(),
): boolean {
  const wantMod = Boolean(spec.mod);
  const wantShift = Boolean(spec.shift);
  const wantAlt = Boolean(spec.alt);

  const hasMod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (wantMod !== hasMod) return false;
  if (wantShift !== event.shiftKey) return false;
  if (wantAlt !== event.altKey) return false;

  const targetKey = spec.key.toLowerCase();
  const actualKey = event.key.toLowerCase();
  if (actualKey === targetKey) return true;

  // Handle shifted symbol keys reliably across keyboard layouts (e.g. `,`, `/`, `\`).
  if (targetKey === "\\" && event.code === "Backslash") return true;
  if (targetKey === "/" && event.code === "Slash") return true;
  if (targetKey === "," && event.code === "Comma") return true;
  if (targetKey.length === 1 && targetKey >= "a" && targetKey <= "z") {
    return event.code === `Key${targetKey.toUpperCase()}`;
  }
  return false;
}

/** Returns true if the event target is an active text-editing input or CodeMirror editor. */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof Element === "undefined" || !(target instanceof Element)) {
    return false;
  }
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], .cm-content'),
  );
}

/** Scores a single query token against text (`0` = no match, higher = better match). */
function scoreTokenMatch(haystack: string, token: string): number {
  if (!haystack || !token) return 0;
  if (haystack === token) return 120;
  if (haystack.startsWith(token)) return 95;

  const idx = haystack.indexOf(token);
  if (idx >= 0) {
    const prevChar = idx > 0 ? haystack[idx - 1]! : " ";
    const isBoundary = /[\s/._:\-()[\]]/.test(prevChar);
    return isBoundary ? 75 : 55;
  }

  // Fuzzy subsequence fallback inside the primary string.
  let qi = 0;
  let gapPenalty = 0;
  let lastPos = -1;
  for (let hi = 0; hi < haystack.length && qi < token.length; hi += 1) {
    if (haystack[hi] === token[qi]) {
      if (lastPos >= 0 && hi - lastPos > 1) {
        gapPenalty += Math.min(4, hi - lastPos - 1);
      }
      lastPos = hi;
      qi += 1;
    }
  }
  if (qi === token.length) {
    return Math.max(10, 35 - gapPenalty);
  }
  return 0;
}

function scoreItemMatch(item: CommandPaletteItem, tokens: readonly string[]): number {
  const titleLower = item.title.toLowerCase();
  const subtitleLower = (item.subtitle ?? "").toLowerCase();
  const keywordBlob = (item.keywords ?? []).join(" ").toLowerCase();
  const fullBlob = `${titleLower} ${subtitleLower} ${keywordBlob}`;

  let total = 0;
  for (const token of tokens) {
    const titleScore = scoreTokenMatch(titleLower, token);
    const subScore = subtitleLower ? scoreTokenMatch(subtitleLower, token) * 0.65 : 0;
    const kwScore = keywordBlob ? scoreTokenMatch(keywordBlob, token) * 0.6 : 0;
    const combinedScore = fullBlob.includes(token) ? 30 : 0;
    const best = Math.max(titleScore, subScore, kwScore, combinedScore);
    if (best <= 0) return 0;
    total += best;
  }
  if (item.active) total += 4;
  return total;
}

const CATEGORY_ORDER: readonly CommandPaletteCategory[] = [
  "recent",
  "connections",
  "topics",
  "actions",
  "preferences",
];

/** Filters, ranks, and groups command palette items into ordered display sections. */
export function buildPaletteSections(
  items: readonly CommandPaletteItem[],
  query: string,
  recentIds: readonly string[] = [],
): PaletteGroupSection[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    const byId = new Map<string, CommandPaletteItem>();
    for (const item of items) byId.set(item.id, item);

    const recentItems: CommandPaletteItem[] = [];
    for (const rid of recentIds) {
      const hit = byId.get(rid);
      if (hit) recentItems.push(hit);
      if (recentItems.length >= 5) break;
    }

    const grouped = new Map<CommandPaletteCategory, CommandPaletteItem[]>();
    if (recentItems.length > 0) {
      grouped.set("recent", recentItems);
    }
    for (const item of items) {
      const bucket = grouped.get(item.category);
      if (bucket) bucket.push(item);
      else grouped.set(item.category, [item]);
    }

    const sections: PaletteGroupSection[] = [];
    for (const cat of CATEGORY_ORDER) {
      const list = grouped.get(cat);
      if (list && list.length > 0) {
        sections.push({ category: cat, items: list });
      }
    }
    return sections;
  }

  const scored: { item: CommandPaletteItem; score: number }[] = [];
  for (const item of items) {
    const s = scoreItemMatch(item, tokens);
    if (s > 0) scored.push({ item, score: s });
  }
  scored.sort((a, b) => b.score - a.score);

  const grouped = new Map<CommandPaletteCategory, CommandPaletteItem[]>();
  for (const { item } of scored) {
    const bucket = grouped.get(item.category);
    if (bucket) bucket.push(item);
    else grouped.set(item.category, [item]);
  }

  const sections: PaletteGroupSection[] = [];
  for (const cat of CATEGORY_ORDER) {
    if (cat === "recent") continue;
    const list = grouped.get(cat);
    if (list && list.length > 0) {
      sections.push({ category: cat, items: list });
    }
  }
  return sections;
}

/** Loads recently executed command IDs from `localStorage`. */
export function loadRecentCommandIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_COMMANDS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      .slice(0, MAX_RECENT_COMMANDS);
  } catch {
    return [];
  }
}

/** Prepends `commandId` to recent command history and persists it in `localStorage`. */
export function recordRecentCommandId(commandId: string, prev?: readonly string[]): string[] {
  const base = prev ? [...prev] : loadRecentCommandIds();
  const next = [commandId, ...base.filter((id) => id !== commandId)].slice(0, MAX_RECENT_COMMANDS);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(RECENT_COMMANDS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}
