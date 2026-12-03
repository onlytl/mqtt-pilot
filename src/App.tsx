import { Button } from "@astryxdesign/core/Button";
import { Layout, LayoutContent, LayoutPanel } from "@astryxdesign/core/Layout";
import { ResizeHandle, useResizable } from "@astryxdesign/core/Resizable";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { PanelLeftOpen, Settings } from "lucide-react";
import { isMyGo, runtime } from "mygo-runtime";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./components/AppIcon";
import type { ConnectionDialogRequest } from "./components/ConnectionDialog";
import { ConnectionSidebar, type CatalogNode } from "./components/ConnectionSidebar";
import type { ExplorerSelection } from "./components/ExplorerTree";
import { MessagePane } from "./components/MessagePane";
import type { SubscriptionDialogRequest } from "./components/SubscriptionDialog";
import { SubscriptionSidebar } from "./components/SubscriptionSidebar";
import { WindowControls } from "./components/WindowControls";
import {
  applySysMessages,
  createPreviewSysMessages,
  isSysTopic,
  type BrokerSysEntry,
} from "./lib/brokerSys";
import {
  DEFAULT_CONNECTION_VIEW_STATE,
  loadAllConnectionViewStates,
  loadCollapsedConnectionFolders,
  saveAllConnectionViewStates,
  saveCollapsedConnectionFolders,
  type ConnectionViewState,
} from "./lib/connectionViewState";
import { useI18n } from "./lib/i18n";
import {
  collectFolderSubscriptions,
  formatJsonPayload,
  generateDefaultClientId,
  isConcretePublishTopic,
  matchesTopicFilter,
} from "./lib/mqttTopic";
import { PREVIEW_CONNECTIONS, PREVIEW_MESSAGES, PREVIEW_PUBLISH_TEMPLATES, PREVIEW_SUBSCRIPTIONS } from "./lib/previewData";
import { renderPublishTemplateText } from "./lib/publishVariables";
import type { AppSettings } from "./lib/settings";
import { useAppToast } from "./lib/toast";
import { normalizeTopicColor, type TopicColor } from "./lib/topicColors";
import { applyLocalTreeReorder, type TreeReorderPlan } from "./lib/treeOrder";
import type {
  ConnectionStatus,
  MqttMessage,
  PublishDraft,
  PublishTemplateSaveInput,
  ScheduledPublishConfig,
  ScheduledPublishStatus,
} from "./lib/types";
import {
  Connections,
  events,
  MQTT,
  Subscriptions,
  Templates,
  type Connection,
  type ConnectionCatalog,
  type Message as GoMessage,
  type PublishTemplate,
  type Subscription,
  type SubscriptionCatalog,
  type TopicFolder,
} from "./mygo";

const emptyCatalog: ConnectionCatalog = { folders: [], connections: [] };
const emptySubscriptionCatalog: SubscriptionCatalog = { folders: [], subscriptions: [] };
const emptySysEntries: ReadonlyMap<string, BrokerSysEntry> = new Map();

const ConnectionDialog = lazy(() => import("./components/ConnectionDialog"));
const SubscriptionDialog = lazy(() => import("./components/SubscriptionDialog"));
const SettingsDialog = lazy(() => import("./components/SettingsDialog"));

const defaultPublishDraft: PublishDraft = {
  topic: "factory/line-a/cmd",
  payload: '{\n  "action": "ping",\n  "intervalSec": 10\n}',
  qos: 1,
  retained: false,
  format: "json",
};

const DEFAULT_SCHEDULE_CONFIG: ScheduledPublishConfig = {
  intervalMs: 1000,
  totalCount: 10,
};

const IDLE_SCHEDULE_STATUS: ScheduledPublishStatus = {
  running: false,
  sentCount: 0,
  totalCount: 0,
  intervalMs: 1000,
  topic: "",
};

function toFrontendMessage(msg: GoMessage): MqttMessage {
  return {
    id: String(msg.id),
    connectionId: msg.connectionId,
    topic: msg.topic,
    payload: msg.payload,
    direction: msg.direction === "published" ? "published" : "received",
    qos: msg.qos === 1 || msg.qos === 2 ? msg.qos : 0,
    retained: msg.retained,
    timestampMs: msg.timestampMs,
  };
}

function normalizeStatus(status: string): ConnectionStatus {
  if (status === "connected") return "connected";
  if (status === "connecting") return "connecting";
  return "disconnected";
}

function capMessageList(list: MqttMessage[], limit: number): MqttMessage[] {
  if (!Number.isFinite(limit) || limit <= 0 || list.length <= limit) {
    return list;
  }
  return list.slice(0, limit);
}

export function App({
  settings,
  onSettingsChange,
}: {
  settings: AppSettings;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
}) {
  const hasRuntime = isMyGo();
  const hasWindowControls = hasRuntime && ["win32", "darwin", "linux"].includes(runtime().platform);
  const showToast = useAppToast();
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  const messageRetentionLimit = settings.unlimitedMessages ? Infinity : settings.maxMessages;
  const messageLimitRef = useRef(messageRetentionLimit);
  messageLimitRef.current = messageRetentionLimit;

  // Resizable & collapsible panels for Connections, Topics, and bottom Publish Drawer
  const connectionsPanel = useResizable({
    autoSaveId: "mqtt-pilot.panel.connections",
    defaultSize: 244,
    minSize: 208,
    maxSize: 380,
    collapsible: true,
    collapsedSize: 56,
  });

  const topicsPanel = useResizable({
    autoSaveId: "mqtt-pilot.panel.topics",
    defaultSize: 248,
    minSize: 180,
    maxSize: 380,
    collapsible: true,
    collapsedSize: 56,
  });

  const publishPanel = useResizable({
    autoSaveId: "mqtt-pilot.panel.publish",
    defaultSize: 288,
    minSize: 224,
    maxSize: 520,
    direction: "vertical",
    collapsible: true,
    collapsedSize: 40,
    defaultIsCollapsed: true,
  });

  // Connection catalog state
  const [catalog, setCatalog] = useState<ConnectionCatalog>(() =>
    hasRuntime ? emptyCatalog : PREVIEW_CONNECTIONS,
  );
  const [connStatus, setConnStatus] = useState<"loading" | "ready" | "error">(() =>
    hasRuntime ? "loading" : "ready",
  );
  const [connRevision, setConnRevision] = useState(0);
  const [selection, setSelection] = useState<ExplorerSelection | null>(() =>
    hasRuntime ? null : { kind: "entry", id: 101 },
  );
  const [connDialog, setConnDialog] = useState<ConnectionDialogRequest | null>(null);

  // Per-connection session state, receive pause state & messages
  const [connectionStates, setConnectionStates] = useState<Record<number, ConnectionStatus>>(
    hasRuntime ? {} : { 101: "connected" },
  );
  const [pausedByConn, setPausedByConn] = useState<Record<number, boolean>>({});
  const [messagesByConn, setMessagesByConn] = useState<Record<number, MqttMessage[]>>(() =>
    hasRuntime ? {} : PREVIEW_MESSAGES,
  );
  const [sysEntriesByConn, setSysEntriesByConn] = useState<
    Record<number, Map<string, BrokerSysEntry>>
  >({});
  const [sysMonitorByConn, setSysMonitorByConn] = useState<Record<number, boolean>>({});
  const [sysMonitorBusyByConn, setSysMonitorBusyByConn] = useState<Record<number, boolean>>({});
  const [sysErrorByConn, setSysErrorByConn] = useState<Record<number, string | null>>({});

  // Subscription catalog state
  const [previewSubsByConn, setPreviewSubsByConn] = useState<Record<number, SubscriptionCatalog>>(
    () => (hasRuntime ? {} : PREVIEW_SUBSCRIPTIONS),
  );
  const [topicCatalog, setTopicCatalog] = useState<SubscriptionCatalog>(emptySubscriptionCatalog);
  const [topicStatus, setTopicStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [topicRevision, setTopicRevision] = useState(0);
  const [viewStatesByConn, setViewStatesByConn] = useState<Record<number, ConnectionViewState>>(() =>
    loadAllConnectionViewStates(),
  );
  const [collapsedConnFolderIds, setCollapsedConnFolderIds] = useState<number[]>(() =>
    loadCollapsedConnectionFolders(),
  );
  const [subDialog, setSubDialog] = useState<SubscriptionDialogRequest | null>(null);

  useEffect(() => {
    saveAllConnectionViewStates(viewStatesByConn);
  }, [viewStatesByConn]);

  useEffect(() => {
    saveCollapsedConnectionFolders(collapsedConnFolderIds);
  }, [collapsedConnFolderIds]);

  // Publish drafts, templates, background schedulers & Settings state
  const [publishDraftsByConn, setPublishDraftsByConn] = useState<Record<number, PublishDraft>>({});
  const [templatesByConn, setTemplatesByConn] = useState<Record<number, PublishTemplate[]>>(() =>
    hasRuntime ? {} : PREVIEW_PUBLISH_TEMPLATES,
  );
  const [templateRevision, setTemplateRevision] = useState(0);
  const [scheduleConfigByConn, setScheduleConfigByConn] = useState<
    Record<number, ScheduledPublishConfig>
  >({});
  const [scheduledStatusByConn, setScheduledStatusByConn] = useState<
    Record<number, ScheduledPublishStatus>
  >({});
  const [settingsOpen, setSettingsOpen] = useState(false);

  const connectionStatesRef = useRef(connectionStates);
  connectionStatesRef.current = connectionStates;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const manualSeqByConnRef = useRef<Map<number, number>>(new Map());
  const schedulersRef = useRef<
    Map<number, { timerId: number | null; active: boolean; seq: number }>
  >(new Map());

  const nextPreviewIdRef = useRef(10000);
  const nextId = () => {
    nextPreviewIdRef.current += 1;
    return nextPreviewIdRef.current;
  };

  // Enforce updated maxMessages cap immediately when settings change.
  useEffect(() => {
    if (!Number.isFinite(messageRetentionLimit)) return;
    setMessagesByConn((prev) => {
      let changed = false;
      const next: Record<number, MqttMessage[]> = {};
      for (const [k, list] of Object.entries(prev)) {
        const key = Number(k);
        if (list.length > messageRetentionLimit) {
          next[key] = list.slice(0, messageRetentionLimit);
          changed = true;
        } else {
          next[key] = list;
        }
      }
      return changed ? next : prev;
    });
  }, [messageRetentionLimit]);

  // Load connection catalog in MyGo desktop runtime
  useEffect(() => {
    if (!hasRuntime) return;
    const request = new AbortController();
    void Connections.list.with({ signal: request.signal })().then(
      (value) => {
        if (request.signal.aborted) return;
        setCatalog(value);
        setConnStatus("ready");
      },
      () => {
        if (!request.signal.aborted) setConnStatus("error");
      },
    );
    return () => request.abort();
  }, [hasRuntime, connRevision]);

  // Subscribe to live Go MQTT state and batched incoming message events
  useEffect(() => {
    if (!hasRuntime) return;

    void MQTT.connectionStatuses().then(
      (statuses) => {
        setConnectionStates((prev) => {
          const next = { ...prev };
          for (const item of statuses) {
            next[item.connectionId] = normalizeStatus(item.status);
          }
          return next;
        });
      },
      () => {},
    );

    const offState = events.mqttState.on((ev) => {
      const nextStatus = normalizeStatus(ev.status);
      setConnectionStates((prev) => ({ ...prev, [ev.connectionId]: nextStatus }));
      if (nextStatus === "disconnected") {
        setSysMonitorByConn((prev) => (prev[ev.connectionId] ? { ...prev, [ev.connectionId]: false } : prev));
        setSysErrorByConn((prev) => (prev[ev.connectionId] ? { ...prev, [ev.connectionId]: null } : prev));
      }
      if (ev.status === "disconnected" && ev.error) {
        showToast({
          body: tRef.current("app.disconnectedError", { error: ev.error }),
          type: "error",
          uniqueID: `conn-err-${ev.connectionId}`,
        });
      }
    });

    // Batch incoming MQTT & $SYS messages to keep UI silky smooth under high throughput.
    const pendingQueue: MqttMessage[] = [];
    const pendingSysQueue: MqttMessage[] = [];
    let flushTimer: number | null = null;

    const flushPending = () => {
      flushTimer = null;

      if (pendingQueue.length > 0) {
        const batch = pendingQueue.splice(0, pendingQueue.length);
        const limit = messageLimitRef.current;

        setMessagesByConn((prev) => {
          const next = { ...prev };
          const grouped = new Map<number, MqttMessage[]>();
          for (const msg of batch) {
            const list = grouped.get(msg.connectionId);
            if (list) list.push(msg);
            else grouped.set(msg.connectionId, [msg]);
          }

          for (const [connId, incoming] of grouped.entries()) {
            const existing = next[connId] ?? [];
            const recentScanLimit = Math.min(existing.length, 100);
            const recentIds = new Set<string>();
            for (let i = 0; i < recentScanLimit; i += 1) {
              recentIds.add(existing[i]!.id);
            }
            const batchIds = new Set<string>();
            const additions: MqttMessage[] = [];
            for (let i = incoming.length - 1; i >= 0; i -= 1) {
              const item = incoming[i]!;
              if (!recentIds.has(item.id) && !batchIds.has(item.id)) {
                batchIds.add(item.id);
                additions.push(item);
              }
            }
            if (additions.length > 0) {
              next[connId] = capMessageList([...additions, ...existing], limit);
            }
          }
          return next;
        });
      }

      if (pendingSysQueue.length > 0) {
        const sysBatch = pendingSysQueue.splice(0, pendingSysQueue.length);
        setSysEntriesByConn((prev) => {
          const next = { ...prev };
          const grouped = new Map<number, MqttMessage[]>();
          for (const msg of sysBatch) {
            const list = grouped.get(msg.connectionId);
            if (list) list.push(msg);
            else grouped.set(msg.connectionId, [msg]);
          }
          for (const [connId, items] of grouped.entries()) {
            next[connId] = applySysMessages(next[connId] ?? new Map(), items);
          }
          return next;
        });
      }
    };

    const scheduleFlush = () => {
      if (flushTimer === null) {
        flushTimer = window.setTimeout(flushPending, 80);
      }
    };

    const offMessage = events.mqttMessage.on((msg) => {
      const converted = toFrontendMessage(msg);
      pendingQueue.push(converted);
      scheduleFlush();
    });

    const offSysMessage = events.mqttSysMessage.on((msg) => {
      pendingSysQueue.push(toFrontendMessage(msg));
      scheduleFlush();
    });

    return () => {
      offState();
      offMessage();
      offSysMessage();
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
      }
    };
  }, [hasRuntime, showToast]);

  const selectedConnection = useMemo(() => {
    if (selection?.kind !== "entry") return undefined;
    return catalog.connections.find((c) => c.id === selection.id);
  }, [catalog.connections, selection]);

  const selectedConnectionId = selectedConnection?.id;

  const activeViewState = useMemo(
    () =>
      selectedConnectionId !== undefined
        ? (viewStatesByConn[selectedConnectionId] ?? DEFAULT_CONNECTION_VIEW_STATE)
        : DEFAULT_CONNECTION_VIEW_STATE,
    [selectedConnectionId, viewStatesByConn],
  );

  const topicSelection = activeViewState.topicSelection;

  const updateActiveViewState = useCallback(
    (
      updater:
        | Partial<ConnectionViewState>
        | ((prev: ConnectionViewState) => ConnectionViewState),
    ) => {
      if (selectedConnectionId === undefined) return;
      setViewStatesByConn((prev) => {
        const current = prev[selectedConnectionId] ?? DEFAULT_CONNECTION_VIEW_STATE;
        const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
        if (next === current) return prev;
        return { ...prev, [selectedConnectionId]: next };
      });
    },
    [selectedConnectionId],
  );

  const activeSubscriptionDisplayMode =
    activeViewState.subscriptionDisplayMode ?? settings.defaultSubscriptionDisplay;

  const prevDefaultSubDisplayRef = useRef(settings.defaultSubscriptionDisplay);
  useEffect(() => {
    if (prevDefaultSubDisplayRef.current === settings.defaultSubscriptionDisplay) return;
    prevDefaultSubDisplayRef.current = settings.defaultSubscriptionDisplay;
    updateActiveViewState({ subscriptionDisplayMode: null });
  }, [settings.defaultSubscriptionDisplay, updateActiveViewState]);

  const setTopicSelectionForConn = useCallback(
    (
      connId: number,
      updater:
        | ExplorerSelection
        | null
        | ((current: ExplorerSelection | null) => ExplorerSelection | null),
    ) => {
      setViewStatesByConn((prev) => {
        const current = prev[connId] ?? DEFAULT_CONNECTION_VIEW_STATE;
        const nextSelection =
          typeof updater === "function" ? updater(current.topicSelection) : updater;
        if (nextSelection === current.topicSelection) return prev;
        return {
          ...prev,
          [connId]: {
            ...current,
            topicSelection: nextSelection,
          },
        };
      });
    },
    [],
  );

  const handleToggleConnFolderExpanded = useCallback((folderId: number, expanded: boolean) => {
    setCollapsedConnFolderIds((prev) => {
      const has = prev.includes(folderId);
      if (expanded) return has ? prev.filter((id) => id !== folderId) : prev;
      return has ? prev : [...prev, folderId];
    });
  }, []);

  const handleExpandConnFolders = useCallback((folderIds: number[]) => {
    if (folderIds.length === 0) return;
    const expandSet = new Set(folderIds);
    setCollapsedConnFolderIds((prev) => {
      const next = prev.filter((id) => !expandSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, []);

  const handleToggleTopicFolderExpanded = useCallback(
    (folderId: number, expanded: boolean) => {
      updateActiveViewState((prev) => {
        const has = prev.collapsedTopicFolderIds.includes(folderId);
        const nextCollapsed = expanded
          ? has
            ? prev.collapsedTopicFolderIds.filter((id) => id !== folderId)
            : prev.collapsedTopicFolderIds
          : has
            ? prev.collapsedTopicFolderIds
            : [...prev.collapsedTopicFolderIds, folderId];
        if (nextCollapsed === prev.collapsedTopicFolderIds) return prev;
        return { ...prev, collapsedTopicFolderIds: nextCollapsed };
      });
    },
    [updateActiveViewState],
  );

  // Load persisted publish templates when switching connections in desktop runtime
  useEffect(() => {
    if (!hasRuntime || selectedConnectionId === undefined) return;
    const request = new AbortController();
    void Templates.list.with({ signal: request.signal })(selectedConnectionId).then(
      (items) => {
        if (request.signal.aborted) return;
        setTemplatesByConn((prev) => ({ ...prev, [selectedConnectionId]: items }));
      },
      () => {},
    );
    return () => request.abort();
  }, [hasRuntime, selectedConnectionId, templateRevision]);

  const publishDraft =
    selectedConnectionId !== undefined
      ? (publishDraftsByConn[selectedConnectionId] ?? defaultPublishDraft)
      : defaultPublishDraft;

  const activeTemplates =
    selectedConnectionId !== undefined ? (templatesByConn[selectedConnectionId] ?? []) : [];

  const activeScheduleConfig =
    selectedConnectionId !== undefined
      ? (scheduleConfigByConn[selectedConnectionId] ?? DEFAULT_SCHEDULE_CONFIG)
      : DEFAULT_SCHEDULE_CONFIG;

  const activeScheduleStatus =
    selectedConnectionId !== undefined
      ? (scheduledStatusByConn[selectedConnectionId] ?? IDLE_SCHEDULE_STATUS)
      : IDLE_SCHEDULE_STATUS;

  const scheduledConnIds = useMemo(() => {
    const ids = new Set<number>();
    for (const [key, status] of Object.entries(scheduledStatusByConn)) {
      if (status.running) ids.add(Number(key));
    }
    return ids;
  }, [scheduledStatusByConn]);

  const updatePublishDraftForConn = useCallback(
    (connId: number, updater: Partial<PublishDraft> | ((prev: PublishDraft) => PublishDraft)) => {
      setPublishDraftsByConn((prev) => {
        const current = prev[connId] ?? defaultPublishDraft;
        const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
        return { ...prev, [connId]: next };
      });
    },
    [],
  );

  // Prune stale collapsed connection folder IDs once the connection catalog is ready.
  useEffect(() => {
    if (connStatus !== "ready") return;
    const validIds = new Set(catalog.folders.map((folder) => folder.id));
    setCollapsedConnFolderIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [connStatus, catalog.folders]);

  // Prune stale topic selection and collapsed topic folders once the subscription catalog is ready.
  useEffect(() => {
    if (selectedConnectionId === undefined || topicStatus !== "ready") return;
    setViewStatesByConn((prev) => {
      const current = prev[selectedConnectionId];
      if (!current) return prev;

      let nextSelection = current.topicSelection;
      if (nextSelection?.kind === "entry") {
        if (!topicCatalog.subscriptions.some((sub) => sub.id === nextSelection!.id)) {
          nextSelection = null;
        }
      } else if (nextSelection?.kind === "folder") {
        if (!topicCatalog.folders.some((folder) => folder.id === nextSelection!.id)) {
          nextSelection = null;
        }
      }

      const validFolderIds = new Set(topicCatalog.folders.map((folder) => folder.id));
      const filteredCollapsed = current.collapsedTopicFolderIds.filter((id) =>
        validFolderIds.has(id),
      );
      const collapsedChanged =
        filteredCollapsed.length !== current.collapsedTopicFolderIds.length;

      if (nextSelection === current.topicSelection && !collapsedChanged) {
        return prev;
      }

      return {
        ...prev,
        [selectedConnectionId]: {
          ...current,
          topicSelection: nextSelection,
          collapsedTopicFolderIds: collapsedChanged
            ? filteredCollapsed
            : current.collapsedTopicFolderIds,
        },
      };
    });
  }, [selectedConnectionId, topicStatus, topicCatalog.folders, topicCatalog.subscriptions]);

  // Load persisted messages when switching connections in desktop runtime
  useEffect(() => {
    if (!hasRuntime || selectedConnectionId === undefined) return;
    const request = new AbortController();
    const fetchLimit = Number.isFinite(messageRetentionLimit)
      ? Math.min(2000, Math.max(50, messageRetentionLimit))
      : 2000;
    void MQTT.listMessages.with({ signal: request.signal })(selectedConnectionId, fetchLimit).then(
      (items) => {
        if (request.signal.aborted) return;
        const converted = items.map(toFrontendMessage);
        const limit = messageLimitRef.current;
        setMessagesByConn((prev) => {
          const existing = prev[selectedConnectionId] ?? [];
          if (existing.length === 0) {
            return { ...prev, [selectedConnectionId]: capMessageList(converted, limit) };
          }
          const seen = new Set(converted.map((item) => item.id));
          const merged = [...converted];
          for (const item of existing) {
            if (!seen.has(item.id)) {
              merged.push(item);
            }
          }
          merged.sort((a, b) => b.timestampMs - a.timestampMs);
          return { ...prev, [selectedConnectionId]: capMessageList(merged, limit) };
        });

        const persistedSys = converted.filter((item) => isSysTopic(item.topic));
        if (persistedSys.length > 0) {
          setSysEntriesByConn((prev) => ({
            ...prev,
            [selectedConnectionId]: applySysMessages(
              prev[selectedConnectionId] ?? new Map(),
              persistedSys,
            ),
          }));
        }
      },
      () => {},
    );
    return () => request.abort();
  }, [hasRuntime, selectedConnectionId, messageRetentionLimit]);

  // Load subscription catalog for the active connection
  useEffect(() => {
    if (selectedConnectionId === undefined) {
      setTopicCatalog(emptySubscriptionCatalog);
      setTopicStatus("idle");
      return;
    }

    if (!hasRuntime) {
      setTopicCatalog(previewSubsByConn[selectedConnectionId] ?? emptySubscriptionCatalog);
      setTopicStatus("ready");
      return;
    }

    setTopicStatus("loading");
    const request = new AbortController();
    void Subscriptions.list.with({ signal: request.signal })(selectedConnectionId).then(
      (value) => {
        if (request.signal.aborted) return;
        setTopicCatalog(value);
        setTopicStatus("ready");
      },
      () => {
        if (!request.signal.aborted) setTopicStatus("error");
      },
    );
    return () => request.abort();
  }, [hasRuntime, selectedConnectionId, topicRevision, previewSubsByConn]);

  const currentConnFolder =
    selection?.kind === "folder" ? selection.id : selectedConnection?.folderId ?? 0;

  const selectedSubscription =
    topicSelection?.kind === "entry"
      ? topicCatalog.subscriptions.find((item) => item.id === topicSelection.id)
      : undefined;

  const currentTopicFolder =
    topicSelection?.kind === "folder" ? topicSelection.id : selectedSubscription?.folderId ?? 0;

  const activeMessages = useMemo(() => {
    if (selectedConnectionId === undefined) return [];
    return messagesByConn[selectedConnectionId] ?? [];
  }, [messagesByConn, selectedConnectionId]);

  const activeSysEntries = useMemo(() => {
    if (selectedConnectionId === undefined) return emptySysEntries;
    return sysEntriesByConn[selectedConnectionId] ?? emptySysEntries;
  }, [selectedConnectionId, sysEntriesByConn]);

  const isReceivePaused = selectedConnectionId !== undefined && Boolean(pausedByConn[selectedConnectionId]);
  const isSysMonitoring =
    selectedConnectionId !== undefined && Boolean(sysMonitorByConn[selectedConnectionId]);
  const isSysMonitorBusy =
    selectedConnectionId !== undefined && Boolean(sysMonitorBusyByConn[selectedConnectionId]);
  const activeSysError =
    selectedConnectionId !== undefined ? (sysErrorByConn[selectedConnectionId] ?? null) : null;

  // Sync persisted $SYS monitor status when switching to a connected session in desktop runtime.
  useEffect(() => {
    if (!hasRuntime || selectedConnectionId === undefined) return;
    const request = new AbortController();
    void MQTT.sysMonitorStatus.with({ signal: request.signal })(selectedConnectionId).then(
      (enabled) => {
        if (request.signal.aborted) return;
        setSysMonitorByConn((prev) =>
          prev[selectedConnectionId] === enabled ? prev : { ...prev, [selectedConnectionId]: enabled },
        );
      },
      () => {},
    );
    return () => request.abort();
  }, [hasRuntime, selectedConnectionId]);

  const refreshConnections = useCallback(() => {
    if (!hasRuntime) return;
    setConnStatus("loading");
    setConnRevision((v) => v + 1);
  }, [hasRuntime]);

  const refreshSubscriptions = useCallback(() => {
    if (!hasRuntime) return;
    setTopicStatus("loading");
    setTopicRevision((v) => v + 1);
  }, [hasRuntime]);

  const openConnEdit = useCallback(
    (node: CatalogNode) => {
      if (connStatus === "ready") setConnDialog({ mode: "edit", node });
    },
    [connStatus],
  );

  const createConnFolder = useCallback(
    (parentId = currentConnFolder) => {
      openConnEdit({ kind: "folder", item: { id: 0, parentId, name: "", position: 0 } });
    },
    [currentConnFolder, openConnEdit],
  );

  const createConnection = useCallback(
    (folderId = currentConnFolder) => {
      openConnEdit({
        kind: "entry",
        item: {
          id: 0,
          folderId,
          name: "",
          brokerUrl: "",
          port: 1883,
          clientId: generateDefaultClientId(),
          protocolVersion: "5.0",
          authType: "none",
          username: "",
          password: "",
          caCertPath: "",
          clientCertPath: "",
          clientKeyPath: "",
          tlsEnabled: false,
          keepAlive: 60,
          connectTimeout: 10,
          autoReconnect: true,
          reconnectPeriod: 4,
          notes: "",
          position: 0,
        },
      });
    },
    [currentConnFolder, openConnEdit],
  );

  const createTopicFolder = useCallback(
    (parentId = currentTopicFolder) => {
      if (selectedConnectionId === undefined || topicStatus !== "ready") return;
      setSubDialog({
        mode: "edit",
        node: {
          kind: "folder",
          item: { id: 0, connectionId: selectedConnectionId, parentId, name: "", position: 0 },
        },
      });
    },
    [selectedConnectionId, topicStatus, currentTopicFolder],
  );

  const createSubscription = useCallback(
    (folderId = currentTopicFolder) => {
      if (selectedConnectionId === undefined || topicStatus !== "ready") return;
      setSubDialog({
        mode: "edit",
        node: {
          kind: "entry",
          item: {
            id: 0,
            connectionId: selectedConnectionId,
            folderId,
            topicFilter: "",
            qos: 0,
            alias: "",
            enabled: true,
            color: "",
            position: 0,
          },
        },
      });
    },
    [selectedConnectionId, topicStatus, currentTopicFolder],
  );

  async function commitConnection({ mode, node }: ConnectionDialogRequest) {
    if (!hasRuntime) {
      if (mode === "edit") {
        if (node.kind === "folder") {
          const name = node.item.name.trim();
          if (!name) throw new Error(t("app.errFolderName"));
          const saved = { ...node.item, name, id: node.item.id || nextId() };
          setCatalog((prev) => ({
            ...prev,
            folders:
              node.item.id === 0
                ? [...prev.folders, saved]
                : prev.folders.map((f) => (f.id === saved.id ? saved : f)),
          }));
        } else {
          const name = node.item.name.trim();
          const brokerUrl = node.item.brokerUrl.trim();
          if (!name) throw new Error(t("app.errConnName"));
          if (!brokerUrl) throw new Error(t("app.errBrokerUrl"));
          const port = node.item.port || (node.item.tlsEnabled ? 8883 : 1883);
          if (port < 1 || port > 65535) throw new Error(t("app.errInvalidPort"));
          const saved: Connection = {
            ...node.item,
            name,
            brokerUrl,
            port,
            clientId: node.item.clientId.trim() || generateDefaultClientId(),
            keepAlive: Math.max(0, node.item.keepAlive ?? 60),
            connectTimeout: Math.max(1, node.item.connectTimeout || 10),
            autoReconnect: node.item.autoReconnect ?? true,
            reconnectPeriod: Math.max(1, node.item.reconnectPeriod || 4),
            id: node.item.id || nextId(),
          };
          setCatalog((prev) => ({
            ...prev,
            connections:
              node.item.id === 0
                ? [...prev.connections, saved]
                : prev.connections.map((c) => (c.id === saved.id ? saved : c)),
          }));
          setSelection({ kind: "entry", id: saved.id });
        }
      } else {
        if (node.kind === "folder") {
          const folder = node.item;
          setCatalog((prev) => ({
            folders: prev.folders
              .filter((f) => f.id !== folder.id)
              .map((f) => (f.parentId === folder.id ? { ...f, parentId: folder.parentId } : f)),
            connections: prev.connections.map((c) =>
              c.folderId === folder.id ? { ...c, folderId: folder.parentId } : c,
            ),
          }));
        } else {
          setCatalog((prev) => ({
            ...prev,
            connections: prev.connections.filter((c) => c.id !== node.item.id),
          }));
        }
        setSelection((current) => {
          if (current?.kind !== node.kind || current.id !== node.item.id) return current;
          return node.kind === "folder" && node.item.parentId !== 0
            ? { kind: "folder", id: node.item.parentId }
            : null;
        });
      }
      setConnDialog(null);
      return;
    }

    if (mode === "edit") {
      const saved =
        node.kind === "folder"
          ? await Connections.saveFolder(node.item)
          : await Connections.saveConnection(node.item);
      if (node.kind === "entry") {
        setSelection({ kind: "entry", id: saved.id });
      }
    } else {
      if (node.kind === "folder") await Connections.deleteFolder(node.item.id);
      else await Connections.deleteConnection(node.item.id);

      setSelection((current) => {
        if (current?.kind !== node.kind || current.id !== node.item.id) return current;
        return node.kind === "folder" && node.item.parentId !== 0
          ? { kind: "folder", id: node.item.parentId }
          : null;
      });
    }

    setConnDialog(null);
    refreshConnections();
  }

  async function commitSubscription({ mode, node }: SubscriptionDialogRequest) {
    if (!hasRuntime) {
      const connId = node.item.connectionId;
      if (mode === "edit") {
        if (node.kind === "folder") {
          const name = node.item.name.trim();
          if (!name) throw new Error(t("app.errFolderName"));
          const saved = { ...node.item, name, id: node.item.id || nextId() };
          setPreviewSubsByConn((prev) => {
            const current = prev[connId] ?? emptySubscriptionCatalog;
            return {
              ...prev,
              [connId]: {
                ...current,
                folders:
                  node.item.id === 0
                    ? [...current.folders, saved]
                    : current.folders.map((f) => (f.id === saved.id ? saved : f)),
              },
            };
          });
          setTopicSelectionForConn(connId, { kind: "folder", id: saved.id });
        } else {
          const topicFilter = node.item.topicFilter.trim();
          if (!topicFilter) throw new Error(t("app.errTopicFilter"));
          const saved = {
            ...node.item,
            topicFilter,
            alias: node.item.alias.trim(),
            id: node.item.id || nextId(),
          };
          setPreviewSubsByConn((prev) => {
            const current = prev[connId] ?? emptySubscriptionCatalog;
            return {
              ...prev,
              [connId]: {
                ...current,
                subscriptions:
                  node.item.id === 0
                    ? [...current.subscriptions, saved]
                    : current.subscriptions.map((s) => (s.id === saved.id ? saved : s)),
              },
            };
          });
          setTopicSelectionForConn(connId, { kind: "entry", id: saved.id });
        }
      } else {
        setPreviewSubsByConn((prev) => {
          const current = prev[connId] ?? emptySubscriptionCatalog;
          if (node.kind === "folder") {
            const folder = node.item;
            return {
              ...prev,
              [connId]: {
                folders: current.folders
                  .filter((f) => f.id !== folder.id)
                  .map((f) => (f.parentId === folder.id ? { ...f, parentId: folder.parentId } : f)),
                subscriptions: current.subscriptions.map((s) =>
                  s.folderId === folder.id ? { ...s, folderId: folder.parentId } : s,
                ),
              },
            };
          }
          return {
            ...prev,
            [connId]: {
              ...current,
              subscriptions: current.subscriptions.filter((s) => s.id !== node.item.id),
            },
          };
        });
        setTopicSelectionForConn(connId, (current) => {
          if (current?.kind !== node.kind || current.id !== node.item.id) return current;
          return node.kind === "folder" && node.item.parentId !== 0
            ? { kind: "folder", id: node.item.parentId }
            : null;
        });
      }
      setSubDialog(null);
      return;
    }

    const connId = node.item.connectionId;
    if (mode === "edit") {
      const saved =
        node.kind === "folder"
          ? await Subscriptions.saveFolder(node.item)
          : await Subscriptions.saveSubscription(node.item);
      setTopicSelectionForConn(connId, { kind: node.kind, id: saved.id });
    } else {
      if (node.kind === "folder") {
        await Subscriptions.deleteFolder(connId, node.item.id);
      } else {
        await Subscriptions.deleteSubscription(connId, node.item.id);
      }
      setTopicSelectionForConn(connId, (current) => {
        if (current?.kind !== node.kind || current.id !== node.item.id) return current;
        return node.kind === "folder" && node.item.parentId !== 0
          ? { kind: "folder", id: node.item.parentId }
          : null;
      });
    }

    setSubDialog(null);
    refreshSubscriptions();
  }

  async function handleToggleSubscriptionEnabled(sub: Subscription, enabled: boolean) {
    if (!hasRuntime) {
      setPreviewSubsByConn((prev) => {
        const current = prev[sub.connectionId] ?? emptySubscriptionCatalog;
        return {
          ...prev,
          [sub.connectionId]: {
            ...current,
            subscriptions: current.subscriptions.map((item) =>
              item.id === sub.id ? { ...item, enabled } : item,
            ),
          },
        };
      });
      showToast({
        body: enabled
          ? t("app.subEnabled", { topic: sub.topicFilter })
          : t("app.subDisabled", { topic: sub.topicFilter }),
        uniqueID: `sub-toggle-${sub.id}`,
      });
      return;
    }

    try {
      await Subscriptions.setSubscriptionEnabled(sub.connectionId, sub.id, enabled);
      refreshSubscriptions();
      showToast({
        body: enabled
          ? t("app.subEnabled", { topic: sub.topicFilter })
          : t("app.subDisabled", { topic: sub.topicFilter }),
        uniqueID: `sub-toggle-${sub.id}`,
      });
    } catch (err) {
      showToast({
        body: err instanceof Error ? err.message : t("app.subToggleFailed"),
        type: "error",
        uniqueID: `sub-toggle-err-${sub.id}`,
      });
    }
  }

  async function handleSetAllSubscriptionsEnabled(enabled: boolean) {
    if (selectedConnectionId === undefined) return;
    const connId = selectedConnectionId;

    if (!hasRuntime) {
      const toggled = topicCatalog.subscriptions.filter((item) => item.enabled !== enabled).length;
      setPreviewSubsByConn((prev) => {
        const current = prev[connId] ?? emptySubscriptionCatalog;
        return {
          ...prev,
          [connId]: {
            ...current,
            subscriptions: current.subscriptions.map((item) =>
              item.enabled !== enabled ? { ...item, enabled } : item,
            ),
          },
        };
      });
      showToast({
        body: enabled
          ? t("app.allSubsEnabled", { count: toggled })
          : t("app.allSubsDisabled", { count: toggled }),
        uniqueID: `sub-toggle-all-${connId}`,
      });
      return;
    }

    try {
      const toggled = await Subscriptions.setAllSubscriptionsEnabled(connId, enabled);
      refreshSubscriptions();
      showToast({
        body: enabled
          ? t("app.allSubsEnabled", { count: toggled })
          : t("app.allSubsDisabled", { count: toggled }),
        uniqueID: `sub-toggle-all-${connId}`,
      });
    } catch (err) {
      showToast({
        body: err instanceof Error ? err.message : t("app.batchSubFailed"),
        type: "error",
        uniqueID: `sub-toggle-all-err-${connId}`,
      });
    }
  }

  const handleChangeSubscriptionColor = useCallback(
    async (sub: Subscription, color: TopicColor) => {
      const normalized = normalizeTopicColor(color);
      const previousTopicCatalog = topicCatalog;

      if (!hasRuntime) {
        setPreviewSubsByConn((prev) => {
          const current = prev[sub.connectionId] ?? emptySubscriptionCatalog;
          return {
            ...prev,
            [sub.connectionId]: {
              ...current,
              subscriptions: current.subscriptions.map((item) =>
                item.id === sub.id ? { ...item, color: normalized } : item,
              ),
            },
          };
        });
        return;
      }

      setTopicCatalog((prev) => ({
        ...prev,
        subscriptions: prev.subscriptions.map((item) =>
          item.id === sub.id ? { ...item, color: normalized } : item,
        ),
      }));

      try {
        await Subscriptions.setSubscriptionColor(sub.connectionId, sub.id, normalized);
      } catch (err) {
        setTopicCatalog(previousTopicCatalog);
        showToast({
          body: err instanceof Error ? err.message : t("app.colorUpdateFailed"),
          type: "error",
          uniqueID: `sub-color-err-${sub.id}`,
        });
      }
    },
    [hasRuntime, showToast, t, topicCatalog],
  );

  const handleReorderConnections = useCallback(
    async (plan: TreeReorderPlan) => {
      const previousCatalog = catalog;
      const reordered = applyLocalTreeReorder(catalog.folders, catalog.connections, plan);
      setCatalog({ folders: reordered.folders, connections: reordered.entries });

      if (plan.targetParentId > 0) {
        setCollapsedConnFolderIds((prev) =>
          prev.includes(plan.targetParentId)
            ? prev.filter((id) => id !== plan.targetParentId)
            : prev,
        );
      }

      if (!hasRuntime) return;
      try {
        await Connections.reorder(plan);
      } catch (err) {
        setCatalog(previousCatalog);
        showToast({
          body: err instanceof Error ? err.message : t("app.connReorderFailed"),
          type: "error",
          uniqueID: "conn-reorder-err",
        });
      }
    },
    [catalog, hasRuntime, showToast, t],
  );

  const handleReorderSubscriptions = useCallback(
    async (plan: TreeReorderPlan) => {
      if (selectedConnectionId === undefined) return;
      const connId = selectedConnectionId;
      const previousTopicCatalog = topicCatalog;
      const reordered = applyLocalTreeReorder(
        topicCatalog.folders,
        topicCatalog.subscriptions,
        plan,
      );
      const nextSubCatalog: SubscriptionCatalog = {
        folders: reordered.folders,
        subscriptions: reordered.entries,
      };

      setTopicCatalog(nextSubCatalog);
      if (!hasRuntime) {
        setPreviewSubsByConn((prev) => ({
          ...prev,
          [connId]: nextSubCatalog,
        }));
      }

      if (plan.targetParentId > 0) {
        setViewStatesByConn((prev) => {
          const current = prev[connId] ?? DEFAULT_CONNECTION_VIEW_STATE;
          if (!current.collapsedTopicFolderIds.includes(plan.targetParentId)) return prev;
          return {
            ...prev,
            [connId]: {
              ...current,
              collapsedTopicFolderIds: current.collapsedTopicFolderIds.filter(
                (id) => id !== plan.targetParentId,
              ),
            },
          };
        });
      }

      if (!hasRuntime) return;
      try {
        await Subscriptions.reorder(connId, plan);
      } catch (err) {
        setTopicCatalog(previousTopicCatalog);
        showToast({
          body: err instanceof Error ? err.message : t("app.topicReorderFailed"),
          type: "error",
          uniqueID: "sub-reorder-err",
        });
      }
    },
    [hasRuntime, selectedConnectionId, showToast, t, topicCatalog],
  );

  const handleToggleConnect = useCallback(
    async (conn: Connection) => {
      const current = connectionStates[conn.id] ?? "disconnected";

      if (!hasRuntime) {
        const next: ConnectionStatus = current === "connected" ? "disconnected" : "connected";
        setConnectionStates((prev) => ({ ...prev, [conn.id]: next }));
        if (next === "disconnected") {
          setSysMonitorByConn((prev) => ({ ...prev, [conn.id]: false }));
        }
        showToast({
          body:
            next === "connected"
              ? t("app.sessionConnected", { name: conn.name })
              : t("app.sessionDisconnected", { name: conn.name }),
          uniqueID: `conn-state-${conn.id}`,
        });
        return;
      }

      if (current === "connected" || current === "connecting") {
        try {
          await MQTT.disconnect(conn.id);
          setConnectionStates((prev) => ({ ...prev, [conn.id]: "disconnected" }));
          setSysMonitorByConn((prev) => ({ ...prev, [conn.id]: false }));
          showToast({
            body: t("app.connDisconnected", { name: conn.name }),
            uniqueID: `conn-state-${conn.id}`,
          });
        } catch (err) {
          showToast({
            body: err instanceof Error ? err.message : t("app.disconnectFailed"),
            type: "error",
            uniqueID: `conn-err-${conn.id}`,
          });
        }
        return;
      }

      setConnectionStates((prev) => ({ ...prev, [conn.id]: "connecting" }));
      try {
        await MQTT.connect(conn.id);
        setConnectionStates((prev) => ({ ...prev, [conn.id]: "connected" }));
        showToast({
          body: t("app.connConnected", { name: conn.name }),
          uniqueID: `conn-state-${conn.id}`,
        });
      } catch (err) {
        setConnectionStates((prev) => ({ ...prev, [conn.id]: "disconnected" }));
        showToast({
          body: err instanceof Error ? err.message : t("app.connectFailed"),
          type: "error",
          uniqueID: `conn-err-${conn.id}`,
        });
      }
    },
    [connectionStates, hasRuntime, showToast, t],
  );

  const handleToggleSysMonitor = useCallback(
    async (connId: number, enabled: boolean) => {
      if (!hasRuntime) {
        setSysMonitorByConn((prev) => ({ ...prev, [connId]: enabled }));
        if (enabled) {
          const samples = createPreviewSysMessages(connId);
          setSysEntriesByConn((prev) => ({
            ...prev,
            [connId]: applySysMessages(prev[connId] ?? new Map(), samples),
          }));
        }
        showToast({
          body: enabled ? t("sys.monitorEnabledToast") : t("sys.monitorDisabledToast"),
          uniqueID: `sys-mon-${connId}`,
        });
        return;
      }

      setSysMonitorBusyByConn((prev) => ({ ...prev, [connId]: true }));
      setSysErrorByConn((prev) => ({ ...prev, [connId]: null }));
      try {
        await MQTT.setSysMonitor(connId, enabled);
        setSysMonitorByConn((prev) => ({ ...prev, [connId]: enabled }));
        showToast({
          body: enabled ? t("sys.monitorEnabledToast") : t("sys.monitorDisabledToast"),
          uniqueID: `sys-mon-${connId}`,
        });
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err);
        setSysErrorByConn((prev) => ({ ...prev, [connId]: rawErr }));
        const looksRejected =
          enabled &&
          /0x8|not authorized|\u62d2\u7edd|failed to subscribe|rejected|invalid/i.test(rawErr);
        showToast({
          body: looksRejected
            ? t("sys.monitorRejectedToast")
            : t("sys.monitorFailedToast", { error: rawErr }),
          type: "error",
          uniqueID: `sys-mon-err-${connId}`,
        });
      } finally {
        setSysMonitorBusyByConn((prev) => ({ ...prev, [connId]: false }));
      }
    },
    [hasRuntime, showToast, t],
  );

  const handleClearSysEntries = useCallback((connId: number) => {
    setSysEntriesByConn((prev) => ({ ...prev, [connId]: new Map() }));
  }, []);

  const handleDismissSysError = useCallback((connId: number) => {
    setSysErrorByConn((prev) => ({ ...prev, [connId]: null }));
  }, []);

  function handleToggleReceivePaused(paused: boolean) {
    if (selectedConnectionId === undefined) return;
    setPausedByConn((prev) => ({ ...prev, [selectedConnectionId]: paused }));
    if (hasRuntime) {
      void MQTT.setReceivePaused(selectedConnectionId, paused).catch(() => {});
    }
    showToast({
      body: paused ? t("app.receivePaused") : t("app.receiveResumed"),
      uniqueID: `pause-state-${selectedConnectionId}`,
    });
  }

  const handleCopyText = useCallback(
    (text: string, label: string) => {
      if (typeof navigator === "undefined" || !navigator.clipboard) return;
      void navigator.clipboard.writeText(text).then(
        () => showToast({ body: t("common.copiedItem", { label }), uniqueID: "copy-ok" }),
        () => showToast({ body: t("common.clipboardError"), type: "error", uniqueID: "copy-err" }),
      );
    },
    [showToast, t],
  );

  const handleSelectTopicScope = useCallback(
    (next: ExplorerSelection | null) => {
      updateActiveViewState({ topicSelection: next });
      if (next?.kind === "entry" && selectedConnectionId !== undefined) {
        const sub = topicCatalog.subscriptions.find((item) => item.id === next.id);
        const currentDraft = publishDraftsByConn[selectedConnectionId] ?? defaultPublishDraft;
        if (sub && isConcretePublishTopic(sub.topicFilter) && currentDraft.topic.trim() === "") {
          updatePublishDraftForConn(selectedConnectionId, { topic: sub.topicFilter });
        }
      }
    },
    [
      updateActiveViewState,
      selectedConnectionId,
      topicCatalog.subscriptions,
      publishDraftsByConn,
      updatePublishDraftForConn,
    ],
  );

  const handleFillPublish = useCallback(
    (topic: string, payload: string, qos: 0 | 1 | 2) => {
      if (selectedConnectionId === undefined) return;
      const jsonCheck = formatJsonPayload(payload);
      updatePublishDraftForConn(selectedConnectionId, {
        topic,
        payload: jsonCheck.valid ? jsonCheck.formatted : payload,
        qos,
        format: jsonCheck.valid ? "json" : "plaintext",
      });
      publishPanel.expand();
    },
    [selectedConnectionId, updatePublishDraftForConn, publishPanel],
  );

  const handleFillPublishTopic = useCallback(
    (topic: string) => {
      if (selectedConnectionId === undefined) return;
      updatePublishDraftForConn(selectedConnectionId, { topic });
      publishPanel.expand();
    },
    [selectedConnectionId, updatePublishDraftForConn, publishPanel],
  );

  function handleClearPublish() {
    if (selectedConnectionId === undefined) return;
    updatePublishDraftForConn(selectedConnectionId, {
      topic: "",
      payload: "",
    });
  }

  const publishSingleMessage = useCallback(
    async (connId: number, draft: PublishDraft, seq: number, silent: boolean): Promise<boolean> => {
      const nowMs = Date.now();
      const renderedTopic = renderPublishTemplateText(draft.topic, { seq, nowMs }).trim();
      const renderedPayload = renderPublishTemplateText(draft.payload, { seq, nowMs });
      if (!renderedTopic) return false;

      if (!hasRuntime) {
        const newMsg: MqttMessage = {
          id: `pub-${nowMs}-${seq}-${Math.random().toString(36).slice(2, 7)}`,
          connectionId: connId,
          topic: renderedTopic,
          payload: renderedPayload,
          direction: "published",
          qos: draft.qos,
          retained: draft.retained,
          timestampMs: nowMs,
        };
        setMessagesByConn((prev) => ({
          ...prev,
          [connId]: capMessageList([newMsg, ...(prev[connId] ?? [])], messageLimitRef.current),
        }));
        if (!silent) {
          showToast({
            body: t("app.publishedTo", { topic: renderedTopic }),
            uniqueID: "publish-sent",
          });
        }
        return true;
      }

      try {
        const saved = await MQTT.publish({
          connectionId: connId,
          topic: renderedTopic,
          payload: renderedPayload,
          qos: draft.qos,
          retained: draft.retained,
        });
        const converted = toFrontendMessage(saved);
        setMessagesByConn((prev) => {
          const current = prev[connId] ?? [];
          if (current.some((item) => item.id === converted.id)) return prev;
          return {
            ...prev,
            [connId]: capMessageList([converted, ...current], messageLimitRef.current),
          };
        });
        if (!silent) {
          showToast({
            body: t("app.publishedTo", { topic: renderedTopic }),
            uniqueID: "publish-sent",
          });
        }
        return true;
      } catch (err) {
        showToast({
          body: err instanceof Error ? err.message : t("app.publishFailed"),
          type: "error",
          uniqueID: silent ? `schedule-pub-err-${connId}` : "publish-err",
        });
        return false;
      }
    },
    [hasRuntime, showToast, t],
  );

  async function handlePublish() {
    if (!selectedConnection) return;
    if (!publishDraft.topic.trim()) return;
    const nextSeq = (manualSeqByConnRef.current.get(selectedConnection.id) ?? 0) + 1;
    manualSeqByConnRef.current.set(selectedConnection.id, nextSeq);
    await publishSingleMessage(selectedConnection.id, publishDraft, nextSeq, false);
  }

  const stopScheduledPublishForConn = useCallback(
    (connId: number, notice?: string) => {
      const existing = schedulersRef.current.get(connId);
      if (existing) {
        existing.active = false;
        if (existing.timerId !== null) {
          window.clearTimeout(existing.timerId);
          existing.timerId = null;
        }
        schedulersRef.current.delete(connId);
      }
      setScheduledStatusByConn((prev) => {
        const cur = prev[connId];
        if (!cur || !cur.running) return prev;
        return {
          ...prev,
          [connId]: { ...cur, running: false },
        };
      });
      if (notice) {
        showToast({ body: notice, uniqueID: `schedule-stop-${connId}` });
      }
    },
    [showToast],
  );

  const startScheduledPublishForConn = useCallback(
    (connId: number) => {
      const draft = publishDraftsByConn[connId] ?? defaultPublishDraft;
      const trimmedTopic = draft.topic.trim();
      if (!trimmedTopic) {
        showToast({ body: t("app.scheduleNeedTopic"), type: "error", uniqueID: "schedule-no-topic" });
        return;
      }
      if ((connectionStatesRef.current[connId] ?? "disconnected") !== "connected") {
        showToast({ body: t("app.scheduleNeedConnect"), type: "error", uniqueID: "schedule-disconnected" });
        return;
      }

      const rawConfig = scheduleConfigByConn[connId] ?? DEFAULT_SCHEDULE_CONFIG;
      const intervalMs = Math.min(3_600_000, Math.max(100, Math.round(rawConfig.intervalMs || 1000)));
      const totalCount = Math.min(100_000, Math.max(0, Math.round(rawConfig.totalCount || 0)));

      // Clear any previous loop cleanly before launching a new one.
      stopScheduledPublishForConn(connId);

      const snapshotDraft: PublishDraft = { ...draft };
      const runner = { timerId: null as number | null, active: true, seq: 0 };
      schedulersRef.current.set(connId, runner);

      setScheduledStatusByConn((prev) => ({
        ...prev,
        [connId]: {
          running: true,
          sentCount: 0,
          totalCount,
          intervalMs,
          topic: trimmedTopic,
        },
      }));

      const connName = catalogRef.current.connections.find((c) => c.id === connId)?.name ?? "";

      const runTick = async () => {
        if (!runner.active) return;
        if ((connectionStatesRef.current[connId] ?? "disconnected") !== "connected") {
          stopScheduledPublishForConn(
            connId,
            connName
              ? tRef.current("app.scheduleStoppedNamed", { name: connName })
              : tRef.current("app.scheduleStopped"),
          );
          return;
        }

        runner.seq += 1;
        const ok = await publishSingleMessage(connId, snapshotDraft, runner.seq, true);
        if (!runner.active) return;
        if (!ok) {
          stopScheduledPublishForConn(connId);
          return;
        }

        setScheduledStatusByConn((prev) => {
          const cur = prev[connId];
          if (!cur) return prev;
          return {
            ...prev,
            [connId]: { ...cur, sentCount: runner.seq },
          };
        });

        if (totalCount > 0 && runner.seq >= totalCount) {
          stopScheduledPublishForConn(
            connId,
            connName
              ? tRef.current("app.scheduleCompletedNamed", { name: connName, count: runner.seq })
              : tRef.current("app.scheduleCompleted", { count: runner.seq }),
          );
          return;
        }

        runner.timerId = window.setTimeout(() => {
          void runTick();
        }, intervalMs);
      };

      void runTick();
    },
    [publishDraftsByConn, scheduleConfigByConn, publishSingleMessage, showToast, stopScheduledPublishForConn, t],
  );

  // Auto-stop background schedulers if their connection disconnects or gets deleted.
  useEffect(() => {
    const existingIds = new Set(catalog.connections.map((c) => c.id));
    for (const [connId] of schedulersRef.current.entries()) {
      if (!existingIds.has(connId)) {
        stopScheduledPublishForConn(connId);
        continue;
      }
      if ((connectionStates[connId] ?? "disconnected") === "disconnected") {
        const name = catalog.connections.find((c) => c.id === connId)?.name;
        stopScheduledPublishForConn(
          connId,
          name
            ? tRef.current("app.scheduleAutoStoppedNamed", { name })
            : tRef.current("app.scheduleAutoStopped"),
        );
      }
    }
  }, [catalog.connections, connectionStates, stopScheduledPublishForConn]);

  // Clear any active timers when unmounting.
  useEffect(() => {
    return () => {
      for (const [, runner] of schedulersRef.current.entries()) {
        runner.active = false;
        if (runner.timerId !== null) {
          window.clearTimeout(runner.timerId);
        }
      }
      schedulersRef.current.clear();
    };
  }, []);

  const handleSavePublishTemplate = useCallback(
    async (tplInput: PublishTemplateSaveInput) => {
      if (selectedConnectionId === undefined) return;
      const connId = selectedConnectionId;
      const name = tplInput.name.trim();
      const topic = tplInput.topic.trim();
      if (!name) throw new Error(t("app.errTemplateName"));
      if (!topic) throw new Error(t("app.errTemplateTopic"));

      if (!hasRuntime) {
        const saved: PublishTemplate = {
          id: tplInput.id && tplInput.id > 0 ? tplInput.id : nextId(),
          connectionId: connId,
          name,
          topic,
          payload: tplInput.payload,
          qos: tplInput.qos,
          retained: tplInput.retained,
          format: tplInput.format,
          updatedAt: Date.now(),
        };
        setTemplatesByConn((prev) => {
          const current = prev[connId] ?? [];
          const next =
            tplInput.id && tplInput.id > 0
              ? current.map((item) => (item.id === saved.id ? saved : item))
              : [saved, ...current];
          next.sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id);
          return { ...prev, [connId]: next };
        });
        showToast({ body: t("app.templateSaved", { name: saved.name }), uniqueID: `tpl-save-${saved.id}` });
        return saved;
      }

      const saved = await Templates.save({
        id: tplInput.id ?? 0,
        connectionId: connId,
        name,
        topic,
        payload: tplInput.payload,
        qos: tplInput.qos,
        retained: tplInput.retained,
        format: tplInput.format,
        updatedAt: Date.now(),
      });
      setTemplatesByConn((prev) => {
        const current = prev[connId] ?? [];
        const exists = current.some((item) => item.id === saved.id);
        const next = exists
          ? current.map((item) => (item.id === saved.id ? saved : item))
          : [saved, ...current];
        next.sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id);
        return { ...prev, [connId]: next };
      });
      showToast({ body: t("app.templateSaved", { name: saved.name }), uniqueID: `tpl-save-${saved.id}` });
      return saved;
    },
    [hasRuntime, selectedConnectionId, showToast, t],
  );

  const handleDeletePublishTemplate = useCallback(
    async (tpl: PublishTemplate) => {
      const connId = tpl.connectionId;
      if (hasRuntime) {
        try {
          await Templates.delete(connId, tpl.id);
        } catch (err) {
          showToast({
            body: err instanceof Error ? err.message : t("app.templateDeleteFailed"),
            type: "error",
            uniqueID: `tpl-del-err-${tpl.id}`,
          });
          return;
        }
      }
      setTemplatesByConn((prev) => ({
        ...prev,
        [connId]: (prev[connId] ?? []).filter((item) => item.id !== tpl.id),
      }));
      showToast({ body: t("app.templateDeleted", { name: tpl.name }), uniqueID: `tpl-del-${tpl.id}` });
    },
    [hasRuntime, showToast, t],
  );

  async function handleClearMessages() {
    if (!selectedConnection) return;
    const connId = selectedConnection.id;

    let scopeFilters: string[] | null = null;
    let successText = t("app.clearedAll");

    if (topicSelection?.kind === "entry") {
      const sub = topicCatalog.subscriptions.find((item) => item.id === topicSelection.id);
      if (!sub) return;
      scopeFilters = [sub.topicFilter];
      successText = t("app.clearedTopic");
    } else if (topicSelection?.kind === "folder") {
      const subs = collectFolderSubscriptions(
        topicSelection.id,
        topicCatalog.folders,
        topicCatalog.subscriptions,
      );
      scopeFilters = subs.map((item) => item.topicFilter);
      successText = t("app.clearedFolder");
    }

    if (scopeFilters !== null && scopeFilters.length === 0) {
      showToast({ body: t("app.clearFolderEmpty"), uniqueID: "clear-messages-empty" });
      return;
    }

    if (hasRuntime) {
      try {
        if (scopeFilters === null) {
          await MQTT.clearMessages(connId);
        } else {
          await MQTT.clearMessagesByTopicFilters(connId, scopeFilters);
        }
      } catch (err) {
        showToast({
          body: err instanceof Error ? err.message : t("app.clearMessagesFailed"),
          type: "error",
          uniqueID: "clear-err",
        });
        return;
      }
    }

    if (scopeFilters === null) {
      setMessagesByConn((prev) => ({ ...prev, [connId]: [] }));
    } else {
      const filtersToRemove = scopeFilters;
      setMessagesByConn((prev) => ({
        ...prev,
        [connId]: (prev[connId] ?? []).filter(
          (msg) => !filtersToRemove.some((filter) => matchesTopicFilter(msg.topic, filter)),
        ),
      }));
    }
    showToast({ body: successText, uniqueID: "clear-messages" });
  }

  const handleFilterByTopic = useCallback(
    (topic: string): boolean => {
      const exactSub = topicCatalog.subscriptions.find((sub) => sub.topicFilter === topic);
      if (exactSub) {
        updateActiveViewState({ topicSelection: { kind: "entry", id: exactSub.id } });
        return true;
      }
      return false;
    },
    [topicCatalog.subscriptions, updateActiveViewState],
  );

  function handlePreviewExport(): string {
    const topicFolders: TopicFolder[] = [];
    const subscriptions: Subscription[] = [];
    const publishTemplates: PublishTemplate[] = [];
    for (const subCat of Object.values(previewSubsByConn)) {
      topicFolders.push(...subCat.folders);
      subscriptions.push(...subCat.subscriptions);
    }
    for (const list of Object.values(templatesByConn)) {
      publishTemplates.push(...list);
    }
    return JSON.stringify(
      {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        connectionFolders: catalog.folders,
        connections: catalog.connections,
        topicFolders,
        subscriptions,
        publishTemplates,
      },
      null,
      2,
    );
  }

  function handlePreviewImport(rawJSON: string) {
    const parsed = JSON.parse(rawJSON) as {
      connectionFolders?: { id: number; parentId: number; name: string; position?: number }[];
      connections?: Connection[];
      topicFolders?: TopicFolder[];
      subscriptions?: Subscription[];
      publishTemplates?: PublishTemplate[];
    };
    const folderMap = new Map<number, number>();
    const newFolders = (parsed.connectionFolders ?? []).map((f) => {
      const id = nextId();
      folderMap.set(f.id, id);
      return {
        ...f,
        id,
        parentId: f.parentId ? (folderMap.get(f.parentId) ?? 0) : 0,
        position: f.position ?? 0,
      };
    });
    const connMap = new Map<number, number>();
    const newConns = (parsed.connections ?? []).map((c) => {
      const id = nextId();
      connMap.set(c.id, id);
      return {
        ...c,
        id,
        folderId: c.folderId ? (folderMap.get(c.folderId) ?? 0) : 0,
        position: c.position ?? 0,
      };
    });
    setCatalog((prev) => ({
      folders: [...prev.folders, ...newFolders],
      connections: [...prev.connections, ...newConns],
    }));

    const tfMap = new Map<number, number>();
    const subsPatch: Record<number, SubscriptionCatalog> = {};
    for (const tf of parsed.topicFolders ?? []) {
      const cid = connMap.get(tf.connectionId);
      if (!cid) continue;
      const id = nextId();
      tfMap.set(tf.id, id);
      subsPatch[cid] ??= { folders: [], subscriptions: [] };
      subsPatch[cid]!.folders.push({
        ...tf,
        id,
        connectionId: cid,
        parentId: tf.parentId ? (tfMap.get(tf.parentId) ?? 0) : 0,
        position: tf.position ?? 0,
      });
    }
    let subCount = 0;
    for (const sub of parsed.subscriptions ?? []) {
      const cid = connMap.get(sub.connectionId);
      if (!cid) continue;
      subsPatch[cid] ??= { folders: [], subscriptions: [] };
      subsPatch[cid]!.subscriptions.push({
        ...sub,
        id: nextId(),
        connectionId: cid,
        folderId: sub.folderId ? (tfMap.get(sub.folderId) ?? 0) : 0,
        alias: sub.alias ?? "",
        enabled: sub.enabled ?? true,
        color: normalizeTopicColor(sub.color),
        position: sub.position ?? 0,
      });
      subCount += 1;
    }
    setPreviewSubsByConn((prev) => ({ ...prev, ...subsPatch }));

    const tplPatch: Record<number, PublishTemplate[]> = {};
    for (const tpl of parsed.publishTemplates ?? []) {
      const cid = connMap.get(tpl.connectionId);
      if (!cid || !tpl.name?.trim() || !tpl.topic?.trim()) continue;
      tplPatch[cid] ??= [];
      tplPatch[cid]!.push({
        ...tpl,
        id: nextId(),
        connectionId: cid,
        qos: tpl.qos === 1 || tpl.qos === 2 ? tpl.qos : 0,
        retained: Boolean(tpl.retained),
        format: tpl.format === "plaintext" ? "plaintext" : "json",
        updatedAt: tpl.updatedAt || Date.now(),
      });
    }
    if (Object.keys(tplPatch).length > 0) {
      setTemplatesByConn((prev) => ({ ...prev, ...tplPatch }));
    }

    return {
      folders: newFolders.length,
      connections: newConns.length,
      topicFolders: tfMap.size,
      subscriptions: subCount,
    };
  }

  return (
    <div className="workbench-shell">
      <header className="workbench-titlebar">
        <div className="titlebar-left">
          <div className="workbench-brand">
            <AppIcon color={settings.appIconColor} size="sm" />
            <h1>{t("app.title")}</h1>
          </div>
        </div>

        <div className="titlebar-right">
          {hasWindowControls ? <WindowControls /> : null}
        </div>
      </header>

      <div className="workbench-body">
        <Layout
          height="fill"
          className="workbench-layout"
          start={
            <>
              {!connectionsPanel.isCollapsed ? (
                <LayoutPanel
                  width={connectionsPanel.size}
                  hasDivider={false}
                  padding={0}
                  isScrollable={false}
                  className="workbench-panel-connections"
                >
                  <ConnectionSidebar
                    catalog={catalog}
                    selection={selection}
                    collapsedFolderIds={collapsedConnFolderIds}
                    onToggleFolderExpanded={handleToggleConnFolderExpanded}
                    onExpandFolders={handleExpandConnFolders}
                    onReorder={(plan) => void handleReorderConnections(plan)}
                    status={connStatus}
                    connectionStates={connectionStates}
                    scheduledConnIds={scheduledConnIds}
                    onSelect={(node) => {
                      if (node.kind !== "entry") return;
                      setSelection({ kind: "entry", id: node.item.id });
                      if (topicsPanel.isCollapsed) {
                        topicsPanel.expand();
                      }
                    }}
                    onToggleConnect={(conn) => void handleToggleConnect(conn)}
                    onEdit={openConnEdit}
                    onDelete={(node) => {
                      if (connStatus === "ready") setConnDialog({ mode: "delete", node });
                    }}
                    onCreateFolder={createConnFolder}
                    onCreateConnection={createConnection}
                    onCopyBrokerUrl={(conn) => handleCopyText(conn.brokerUrl, t("connections.brokerUrlLabel"))}
                    onSettings={() => setSettingsOpen(true)}
                    onRetry={refreshConnections}
                    onCollapse={() => connectionsPanel.collapse()}
                  />
                </LayoutPanel>
              ) : (
                <div className="collapsed-sidebar-rail collapsed-rail-connections">
                  <Tooltip content={t("connections.expand")} placement="end">
                    <Button
                      label={t("connections.expand")}
                      icon={<PanelLeftOpen size={14} strokeWidth={1.7} aria-hidden="true" />}
                      variant="ghost"
                      size="sm"
                      isIconOnly
                      onClick={() => connectionsPanel.expand()}
                    />
                  </Tooltip>
                  <span className="collapsed-rail-title">{t("connections.title")}</span>
                  <div className="collapsed-rail-footer">
                    <Tooltip content={t("settings.open")} placement="end">
                      <Button
                        label={t("settings.open")}
                        icon={<Settings size={14} strokeWidth={1.6} aria-hidden="true" />}
                        variant="ghost"
                        size="sm"
                        isIconOnly
                        onClick={() => setSettingsOpen(true)}
                      />
                    </Tooltip>
                  </div>
                </div>
              )}
              <ResizeHandle
                direction="horizontal"
                hasDivider
                isAlwaysVisible={false}
                resizable={connectionsPanel.props}
                label={t("connections.resizeHandle")}
              />
            </>
          }
          content={
            <LayoutContent padding={0} isScrollable={false} className="workbench-layout-content">
              <Layout
                height="fill"
                className="workbench-layout"
                start={
                  <>
                    {!topicsPanel.isCollapsed ? (
                      <LayoutPanel
                        width={topicsPanel.size}
                        hasDivider={false}
                        padding={0}
                        isScrollable={false}
                        className="workbench-panel-topics"
                      >
                        <SubscriptionSidebar
                          connection={selectedConnection}
                          catalog={topicCatalog}
                          status={topicStatus}
                          selection={topicSelection}
                          search={activeViewState.topicSearch}
                          onSearchChange={(topicSearch) => updateActiveViewState({ topicSearch })}
                          displayMode={activeSubscriptionDisplayMode}
                          onDisplayModeChange={(subscriptionDisplayMode) =>
                            updateActiveViewState({ subscriptionDisplayMode })
                          }
                          collapsedFolderIds={activeViewState.collapsedTopicFolderIds}
                          onToggleFolderExpanded={handleToggleTopicFolderExpanded}
                          onReorder={(plan) => void handleReorderSubscriptions(plan)}
                          messages={activeMessages}
                          onSelectScope={handleSelectTopicScope}
                          onCreateFolder={createTopicFolder}
                          onCreateSubscription={createSubscription}
                          onToggleEnabled={(sub, enabled) => void handleToggleSubscriptionEnabled(sub, enabled)}
                          onSetAllEnabled={(enabled) => void handleSetAllSubscriptionsEnabled(enabled)}
                          onChangeColor={(sub, color) => void handleChangeSubscriptionColor(sub, color)}
                          onEdit={(node) => setSubDialog({ mode: "edit", node })}
                          onDelete={(node) => setSubDialog({ mode: "delete", node })}
                          onFillPublishTopic={handleFillPublishTopic}
                          onCopyTopic={(filter) => handleCopyText(filter, t("topics.topicLabel"))}
                          onRetry={refreshSubscriptions}
                          onCollapse={() => topicsPanel.collapse()}
                        />
                      </LayoutPanel>
                    ) : (
                      <div className="collapsed-sidebar-rail collapsed-rail-topics">
                        <Tooltip content={t("topics.expand")} placement="end">
                          <Button
                            label={t("topics.expand")}
                            icon={<PanelLeftOpen size={14} strokeWidth={1.7} aria-hidden="true" />}
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            onClick={() => topicsPanel.expand()}
                          />
                        </Tooltip>
                        <span className="collapsed-rail-title">{t("topics.title")}</span>
                      </div>
                    )}
                    <ResizeHandle
                      direction="horizontal"
                      hasDivider
                      isAlwaysVisible={false}
                      resizable={topicsPanel.props}
                      label={t("topics.resizeHandle")}
                    />
                  </>
                }
                content={
                  <LayoutContent padding={0} isScrollable={false} className="workbench-panel-messages">
                    <MessagePane
                      connection={selectedConnection}
                      connectionStatus={
                        selectedConnection ? (connectionStates[selectedConnection.id] ?? "disconnected") : "disconnected"
                      }
                      onToggleConnect={() => {
                        if (selectedConnection) void handleToggleConnect(selectedConnection);
                      }}
                      onCreateConnection={() => createConnection(0)}
                      topicCatalog={topicCatalog}
                      topicSelection={topicSelection}
                      onClearTopicSelection={() => updateActiveViewState({ topicSelection: null })}
                      viewState={activeViewState}
                      onViewStateChange={updateActiveViewState}
                      messages={activeMessages}
                      onClearMessages={() => void handleClearMessages()}
                      isReceivePaused={isReceivePaused}
                      onToggleReceivePaused={handleToggleReceivePaused}
                      onFilterByTopic={handleFilterByTopic}
                      sysEntries={activeSysEntries}
                      isSysMonitoring={isSysMonitoring}
                      isSysMonitorBusy={isSysMonitorBusy}
                      sysMonitorError={activeSysError}
                      onToggleSysMonitor={(enabled) => {
                        if (selectedConnectionId !== undefined) {
                          void handleToggleSysMonitor(selectedConnectionId, enabled);
                        }
                      }}
                      onClearSysEntries={() => {
                        if (selectedConnectionId !== undefined) {
                          handleClearSysEntries(selectedConnectionId);
                        }
                      }}
                      onDismissSysError={() => {
                        if (selectedConnectionId !== undefined) {
                          handleDismissSysError(selectedConnectionId);
                        }
                      }}
                      defaultMessageDisplay={settings.defaultMessageDisplay}
                      publishOpen={!publishPanel.isCollapsed}
                      onTogglePublish={(open) => (open ? publishPanel.expand() : publishPanel.collapse())}
                      publishPanel={publishPanel}
                      publishDraft={publishDraft}
                      onPublishDraftChange={(patch) => {
                        if (selectedConnectionId !== undefined) {
                          updatePublishDraftForConn(selectedConnectionId, patch);
                        }
                      }}
                      onClearPublish={handleClearPublish}
                      onPublish={() => void handlePublish()}
                      onFillPublish={handleFillPublish}
                      publishTemplates={activeTemplates}
                      onSavePublishTemplate={handleSavePublishTemplate}
                      onDeletePublishTemplate={(tpl) => void handleDeletePublishTemplate(tpl)}
                      scheduleConfig={activeScheduleConfig}
                      onScheduleConfigChange={(patch) => {
                        if (selectedConnectionId === undefined) return;
                        setScheduleConfigByConn((prev) => ({
                          ...prev,
                          [selectedConnectionId]: {
                            ...(prev[selectedConnectionId] ?? DEFAULT_SCHEDULE_CONFIG),
                            ...patch,
                          },
                        }));
                      }}
                      scheduleStatus={activeScheduleStatus}
                      onStartSchedule={() => {
                        if (selectedConnectionId !== undefined) {
                          startScheduledPublishForConn(selectedConnectionId);
                        }
                      }}
                      onStopSchedule={() => {
                        if (selectedConnectionId !== undefined) {
                          stopScheduledPublishForConn(selectedConnectionId, t("app.scheduleStoppedManual"));
                        }
                      }}
                    />
                  </LayoutContent>
                }
              />
            </LayoutContent>
          }
        />
      </div>

      {connDialog ? (
        <Suspense fallback={null}>
          <ConnectionDialog
            request={connDialog}
            folders={catalog.folders}
            onSubmit={commitConnection}
            onClose={() => setConnDialog(null)}
          />
        </Suspense>
      ) : null}

      {subDialog ? (
        <Suspense fallback={null}>
          <SubscriptionDialog
            request={subDialog}
            folders={topicCatalog.folders}
            onSubmit={commitSubscription}
            onClose={() => setSubDialog(null)}
          />
        </Suspense>
      ) : null}

      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsDialog
            settings={settings}
            onSettingsChange={onSettingsChange}
            onExportPreview={handlePreviewExport}
            onImportPreview={handlePreviewImport}
            onWorkspaceImported={() => {
              refreshConnections();
              refreshSubscriptions();
              setTemplateRevision((v) => v + 1);
            }}
            onClose={() => setSettingsOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
