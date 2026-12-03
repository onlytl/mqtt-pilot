import type { ExplorerSelection } from "../components/ExplorerTree";
import type { MessageDirectionFilter, PayloadFormat } from "./types";

export interface ConnectionViewState {
  topicSelection: ExplorerSelection | null;
  topicSearch: string;
  collapsedTopicFolderIds: number[];
  messageSearch: string;
  directionFilter: MessageDirectionFilter;
  payloadFormat: PayloadFormat;
  defaultCollapsed: boolean | null;
  collapseOverrides: Record<string, boolean>;
  expandedLongIds: Record<string, boolean>;
}

const VIEW_STATES_STORAGE_KEY = "mqtt-pilot.connectionViewState.v1";
const COLLAPSED_CONN_FOLDERS_KEY = "mqtt-pilot.connCollapsedFolders.v1";
const MAX_STORED_CONNECTIONS = 50;
const MAX_COLLAPSE_OVERRIDES = 200;
const MAX_EXPANDED_LONG_IDS = 100;

export const DEFAULT_CONNECTION_VIEW_STATE: ConnectionViewState = {
  topicSelection: null,
  topicSearch: "",
  collapsedTopicFolderIds: [],
  messageSearch: "",
  directionFilter: "all",
  payloadFormat: "json",
  defaultCollapsed: null,
  collapseOverrides: {},
  expandedLongIds: {},
};

function capBooleanRecord(
  input: unknown,
  limit: number,
): Record<string, boolean> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }
  const out: Record<string, boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v !== "boolean") continue;
    out[k] = v;
    count += 1;
    if (count >= limit) break;
  }
  return out;
}

export function sanitizeConnectionViewState(raw: unknown): ConnectionViewState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_CONNECTION_VIEW_STATE };
  }
  const src = raw as Partial<ConnectionViewState>;

  let topicSelection: ExplorerSelection | null = null;
  if (
    src.topicSelection &&
    typeof src.topicSelection === "object" &&
    (src.topicSelection.kind === "folder" || src.topicSelection.kind === "entry") &&
    typeof src.topicSelection.id === "number" &&
    Number.isFinite(src.topicSelection.id)
  ) {
    topicSelection = { kind: src.topicSelection.kind, id: src.topicSelection.id };
  }

  const collapsedTopicFolderIds = Array.isArray(src.collapsedTopicFolderIds)
    ? Array.from(
        new Set(
          src.collapsedTopicFolderIds.filter(
            (id): id is number => typeof id === "number" && Number.isFinite(id) && id > 0,
          ),
        ),
      )
    : [];

  const directionFilter: MessageDirectionFilter =
    src.directionFilter === "received" || src.directionFilter === "published"
      ? src.directionFilter
      : "all";

  const payloadFormat: PayloadFormat =
    src.payloadFormat === "plaintext" ||
    src.payloadFormat === "base64" ||
    src.payloadFormat === "hex"
      ? src.payloadFormat
      : "json";

  return {
    topicSelection,
    topicSearch: typeof src.topicSearch === "string" ? src.topicSearch : "",
    collapsedTopicFolderIds,
    messageSearch: typeof src.messageSearch === "string" ? src.messageSearch : "",
    directionFilter,
    payloadFormat,
    defaultCollapsed: typeof src.defaultCollapsed === "boolean" ? src.defaultCollapsed : null,
    collapseOverrides: capBooleanRecord(src.collapseOverrides, MAX_COLLAPSE_OVERRIDES),
    expandedLongIds: capBooleanRecord(src.expandedLongIds, MAX_EXPANDED_LONG_IDS),
  };
}

export function loadAllConnectionViewStates(): Record<number, ConnectionViewState> {
  try {
    const raw = localStorage.getItem(VIEW_STATES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    const result: Record<number, ConnectionViewState> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const id = Number(key);
      if (!Number.isFinite(id) || id <= 0) continue;
      result[id] = sanitizeConnectionViewState(value);
    }
    return result;
  } catch {
    return {};
  }
}

export function saveAllConnectionViewStates(map: Record<number, ConnectionViewState>): void {
  try {
    const entries = Object.entries(map).slice(-MAX_STORED_CONNECTIONS);
    const trimmed: Record<string, ConnectionViewState> = {};
    for (const [key, value] of entries) {
      trimmed[key] = {
        ...value,
        collapseOverrides: capBooleanRecord(value.collapseOverrides, MAX_COLLAPSE_OVERRIDES),
        expandedLongIds: capBooleanRecord(value.expandedLongIds, MAX_EXPANDED_LONG_IDS),
      };
    }
    localStorage.setItem(VIEW_STATES_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota or sandbox failures.
  }
}

export function loadCollapsedConnectionFolders(): number[] {
  try {
    const raw = localStorage.getItem(COLLAPSED_CONN_FOLDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed.filter((id): id is number => typeof id === "number" && Number.isFinite(id) && id > 0),
      ),
    );
  } catch {
    return [];
  }
}

export function saveCollapsedConnectionFolders(ids: readonly number[]): void {
  try {
    localStorage.setItem(COLLAPSED_CONN_FOLDERS_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // Ignore storage quota or sandbox failures.
  }
}
