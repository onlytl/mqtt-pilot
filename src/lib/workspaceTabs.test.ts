import { describe, expect, test } from "bun:test";
import {
  closeAllTabs,
  closeConnectionTab,
  closeOtherTabs,
  closeSplitView,
  DEFAULT_WORKSPACE_TABS_STATE,
  getFocusedConnectionId,
  normalizeWorkspaceTabsState,
  openConnectionTab,
  openSplitView,
  pruneDeletedConnections,
  selectTabFromBar,
  swapSplitPanes,
  toggleSplitOrientation,
} from "./workspaceTabs";

describe("workspaceTabs state helpers", () => {
  test("opens tabs and tracks focused connection across single and split panes", () => {
    let state = openConnectionTab(DEFAULT_WORKSPACE_TABS_STATE, 101);
    expect(state.openTabIds).toEqual([101]);
    expect(state.primaryTabId).toBe(101);
    expect(state.splitOpen).toBe(false);
    expect(getFocusedConnectionId(state)).toBe(101);

    state = openConnectionTab(state, 102);
    expect(state.openTabIds).toEqual([101, 102]);
    expect(state.primaryTabId).toBe(102);
    expect(getFocusedConnectionId(state)).toBe(102);

    // Selecting tab 101 then opening split automatically picks 102 for secondary pane.
    state = selectTabFromBar(state, 101);
    state = openSplitView(state);
    expect(state.splitOpen).toBe(true);
    expect(state.primaryTabId).toBe(101);
    expect(state.secondaryTabId).toBe(102);
    expect(state.focusedPane).toBe("secondary");
    expect(getFocusedConnectionId(state)).toBe(102);

    // Selecting an already-visible tab in split mode focuses its pane instead of replacing it.
    state = selectTabFromBar(state, 101);
    expect(state.focusedPane).toBe("primary");
    expect(getFocusedConnectionId(state)).toBe(101);

    // Selecting a third tab replaces the currently focused pane (primary).
    state = selectTabFromBar(state, 103);
    expect(state.openTabIds).toEqual([101, 102, 103]);
    expect(state.primaryTabId).toBe(103);
    expect(state.secondaryTabId).toBe(102);
  });

  test("supports opening same connection in split when only one tab exists", () => {
    let state = openConnectionTab(DEFAULT_WORKSPACE_TABS_STATE, 101);
    state = openSplitView(state);
    expect(state.splitOpen).toBe(true);
    expect(state.primaryTabId).toBe(101);
    expect(state.secondaryTabId).toBe(101);
    expect(state.focusedPane).toBe("secondary");

    // Closing split while keeping secondary preserves 101 in primary.
    state = closeSplitView(state, "secondary");
    expect(state.splitOpen).toBe(false);
    expect(state.primaryTabId).toBe(101);
    expect(state.secondaryTabId).toBeNull();
  });

  test("handles closing tabs, closing others, closing all, swapping, and orientation", () => {
    let state = openConnectionTab(DEFAULT_WORKSPACE_TABS_STATE, 1);
    state = openConnectionTab(state, 2);
    state = openConnectionTab(state, 3);
    state = openConnectionTab(state, 1, "primary");
    state = openConnectionTab(state, 2, "secondary");

    state = swapSplitPanes(state);
    expect(state.primaryTabId).toBe(2);
    expect(state.secondaryTabId).toBe(1);
    expect(state.focusedPane).toBe("primary");

    state = toggleSplitOrientation(state);
    expect(state.splitOrientation).toBe("vertical");

    // Closing primary tab 2 picks unused tab 3 without collapsing split.
    state = closeConnectionTab(state, 2);
    expect(state.openTabIds).toEqual([1, 3]);
    expect(state.splitOpen).toBe(true);
    expect(state.primaryTabId).toBe(3);
    expect(state.secondaryTabId).toBe(1);

    // Closing secondary tab 1 leaves only tab 3, collapsing split cleanly.
    state = closeConnectionTab(state, 1);
    expect(state.openTabIds).toEqual([3]);
    expect(state.splitOpen).toBe(false);
    expect(state.primaryTabId).toBe(3);

    // Close others / close all.
    state = openConnectionTab(state, 4);
    state = openConnectionTab(state, 5);
    state = closeOtherTabs(state, 4);
    expect(state.openTabIds).toEqual([4]);
    expect(state.primaryTabId).toBe(4);

    state = closeAllTabs(state);
    expect(state.openTabIds).toEqual([]);
    expect(state.primaryTabId).toBeNull();
    expect(state.splitOpen).toBe(false);
  });

  test("prunes deleted connections and normalizes persisted snapshots", () => {
    const normalized = normalizeWorkspaceTabsState({
      openTabIds: [10, 20, 10, -1],
      primaryTabId: 30,
      secondaryTabId: 20,
      splitOpen: true,
      splitOrientation: "vertical",
      focusedPane: "secondary",
    });
    expect(normalized.openTabIds).toEqual([10, 20, 30]);
    expect(normalized.primaryTabId).toBe(30);
    expect(normalized.secondaryTabId).toBe(20);
    expect(normalized.splitOpen).toBe(true);
    expect(normalized.splitOrientation).toBe("vertical");

    const pruned = pruneDeletedConnections(normalized, new Set([10]));
    expect(pruned.openTabIds).toEqual([10]);
    expect(pruned.primaryTabId).toBe(10);
    expect(pruned.splitOpen).toBe(false);
    expect(pruned.secondaryTabId).toBeNull();
  });
});
