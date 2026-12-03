export type SplitOrientation = "horizontal" | "vertical";
export type PaneSlot = "primary" | "secondary";

export interface WorkspaceTabsState {
  openTabIds: number[];
  primaryTabId: number | null;
  secondaryTabId: number | null;
  splitOpen: boolean;
  splitOrientation: SplitOrientation;
  focusedPane: PaneSlot;
}

export const DEFAULT_WORKSPACE_TABS_STATE: WorkspaceTabsState = {
  openTabIds: [],
  primaryTabId: null,
  secondaryTabId: null,
  splitOpen: false,
  splitOrientation: "horizontal",
  focusedPane: "primary",
};

const WORKSPACE_TABS_STORAGE_KEY = "mqtt-pilot.workspaceTabs.v1";

function toPositiveId(val: unknown): number | null {
  if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) return null;
  return Math.trunc(val);
}

export function normalizeWorkspaceTabsState(
  raw: Partial<WorkspaceTabsState> | null | undefined,
): WorkspaceTabsState {
  const seen = new Set<number>();
  const openTabIds: number[] = [];
  if (Array.isArray(raw?.openTabIds)) {
    for (const item of raw.openTabIds) {
      const id = toPositiveId(item);
      if (id !== null && !seen.has(id)) {
        seen.add(id);
        openTabIds.push(id);
      }
    }
  }

  let primaryTabId = toPositiveId(raw?.primaryTabId);
  if (primaryTabId !== null && !seen.has(primaryTabId)) {
    seen.add(primaryTabId);
    openTabIds.push(primaryTabId);
  }
  if (primaryTabId === null && openTabIds.length > 0) {
    primaryTabId = openTabIds[0]!;
  }

  let secondaryTabId = toPositiveId(raw?.secondaryTabId);
  if (secondaryTabId !== null && !seen.has(secondaryTabId)) {
    seen.add(secondaryTabId);
    openTabIds.push(secondaryTabId);
  }

  const splitOrientation: SplitOrientation =
    raw?.splitOrientation === "vertical" ? "vertical" : "horizontal";
  const splitOpen = Boolean(raw?.splitOpen && primaryTabId !== null);
  if (!splitOpen) {
    secondaryTabId = null;
  } else if (secondaryTabId === null) {
    secondaryTabId = openTabIds.find((id) => id !== primaryTabId) ?? primaryTabId;
  }

  const focusedPane: PaneSlot =
    splitOpen && raw?.focusedPane === "secondary" ? "secondary" : "primary";

  return {
    openTabIds,
    primaryTabId,
    secondaryTabId,
    splitOpen,
    splitOrientation,
    focusedPane,
  };
}

export function getFocusedConnectionId(state: WorkspaceTabsState): number | null {
  if (state.splitOpen && state.focusedPane === "secondary") {
    return state.secondaryTabId ?? state.primaryTabId;
  }
  return state.primaryTabId;
}

export function openConnectionTab(
  state: WorkspaceTabsState,
  connId: number,
  targetPane?: PaneSlot,
): WorkspaceTabsState {
  const openTabIds = state.openTabIds.includes(connId)
    ? state.openTabIds
    : [...state.openTabIds, connId];

  if (targetPane === "secondary") {
    if (state.primaryTabId === null) {
      return {
        ...state,
        openTabIds,
        primaryTabId: connId,
        secondaryTabId: null,
        splitOpen: false,
        focusedPane: "primary",
      };
    }
    return {
      ...state,
      openTabIds,
      secondaryTabId: connId,
      splitOpen: true,
      focusedPane: "secondary",
    };
  }

  if (targetPane === "primary") {
    return {
      ...state,
      openTabIds,
      primaryTabId: connId,
      focusedPane: "primary",
    };
  }

  if (state.splitOpen) {
    if (state.primaryTabId === connId) {
      return { ...state, openTabIds, focusedPane: "primary" };
    }
    if (state.secondaryTabId === connId) {
      return { ...state, openTabIds, focusedPane: "secondary" };
    }
    if (state.focusedPane === "secondary") {
      return { ...state, openTabIds, secondaryTabId: connId, focusedPane: "secondary" };
    }
    return { ...state, openTabIds, primaryTabId: connId, focusedPane: "primary" };
  }

  return {
    ...state,
    openTabIds,
    primaryTabId: connId,
    focusedPane: "primary",
  };
}

export function selectTabFromBar(state: WorkspaceTabsState, connId: number): WorkspaceTabsState {
  return openConnectionTab(state, connId);
}

export function closeConnectionTab(
  state: WorkspaceTabsState,
  connId: number,
): WorkspaceTabsState {
  const closedIdx = state.openTabIds.indexOf(connId);
  if (closedIdx === -1) return state;

  const openTabIds = state.openTabIds.filter((id) => id !== connId);
  if (openTabIds.length === 0) {
    return {
      ...state,
      openTabIds: [],
      primaryTabId: null,
      secondaryTabId: null,
      splitOpen: false,
      focusedPane: "primary",
    };
  }

  const pickReplacement = (avoidId: number | null): number => {
    const nonDuplicate = openTabIds.filter((id) => id !== avoidId);
    if (nonDuplicate.length > 0) {
      const candidate = openTabIds[Math.min(closedIdx, openTabIds.length - 1)];
      if (candidate !== undefined && candidate !== avoidId) return candidate;
      return nonDuplicate[0]!;
    }
    return openTabIds[Math.min(closedIdx, openTabIds.length - 1)] ?? openTabIds[0]!;
  };

  let primaryTabId = state.primaryTabId;
  let secondaryTabId = state.secondaryTabId;
  let splitOpen = state.splitOpen;
  let focusedPane = state.focusedPane;

  if (primaryTabId === connId) {
    if (splitOpen) {
      const other = openTabIds.find((id) => id !== secondaryTabId);
      if (other !== undefined) {
        primaryTabId = other;
      } else {
        // No second distinct tab left to pair with secondary; promote secondary & collapse split.
        primaryTabId = secondaryTabId !== null && secondaryTabId !== connId ? secondaryTabId : openTabIds[0]!;
        secondaryTabId = null;
        splitOpen = false;
        focusedPane = "primary";
      }
    } else {
      primaryTabId = pickReplacement(null);
    }
  }

  if (secondaryTabId === connId) {
    if (splitOpen) {
      const other = openTabIds.find((id) => id !== primaryTabId);
      if (other !== undefined) {
        secondaryTabId = other;
      } else {
        secondaryTabId = null;
        splitOpen = false;
        focusedPane = "primary";
      }
    } else {
      secondaryTabId = null;
    }
  }

  return {
    ...state,
    openTabIds,
    primaryTabId,
    secondaryTabId,
    splitOpen,
    focusedPane,
  };
}

export function closeOtherTabs(state: WorkspaceTabsState, keepId: number): WorkspaceTabsState {
  if (!state.openTabIds.includes(keepId)) return state;
  return {
    ...state,
    openTabIds: [keepId],
    primaryTabId: keepId,
    secondaryTabId: null,
    splitOpen: false,
    focusedPane: "primary",
  };
}

export function closeAllTabs(state: WorkspaceTabsState): WorkspaceTabsState {
  return {
    ...state,
    openTabIds: [],
    primaryTabId: null,
    secondaryTabId: null,
    splitOpen: false,
    focusedPane: "primary",
  };
}

export function openSplitView(state: WorkspaceTabsState, connId?: number): WorkspaceTabsState {
  if (connId !== undefined) {
    return openConnectionTab(state, connId, "secondary");
  }
  if (state.primaryTabId === null) {
    return state;
  }
  const chosen = state.openTabIds.find((id) => id !== state.primaryTabId) ?? state.primaryTabId;
  return {
    ...state,
    secondaryTabId: chosen,
    splitOpen: true,
    focusedPane: "secondary",
  };
}

export function closeSplitView(
  state: WorkspaceTabsState,
  keepPane: PaneSlot = "primary",
): WorkspaceTabsState {
  const nextPrimary =
    keepPane === "secondary" && state.secondaryTabId !== null
      ? state.secondaryTabId
      : state.primaryTabId;
  return {
    ...state,
    primaryTabId: nextPrimary,
    secondaryTabId: null,
    splitOpen: false,
    focusedPane: "primary",
  };
}

export function swapSplitPanes(state: WorkspaceTabsState): WorkspaceTabsState {
  if (!state.splitOpen || state.primaryTabId === null || state.secondaryTabId === null) {
    return state;
  }
  return {
    ...state,
    primaryTabId: state.secondaryTabId,
    secondaryTabId: state.primaryTabId,
    focusedPane: state.focusedPane === "primary" ? "secondary" : "primary",
  };
}

export function toggleSplitOrientation(state: WorkspaceTabsState): WorkspaceTabsState {
  return {
    ...state,
    splitOrientation: state.splitOrientation === "horizontal" ? "vertical" : "horizontal",
  };
}

export function pruneDeletedConnections(
  state: WorkspaceTabsState,
  validIds: ReadonlySet<number>,
): WorkspaceTabsState {
  const openTabIds = state.openTabIds.filter((id) => validIds.has(id));
  const listChanged = openTabIds.length !== state.openTabIds.length;

  let primaryTabId =
    state.primaryTabId !== null && validIds.has(state.primaryTabId) ? state.primaryTabId : null;
  let secondaryTabId =
    state.secondaryTabId !== null && validIds.has(state.secondaryTabId) ? state.secondaryTabId : null;
  let splitOpen = state.splitOpen;
  let focusedPane = state.focusedPane;

  if (openTabIds.length === 0) {
    primaryTabId = null;
    secondaryTabId = null;
    splitOpen = false;
    focusedPane = "primary";
  } else {
    if (primaryTabId === null) {
      primaryTabId =
        openTabIds.find((id) => id !== secondaryTabId) ?? secondaryTabId ?? openTabIds[0]!;
    }
    if (splitOpen) {
      if (secondaryTabId === null || !validIds.has(secondaryTabId)) {
        const alt = openTabIds.find((id) => id !== primaryTabId);
        if (alt !== undefined) {
          secondaryTabId = alt;
        } else {
          secondaryTabId = null;
          splitOpen = false;
          focusedPane = "primary";
        }
      }
    } else {
      secondaryTabId = null;
      focusedPane = "primary";
    }
  }

  if (
    !listChanged &&
    primaryTabId === state.primaryTabId &&
    secondaryTabId === state.secondaryTabId &&
    splitOpen === state.splitOpen &&
    focusedPane === state.focusedPane
  ) {
    return state;
  }

  return {
    ...state,
    openTabIds,
    primaryTabId,
    secondaryTabId,
    splitOpen,
    focusedPane,
  };
}

export function loadWorkspaceTabsState(fallbackConnId?: number | null): WorkspaceTabsState {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const raw = window.localStorage.getItem(WORKSPACE_TABS_STORAGE_KEY);
      if (raw) {
        const parsed = normalizeWorkspaceTabsState(JSON.parse(raw) as Partial<WorkspaceTabsState>);
        if (parsed.openTabIds.length > 0 || fallbackConnId == null) {
          return parsed;
        }
      }
    }
  } catch {
    // Ignore storage read errors in restricted WebView contexts.
  }

  if (fallbackConnId !== undefined && fallbackConnId !== null && fallbackConnId > 0) {
    return openConnectionTab(DEFAULT_WORKSPACE_TABS_STATE, fallbackConnId);
  }
  return DEFAULT_WORKSPACE_TABS_STATE;
}

export function saveWorkspaceTabsState(state: WorkspaceTabsState): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(WORKSPACE_TABS_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage write errors.
  }
}
