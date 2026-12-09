import type { ExplorerSelection } from "../components/ExplorerTree";
import type { SubscriptionDisplayMode } from "./settings";
import type {
  MessageDirectionFilter,
  MessageSearchMode,
  MessageTimeRange,
  MessageTimeRangePreset,
  PayloadFormat,
} from "./types";

export type MessageViewMode = "stream" | "tree";

export interface ConnectionViewState {
  topicSelection: ExplorerSelection | null;
  topicSearch: string;
  subscriptionDisplayMode: SubscriptionDisplayMode | null;
  collapsedTopicFolderIds: number[];
  messageSearch: string;
  searchMode: MessageSearchMode;
  timeRange: MessageTimeRange;
  directionFilter: MessageDirectionFilter;
  payloadFormat: PayloadFormat;
  messageViewMode: MessageViewMode;
  defaultCollapsed: boolean | null;
  collapseOverrides: Record<string, boolean>;
  expandedLongIds: Record<string, boolean>;
}

const VIEW_STATES_STORAGE_KEY = "mqtt-pilot.connectionViewState.v1";
const COLLAPSED_CONN_FOLDERS_KEY = "mqtt-pilot.connCollapsedFolders.v1";
const MAX_STORED_CONNECTIONS = 50;
const MAX_COLLAPSE_OVERRIDES = 200;
const MAX_EXPANDED_LONG_IDS = 100;

export const DEFAULT_TIME_RANGE: MessageTimeRange = {
  preset: "all",
  startMs: null,
  endMs: null,
};

export const DEFAULT_CONNECTION_VIEW_STATE: ConnectionViewState = {
  topicSelection: null,
  topicSearch: "",
  subscriptionDisplayMode: null,
  collapsedTopicFolderIds: [],
  messageSearch: "",
  searchMode: "text",
  timeRange: DEFAULT_TIME_RANGE,
  directionFilter: "all",
  payloadFormat: "json",
  messageViewMode: "stream",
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

  const searchMode: MessageSearchMode =
    src.searchMode === "regex" || src.searchMode === "jsonpath" ? src.searchMode : "text";

  const rawRange = src.timeRange;
  let timeRange: MessageTimeRange = DEFAULT_TIME_RANGE;
  if (rawRange && typeof rawRange === "object" && !Array.isArray(rawRange)) {
    const validPresets: readonly MessageTimeRangePreset[] = ["all", "5m", "15m", "1h", "24h", "custom"];
    const preset: MessageTimeRangePreset = validPresets.includes(rawRange.preset as MessageTimeRangePreset)
      ? (rawRange.preset as MessageTimeRangePreset)
      : "all";
    const startMs =
      typeof rawRange.startMs === "number" && Number.isFinite(rawRange.startMs)
        ? rawRange.startMs
        : null;
    const endMs =
      typeof rawRange.endMs === "number" && Number.isFinite(rawRange.endMs)
        ? rawRange.endMs
        : null;
    timeRange = { preset, startMs, endMs };
  }

  const directionFilter: MessageDirectionFilter =
    src.directionFilter === "received" || src.directionFilter === "published"
      ? src.directionFilter
      : "all";

  const validPayloadFormats: readonly PayloadFormat[] = [
    "auto",
    "json",
    "plaintext",
    "base64",
    "hex",
    "protobuf",
    "msgpack",
    "cbor",
    "sparkplug_b",
  ];
  const payloadFormat: PayloadFormat = validPayloadFormats.includes(src.payloadFormat as PayloadFormat)
    ? (src.payloadFormat as PayloadFormat)
    : "json";

  const subscriptionDisplayMode: SubscriptionDisplayMode | null =
    src.subscriptionDisplayMode === "topic" || src.subscriptionDisplayMode === "alias"
      ? src.subscriptionDisplayMode
      : null;

  const messageViewMode: MessageViewMode =
    src.messageViewMode === "tree" ? "tree" : "stream";

  return {
    topicSelection,
    topicSearch: typeof src.topicSearch === "string" ? src.topicSearch : "",
    subscriptionDisplayMode,
    collapsedTopicFolderIds,
    messageSearch: typeof src.messageSearch === "string" ? src.messageSearch : "",
    searchMode,
    timeRange,
    directionFilter,
    payloadFormat,
    messageViewMode,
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
