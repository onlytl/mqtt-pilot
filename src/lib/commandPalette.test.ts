import { describe, expect, test } from "bun:test";
import {
  buildPaletteSections,
  formatShortcutTokens,
  matchesShortcut,
  type CommandPaletteItem,
} from "./commandPalette";

const noop = () => {};

describe("commandPalette shortcut formatting & matching", () => {
  test("formats modifier keys per platform", () => {
    expect(formatShortcutTokens({ key: "k", mod: true }, false)).toEqual(["Ctrl", "K"]);
    expect(formatShortcutTokens({ key: "k", mod: true }, true)).toEqual(["⌘", "K"]);
    expect(formatShortcutTokens({ key: "t", mod: true, shift: true }, false)).toEqual([
      "Ctrl",
      "Shift",
      "T",
    ]);
    expect(formatShortcutTokens({ key: "Enter", mod: true }, true)).toEqual(["⌘", "↵"]);
  });

  test("matches keyboard events strictly against modifiers and key/code", () => {
    const ctrlK = {
      key: "k",
      code: "KeyK",
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    };
    expect(matchesShortcut(ctrlK, { key: "k", mod: true }, false)).toBe(true);
    expect(matchesShortcut(ctrlK, { key: "k", mod: true }, true)).toBe(false);
    expect(matchesShortcut(ctrlK, { key: "k", mod: true, shift: true }, false)).toBe(false);

    const cmdSlash = {
      key: "?",
      code: "Slash",
      ctrlKey: false,
      metaKey: true,
      shiftKey: false,
      altKey: false,
    };
    expect(matchesShortcut(cmdSlash, { key: "/", mod: true }, true)).toBe(true);
  });
});

describe("commandPalette filtering, scoring & recent promotion", () => {
  const sampleItems: CommandPaletteItem[] = [
    {
      id: "conn:1",
      category: "connections",
      title: "Production EMQX",
      subtitle: "mqtts://broker.prod.internal:8883",
      keywords: ["prod", "emqx", "tls"],
      onRun: noop,
    },
    {
      id: "conn:2",
      category: "connections",
      title: "Local Mosquitto",
      subtitle: "mqtt://127.0.0.1:1883",
      keywords: ["local", "dev"],
      onRun: noop,
    },
    {
      id: "act:backup",
      category: "actions",
      title: "立即创建本地备份",
      subtitle: "Create Local Backup Snapshot",
      keywords: ["backup", "snapshot", "备份"],
      onRun: noop,
    },
    {
      id: "pref:dark",
      category: "preferences",
      title: "主题：深色",
      subtitle: "Theme: Dark",
      keywords: ["theme", "dark", "主题", "深色"],
      onRun: noop,
    },
  ];

  test("promotes matching recent IDs when query is empty", () => {
    const sections = buildPaletteSections(sampleItems, "", ["act:backup", "conn:2"]);
    expect(sections[0]?.category).toBe("recent");
    expect(sections[0]?.items.map((i) => i.id)).toEqual(["act:backup", "conn:2"]);
    expect(sections.some((s) => s.category === "connections")).toBe(true);
  });

  test("matches multi-token, English keyword, and Chinese text queries accurately", () => {
    const prodSections = buildPaletteSections(sampleItems, "emqx prod");
    expect(prodSections).toHaveLength(1);
    expect(prodSections[0]?.items[0]?.id).toBe("conn:1");

    const backupSections = buildPaletteSections(sampleItems, "备份");
    expect(backupSections).toHaveLength(1);
    expect(backupSections[0]?.items[0]?.id).toBe("act:backup");

    const fuzzySections = buildPaletteSections(sampleItems, "lmosq");
    expect(fuzzySections[0]?.items[0]?.id).toBe("conn:2");

    expect(buildPaletteSections(sampleItems, "nonexistent-xyz")).toEqual([]);
  });
});
