import { describe, expect, test } from "bun:test";
import type { Subscription } from "../mygo";
import { DEFAULT_CONNECTION_VIEW_STATE, sanitizeConnectionViewState } from "./connectionViewState";
import { resolveMessageTopicColor } from "./topicColors";
import { applyLocalTreeReorder, computeTreeDrop, isDescendantFolder } from "./treeOrder";

describe("treeOrder helpers", () => {
  const folders = [
    { id: 1, parentId: 0, position: 0 },
    { id: 2, parentId: 1, position: 0 },
    { id: 3, parentId: 0, position: 1 },
  ];
  const entries = [
    { id: 101, folderId: 1, position: 0 },
    { id: 102, folderId: 1, position: 1 },
    { id: 103, folderId: 3, position: 0 },
  ];

  test("detects descendant folder cycles", () => {
    expect(isDescendantFolder(folders, 1, 2)).toBe(true);
    expect(isDescendantFolder(folders, 1, 1)).toBe(true);
    expect(isDescendantFolder(folders, 2, 1)).toBe(false);
    expect(isDescendantFolder(folders, 1, 3)).toBe(false);
  });

  test("reorders siblings before and after within same folder", () => {
    const plan = computeTreeDrop(
      folders,
      entries,
      { kind: "entry", id: 102 },
      { kind: "entry", id: 101 },
      "before",
    );
    expect(plan).toEqual({
      kind: "entry",
      id: 102,
      targetParentId: 1,
      orderedIds: [102, 101],
    });

    const applied = applyLocalTreeReorder(folders, entries, plan!);
    const folder1Entries = applied.entries.filter((e) => e.folderId === 1);
    expect(folder1Entries.map((e) => e.id)).toEqual([102, 101]);
    expect(folder1Entries.map((e) => e.position)).toEqual([0, 1]);
  });

  test("moves entry inside target folder and root canvas", () => {
    const intoFolder3 = computeTreeDrop(
      folders,
      entries,
      { kind: "entry", id: 101 },
      { kind: "folder", id: 3 },
      "inside",
    );
    expect(intoFolder3).toEqual({
      kind: "entry",
      id: 101,
      targetParentId: 3,
      orderedIds: [103, 101],
    });

    const intoRoot = computeTreeDrop(
      folders,
      entries,
      { kind: "entry", id: 101 },
      { kind: "root" },
      "inside",
    );
    expect(intoRoot).toEqual({
      kind: "entry",
      id: 101,
      targetParentId: 0,
      orderedIds: [101],
    });
  });

  test("rejects dropping a folder into its own descendant or no-op position", () => {
    expect(
      computeTreeDrop(
        folders,
        entries,
        { kind: "folder", id: 1 },
        { kind: "folder", id: 2 },
        "inside",
      ),
    ).toBeNull();

    expect(
      computeTreeDrop(
        folders,
        entries,
        { kind: "entry", id: 101 },
        { kind: "entry", id: 102 },
        "before",
      ),
    ).toBeNull();
  });
});

describe("resolveMessageTopicColor", () => {
  const baseSub = (overrides: Partial<Subscription>): Subscription => ({
    id: 1,
    connectionId: 1,
    folderId: 0,
    topicFilter: "sensors/#",
    qos: 0,
    alias: "",
    enabled: true,
    color: "",
    position: 0,
    ...overrides,
  });

  test("prefers exact colored subscription over wildcard and enabled over disabled", () => {
    const subs: Subscription[] = [
      baseSub({ id: 1, topicFilter: "sensors/#", color: "blue", enabled: true }),
      baseSub({ id: 2, topicFilter: "sensors/line-a/temp", color: "red", enabled: true }),
      baseSub({ id: 3, topicFilter: "alerts/#", color: "orange", enabled: false }),
    ];

    expect(resolveMessageTopicColor("sensors/line-a/temp", subs)).toBe("red");
    expect(resolveMessageTopicColor("sensors/line-b/humidity", subs)).toBe("blue");
    expect(resolveMessageTopicColor("alerts/high", subs)).toBe("orange");
    expect(resolveMessageTopicColor("other/topic", subs)).toBe("");
  });
});

describe("sanitizeConnectionViewState", () => {
  test("sanitizes invalid fields and restores valid persisted state", () => {
    const restored = sanitizeConnectionViewState({
      topicSelection: { kind: "entry", id: 42 },
      topicSearch: "temp",
      subscriptionDisplayMode: "alias",
      collapsedTopicFolderIds: [3, 3, -1, 7],
      messageSearch: "alarm",
      directionFilter: "received",
      payloadFormat: "hex",
      defaultCollapsed: true,
      collapseOverrides: { "m-1": true, bad: "nope" },
      expandedLongIds: { "m-2": true },
    });

    expect(restored).toEqual({
      topicSelection: { kind: "entry", id: 42 },
      topicSearch: "temp",
      subscriptionDisplayMode: "alias",
      collapsedTopicFolderIds: [3, 7],
      messageSearch: "alarm",
      searchMode: "text",
      timeRange: { preset: "all", startMs: null, endMs: null },
      directionFilter: "received",
      payloadFormat: "hex",
      messageViewMode: "stream",
      defaultCollapsed: true,
      collapseOverrides: { "m-1": true },
      expandedLongIds: { "m-2": true },
    });

    expect(sanitizeConnectionViewState({ messageViewMode: "tree" }).messageViewMode).toBe("tree");
    expect(sanitizeConnectionViewState({ subscriptionDisplayMode: "topic" }).subscriptionDisplayMode).toBe("topic");
    expect(sanitizeConnectionViewState({ subscriptionDisplayMode: "invalid" }).subscriptionDisplayMode).toBeNull();
    expect(sanitizeConnectionViewState("corrupted")).toEqual(DEFAULT_CONNECTION_VIEW_STATE);
  });
});
