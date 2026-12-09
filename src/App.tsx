import { Button } from "@astryxdesign/core/Button";
import { Layout, LayoutContent, LayoutPanel } from "@astryxdesign/core/Layout";
import { ResizeHandle, useResizable } from "@astryxdesign/core/Resizable";
import { Selector } from "@astryxdesign/core/Selector";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { ArrowUpCircle, Keyboard, PanelLeftOpen, Search, Settings, X } from "lucide-react";
import { isMyGo, runtime } from "mygo-runtime";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./components/AppIcon";
import type { CodecDialogTab } from "./components/CodecManagerDialog";
import type { ConnectionDialogRequest } from "./components/ConnectionDialog";
import { ConnectionSidebar, type CatalogNode } from "./components/ConnectionSidebar";
import type { ExplorerSelection } from "./components/ExplorerTree";
import { MessagePane } from "./components/MessagePane";
import { SessionTabBar } from "./components/SessionTabBar";
import type { SubscriptionDialogRequest } from "./components/SubscriptionDialog";
import { SubscriptionSidebar } from "./components/SubscriptionSidebar";
import { WindowControls } from "./components/WindowControls";
import {
  DEFAULT_SIMULATOR_DRAFT_CONFIG,
  evaluateAutomationRule,
  loadAutomationRules,
  mergeRestoredAutomationRules,
  renderAutomationTemplate,
  resolveAutoReplyPlan,
  sanitizeAutomationRules,
  saveAutomationRules,
  type AutomationLogEntry,
  type AutomationRule,
  type SimulatorDraftConfig,
} from "./lib/automationRules";
import {
  applySysMessages,
  createPreviewSysMessages,
  isSysTopic,
  type BrokerSysEntry,
} from "./lib/brokerSys";
import {
  formatShortcutTokens,
  isEditableEventTarget,
  isMacPlatform,
  loadRecentCommandIds,
  matchesShortcut,
  recordRecentCommandId,
  SHORTCUT_BY_ID,
  type CommandPaletteItem,
} from "./lib/commandPalette";
import {
  encodePublishPayload,
  findMatchingCodecBinding,
  loadPayloadCodecConfig,
  sanitizePayloadCodecConfig,
  savePayloadCodecConfig,
  type PayloadCodecConfig,
} from "./lib/codecs/codecRegistry";
import {
  DEFAULT_CONNECTION_VIEW_STATE,
  loadAllConnectionViewStates,
  loadCollapsedConnectionFolders,
  saveAllConnectionViewStates,
  saveCollapsedConnectionFolders,
  type ConnectionViewState,
} from "./lib/connectionViewState";
import { useI18n } from "./lib/i18n";
import { saveTextFileWithPicker } from "./lib/messageExport";
import { normalizeMqtt5Properties, renderMqtt5PropertiesVariables } from "./lib/mqtt5Props";
import {
  collectFolderSubscriptions,
  formatJsonPayload,
  generateDefaultClientId,
  isConcretePublishTopic,
  matchesTopicFilter,
} from "./lib/mqttTopic";
import { PREVIEW_CONNECTIONS, PREVIEW_MESSAGES, PREVIEW_SUBSCRIPTIONS, PREVIEW_TEMPLATE_CATALOG } from "./lib/previewData";
import { renderPublishTemplateText } from "./lib/publishVariables";
import {
  DEFAULT_SETTINGS,
  sanitizeWorkspaceJsonForExport,
  type AppSettings,
} from "./lib/settings";
import {
  EMPTY_TEMPLATE_CATALOG,
  exportTemplateBundlePreview,
  importTemplateBundlePreview,
} from "./lib/templateCatalog";
import { useAppToast } from "./lib/toast";
import { normalizeTopicColor, type TopicColor } from "./lib/topicColors";
import { applyLocalTreeReorder, type TreeReorderPlan } from "./lib/treeOrder";
import {
  closeAllTabs,
  closeConnectionTab,
  closeOtherTabs,
  closeSplitView,
  getFocusedConnectionId,
  loadWorkspaceTabsState,
  openConnectionTab,
  openSplitView,
  pruneDeletedConnections,
  saveWorkspaceTabsState,
  selectTabFromBar,
  swapSplitPanes,
  toggleSplitOrientation,
  type PaneSlot,
  type WorkspaceTabsState,
} from "./lib/workspaceTabs";
import type {
  ConnectionDiagnosticEvent,
  ConnectionStatus,
  MqttMessage,
  MqttMessageProperties,
  PublishDraft,
  PublishTemplateSaveInput,
  ScheduledPublishConfig,
  ScheduledPublishStatus,
} from "./lib/types";
import {
  Backup,
  Connections,
  events,
  MQTT,
  Simulator,
  Subscriptions,
  Templates,
  Updater,
  type Connection,
  type ConnectionCatalog,
  type Message as GoMessage,
  type MessageProperties as GoMessageProperties,
  type PublishTemplate,
  type SimulatorStatus,
  type Subscription,
  type SubscriptionCatalog,
  type TemplateCatalog,
  type TemplateFolder,
  type TopicFolder,
  type UpdateInfo,
  type UpdateProgressEvent,
} from "./mygo";

const emptyCatalog: ConnectionCatalog = { folders: [], connections: [] };
const emptySubscriptionCatalog: SubscriptionCatalog = { folders: [], subscriptions: [] };
const emptySysEntries: ReadonlyMap<string, BrokerSysEntry> = new Map();

const ConnectionDialog = lazy(() => import("./components/ConnectionDialog"));
const SubscriptionDialog = lazy(() => import("./components/SubscriptionDialog"));
const SettingsDialog = lazy(() => import("./components/SettingsDialog"));
const UpdateDialog = lazy(() => import("./components/UpdateDialog"));
const CodecManagerDialog = lazy(() => import("./components/CodecManagerDialog"));
const CommandPaletteDialog = lazy(() => import("./components/CommandPaletteDialog"));
const ShortcutsDialog = lazy(() => import("./components/ShortcutsDialog"));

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

function toFrontendProperties(props?: GoMessageProperties): MqttMessageProperties | undefined {
  if (!props) return undefined;
  return normalizeMqtt5Properties({
    payloadFormatIndicator: props.payloadFormatIndicator,
    contentType: props.contentType,
    messageExpiryInterval: props.messageExpiryInterval,
    responseTopic: props.responseTopic,
    correlationData: props.correlationData,
    topicAlias: props.topicAlias,
    userProperties: props.userProperties,
  });
}

function toFrontendMessage(msg: GoMessage): MqttMessage {
  return {
    id: String(msg.id),
    connectionId: msg.connectionId,
    topic: msg.topic,
    payload: msg.payload,
    payloadBase64: msg.payloadBase64,
    direction: msg.direction === "published" ? "published" : "received",
    qos: msg.qos === 1 || msg.qos === 2 ? msg.qos : 0,
    retained: msg.retained,
    timestampMs: msg.timestampMs,
    properties: toFrontendProperties(msg.properties),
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
  const { t, locale } = useI18n();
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

  const secondaryPublishPanel = useResizable({
    autoSaveId: "mqtt-pilot.panel.publish.secondary",
    defaultSize: 288,
    minSize: 224,
    maxSize: 520,
    direction: "vertical",
    collapsible: true,
    collapsedSize: 40,
    defaultIsCollapsed: true,
  });

  // Workspace parallel session tabs & split view state
  const [tabsState, setTabsState] = useState<WorkspaceTabsState>(() => {
    if (hasRuntime && !settings.restoreTabsOnStartup) {
      return {
        openTabIds: [],
        primaryTabId: null,
        secondaryTabId: null,
        splitOpen: false,
        splitOrientation: "horizontal",
        focusedPane: "primary",
      };
    }
    return loadWorkspaceTabsState(hasRuntime ? null : 101);
  });
  const [splitRatio, setSplitRatio] = useState(0.5);
  const panesContainerRef = useRef<HTMLDivElement>(null);

  const [messageRefreshSeq, setMessageRefreshSeq] = useState(0);
  const basePublishDraft = useMemo<PublishDraft>(
    () => ({
      ...defaultPublishDraft,
      qos: settings.defaultPublishQos,
    }),
    [settings.defaultPublishQos],
  );

  // Binary payload codec schemas & topic bindings
  const [codecConfig, setCodecConfig] = useState<PayloadCodecConfig>(() => loadPayloadCodecConfig());
  const codecConfigRef = useRef(codecConfig);
  codecConfigRef.current = codecConfig;
  const [codecVersion, setCodecVersion] = useState(0);
  const [codecDialogOpen, setCodecDialogOpen] = useState(false);
  const [codecDialogTab, setCodecDialogTab] = useState<CodecDialogTab>("bindings");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [recentCommandIds, setRecentCommandIds] = useState<string[]>(() => loadRecentCommandIds());
  const [focusSearchSignal, setFocusSearchSignal] = useState(0);
  const isMac = useMemo(() => isMacPlatform(), []);

  const handleCodecConfigChange = useCallback((nextRaw: PayloadCodecConfig) => {
    const next = sanitizePayloadCodecConfig(nextRaw);
    codecConfigRef.current = next;
    setCodecConfig(next);
    savePayloadCodecConfig(next);
    setCodecVersion((v) => v + 1);
  }, []);

  const handleOpenCodecManager = useCallback((tab: CodecDialogTab = "bindings") => {
    setCodecDialogTab(tab);
    setCodecDialogOpen(true);
  }, []);

  useEffect(() => {
    saveWorkspaceTabsState(tabsState);
  }, [tabsState]);

  // Connection catalog state
  const [catalog, setCatalog] = useState<ConnectionCatalog>(() =>
    hasRuntime ? emptyCatalog : PREVIEW_CONNECTIONS,
  );
  const [connStatus, setConnStatus] = useState<"loading" | "ready" | "error">(() =>
    hasRuntime ? "loading" : "ready",
  );
  const [connRevision, setConnRevision] = useState(0);
  const [selection, setSelection] = useState<ExplorerSelection | null>(() => {
    if (hasRuntime && !settings.restoreTabsOnStartup) {
      return null;
    }
    const initialId = getFocusedConnectionId(loadWorkspaceTabsState(hasRuntime ? null : 101));
    return initialId !== null ? { kind: "entry", id: initialId } : null;
  });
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

  // Per-connection subscription catalog cache
  const [previewSubsByConn, setPreviewSubsByConn] = useState<Record<number, SubscriptionCatalog>>(
    () => (hasRuntime ? {} : PREVIEW_SUBSCRIPTIONS),
  );
  const [subsByConn, setSubsByConn] = useState<Record<number, SubscriptionCatalog>>({});
  const [topicStatusByConn, setTopicStatusByConn] = useState<
    Record<number, "idle" | "loading" | "ready" | "error">
  >({});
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

  // Publish drafts, global templates, background schedulers & Settings state
  const [publishDraftsByConn, setPublishDraftsByConn] = useState<Record<number, PublishDraft>>({});
  const [templateCatalog, setTemplateCatalog] = useState<TemplateCatalog>(() =>
    hasRuntime ? EMPTY_TEMPLATE_CATALOG : PREVIEW_TEMPLATE_CATALOG,
  );
  const [collapsedTemplateFolderIds, setCollapsedTemplateFolderIds] = useState<number[]>(() => {
    try {
      const raw = localStorage.getItem("mqtt-pilot.templateCollapsedFolders.v1");
      if (!raw) return [];
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? parsed.filter((id): id is number => typeof id === "number" && Number.isFinite(id) && id > 0)
        : [];
    } catch {
      return [];
    }
  });
  const [templateRevision, setTemplateRevision] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem(
        "mqtt-pilot.templateCollapsedFolders.v1",
        JSON.stringify(collapsedTemplateFolderIds),
      );
    } catch {
      // Ignore storage write errors
    }
  }, [collapsedTemplateFolderIds]);
  const [scheduleConfigByConn, setScheduleConfigByConn] = useState<
    Record<number, ScheduledPublishConfig>
  >({});
  const [scheduledStatusByConn, setScheduledStatusByConn] = useState<
    Record<number, ScheduledPublishStatus>
  >({});
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [automationRules, setAutomationRules] = useState<AutomationRule[]>(() => loadAutomationRules());
  const [automationLogsByConn, setAutomationLogsByConn] = useState<
    Record<number, AutomationLogEntry[]>
  >({});
  const [diagnosticsByConn, setDiagnosticsByConn] = useState<
    Record<number, ConnectionDiagnosticEvent[]>
  >({});
  const [ruleHitCountById, setRuleHitCountById] = useState<Record<string, number>>({});
  const [simConfigByConn, setSimConfigByConn] = useState<Record<number, SimulatorDraftConfig>>({});
  const [simStatusByConn, setSimStatusByConn] = useState<Record<number, SimulatorStatus>>({});

  useEffect(() => {
    saveAutomationRules(automationRules);
  }, [automationRules]);

  const fallbackAppVersion =
    typeof __APP_VERSION__ === "string" && __APP_VERSION__.trim() ? __APP_VERSION__.trim() : "0.1.0";
  const [appVersion, setAppVersion] = useState(fallbackAppVersion);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgressEvent | null>(null);
  const checkingUpdateRef = useRef(false);
  const autoCheckedOnLaunchRef = useRef(false);

  const connectionStatesRef = useRef(connectionStates);
  connectionStatesRef.current = connectionStates;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const manualSeqByConnRef = useRef<Map<number, number>>(new Map());
  const automationRulesRef = useRef(automationRules);
  automationRulesRef.current = automationRules;
  const automationSeqByRuleRef = useRef<Map<string, number>>(new Map());
  const lastRuleTriggerMsRef = useRef<Map<string, number>>(new Map());
  const pendingReplyTimersRef = useRef<Set<number>>(new Set());
  const previewSimTimersRef = useRef<Map<number, number>>(new Map());
  const localeRef = useRef(locale);
  localeRef.current = locale;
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

  // Load application version and subscribe to update download/install progress events
  useEffect(() => {
    if (!hasRuntime) return;
    void Updater.currentVersion().then(
      (ver) => {
        const clean = ver.trim();
        if (clean) setAppVersion(clean);
      },
      () => {},
    );
    return events.updateProgress.on((ev) => {
      setUpdateProgress(ev);
    });
  }, [hasRuntime]);

  const handleCheckForUpdates = useCallback(
    async (silent = false) => {
      if (!hasRuntime) {
        if (!silent) {
          showToast({
            body: tRef.current("update.previewCheckHint", { version: appVersion }),
            type: "info",
            uniqueID: "update-preview-hint",
          });
        }
        return;
      }
      if (checkingUpdateRef.current) return;
      checkingUpdateRef.current = true;
      setCheckingUpdate(true);
      try {
        const info = await Updater.check();
        setUpdateInfo(info);
        if (info.currentVersion?.trim()) {
          setAppVersion(info.currentVersion.trim());
        }
        if (info.available) {
          if (!silent) {
            setUpdateDialogOpen(true);
          } else {
            showToast({
              body: tRef.current("update.availableBannerToast", { version: info.latestVersion }),
              type: "info",
              uniqueID: "update-available",
            });
          }
        } else if (!silent) {
          showToast({
            body: tRef.current("update.upToDateToast", {
              version: info.currentVersion?.trim() || appVersion,
            }),
            type: "info",
            uniqueID: "update-up-to-date",
          });
        }
      } catch (err) {
        if (!silent) {
          showToast({
            body: tRef.current("update.checkFailedToast", {
              error: err instanceof Error ? err.message : String(err),
            }),
            type: "error",
            uniqueID: "update-check-error",
          });
        }
      } finally {
        checkingUpdateRef.current = false;
        setCheckingUpdate(false);
      }
    },
    [appVersion, hasRuntime, showToast],
  );

  // Auto-check for updates shortly after startup when enabled in Settings
  useEffect(() => {
    if (!hasRuntime || !settings.autoCheckUpdates || autoCheckedOnLaunchRef.current) return;
    autoCheckedOnLaunchRef.current = true;
    const timer = window.setTimeout(() => {
      void handleCheckForUpdates(true);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [hasRuntime, settings.autoCheckUpdates, handleCheckForUpdates]);

  const handleOpenUpdateURL = useCallback(
    async (rawURL: string) => {
      const target = rawURL.trim();
      if (!target) return;
      if (hasRuntime) {
        await Updater.openURL(target);
      } else {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    },
    [hasRuntime],
  );

  const handleInstallUpdate = useCallback(async () => {
    if (!updateInfo || updateInstalling) return;
    if (!hasRuntime || !updateInfo.canSelfUpdate) {
      await handleOpenUpdateURL(updateInfo.downloadUrl || updateInfo.releaseUrl);
      return;
    }
    setUpdateInstalling(true);
    setUpdateProgress({ stage: "downloading", downloaded: 0, total: 0, percent: 0 });
    try {
      await Updater.install();
    } catch (err) {
      showToast({
        body: tRef.current("update.installFailedToast", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "update-install-error",
      });
      setUpdateInstalling(false);
    }
  }, [hasRuntime, handleOpenUpdateURL, showToast, updateInfo, updateInstalling]);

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
      processIncomingAutomationRef.current(converted);
    });

    const offSimulator = events.simulatorStatus.on((st) => {
      setSimStatusByConn((prev) => ({ ...prev, [st.connectionId]: st }));
    });

    void Simulator.listStatuses().then(
      (list) => {
        if (!Array.isArray(list) || list.length === 0) return;
        setSimStatusByConn((prev) => {
          const next = { ...prev };
          for (const st of list) {
            next[st.connectionId] = st;
          }
          return next;
        });
      },
      () => {},
    );

    const offSysMessage = events.mqttSysMessage.on((msg) => {
      pendingSysQueue.push(toFrontendMessage(msg));
      scheduleFlush();
    });

    const offDiag = events.mqttDiagnostic.on((ev) => {
      setDiagnosticsByConn((prev) => {
        const current = prev[ev.connectionId] ?? [];
        if (current.some((item) => item.id === ev.id)) {
          return prev;
        }
        const merged = [...current, ev];
        return {
          ...prev,
          [ev.connectionId]: merged.length > 300 ? merged.slice(merged.length - 300) : merged,
        };
      });
    });

    return () => {
      offState();
      offMessage();
      offSimulator();
      offSysMessage();
      offDiag();
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
      }
    };
  }, [hasRuntime, showToast]);

  const focusedTabConnId = getFocusedConnectionId(tabsState);

  useEffect(() => {
    if (focusedTabConnId === null) {
      setSelection((cur) => (cur === null ? cur : null));
    } else {
      setSelection((cur) =>
        cur?.kind === "entry" && cur.id === focusedTabConnId
          ? cur
          : { kind: "entry", id: focusedTabConnId },
      );
    }
  }, [focusedTabConnId]);

  const selectedConnection = useMemo(() => {
    if (selection?.kind !== "entry") return undefined;
    return catalog.connections.find((c) => c.id === selection.id);
  }, [catalog.connections, selection]);

  const selectedConnectionId = selectedConnection?.id;

  const visibleConnIds = useMemo(() => {
    const ids = new Set<number>();
    if (tabsState.primaryTabId !== null) ids.add(tabsState.primaryTabId);
    if (tabsState.splitOpen && tabsState.secondaryTabId !== null) ids.add(tabsState.secondaryTabId);
    if (selectedConnectionId !== undefined) ids.add(selectedConnectionId);
    return Array.from(ids);
  }, [
    selectedConnectionId,
    tabsState.primaryTabId,
    tabsState.secondaryTabId,
    tabsState.splitOpen,
  ]);

  const topicCatalog = useMemo(
    () =>
      selectedConnectionId !== undefined
        ? (subsByConn[selectedConnectionId] ?? emptySubscriptionCatalog)
        : emptySubscriptionCatalog,
    [selectedConnectionId, subsByConn],
  );

  const topicStatus =
    selectedConnectionId !== undefined ? (topicStatusByConn[selectedConnectionId] ?? "idle") : "idle";

  const activeViewState = useMemo(
    () =>
      selectedConnectionId !== undefined
        ? (viewStatesByConn[selectedConnectionId] ?? DEFAULT_CONNECTION_VIEW_STATE)
        : DEFAULT_CONNECTION_VIEW_STATE,
    [selectedConnectionId, viewStatesByConn],
  );

  const topicSelection = activeViewState.topicSelection;

  const updateViewStateForConn = useCallback(
    (
      connId: number,
      updater:
        | Partial<ConnectionViewState>
        | ((prev: ConnectionViewState) => ConnectionViewState),
    ) => {
      setViewStatesByConn((prev) => {
        const current = prev[connId] ?? DEFAULT_CONNECTION_VIEW_STATE;
        const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
        if (next === current) return prev;
        return { ...prev, [connId]: next };
      });
    },
    [],
  );

  const updateActiveViewState = useCallback(
    (
      updater:
        | Partial<ConnectionViewState>
        | ((prev: ConnectionViewState) => ConnectionViewState),
    ) => {
      if (selectedConnectionId === undefined) return;
      updateViewStateForConn(selectedConnectionId, updater);
    },
    [selectedConnectionId, updateViewStateForConn],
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

  // Load persisted global publish templates & folders in desktop runtime
  useEffect(() => {
    if (!hasRuntime) return;
    const request = new AbortController();
    void Templates.catalog.with({ signal: request.signal })().then(
      (cat) => {
        if (request.signal.aborted) return;
        setTemplateCatalog(cat);
      },
      () => {},
    );
    return () => request.abort();
  }, [hasRuntime, templateRevision]);

  const publishDraft =
    selectedConnectionId !== undefined
      ? (publishDraftsByConn[selectedConnectionId] ?? basePublishDraft)
      : basePublishDraft;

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
        const current = prev[connId] ?? basePublishDraft;
        const next = typeof updater === "function" ? updater(current) : { ...current, ...updater };
        return { ...prev, [connId]: next };
      });
    },
    [basePublishDraft],
  );

  // Prune stale collapsed connection folder IDs and deleted open tabs once the connection catalog is ready.
  useEffect(() => {
    if (connStatus !== "ready") return;
    const validFolderIds = new Set(catalog.folders.map((folder) => folder.id));
    setCollapsedConnFolderIds((prev) => {
      const next = prev.filter((id) => validFolderIds.has(id));
      return next.length === prev.length ? prev : next;
    });
    const validConnIds = new Set(catalog.connections.map((conn) => conn.id));
    setTabsState((prev) => pruneDeletedConnections(prev, validConnIds));
  }, [connStatus, catalog.folders, catalog.connections]);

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

  // Load persisted messages for all visible connection panes in desktop runtime
  useEffect(() => {
    if (!hasRuntime || visibleConnIds.length === 0) return;
    const request = new AbortController();
    const fetchLimit = Number.isFinite(messageRetentionLimit)
      ? Math.min(2000, Math.max(50, messageRetentionLimit))
      : 2000;
    for (const connId of visibleConnIds) {
      void MQTT.listMessages.with({ signal: request.signal })(connId, fetchLimit).then(
        (items) => {
          if (request.signal.aborted) return;
          const converted = items.map(toFrontendMessage);
          const limit = messageLimitRef.current;
          setMessagesByConn((prev) => {
            const existing = prev[connId] ?? [];
            if (existing.length === 0) {
              return { ...prev, [connId]: capMessageList(converted, limit) };
            }
            const seen = new Set(converted.map((item) => item.id));
            const merged = [...converted];
            for (const item of existing) {
              if (!seen.has(item.id)) {
                merged.push(item);
              }
            }
            merged.sort((a, b) => b.timestampMs - a.timestampMs);
            return { ...prev, [connId]: capMessageList(merged, limit) };
          });

          const persistedSys = converted.filter((item) => isSysTopic(item.topic));
          if (persistedSys.length > 0) {
            setSysEntriesByConn((prev) => ({
              ...prev,
              [connId]: applySysMessages(prev[connId] ?? new Map(), persistedSys),
            }));
          }
        },
        () => {},
      );

      void MQTT.listDiagnostics.with({ signal: request.signal })(connId).then(
        (diagItems) => {
          if (request.signal.aborted || !Array.isArray(diagItems)) return;
          setDiagnosticsByConn((prev) => {
            const existing = prev[connId] ?? [];
            if (existing.length === 0) {
              return diagItems.length > 0 ? { ...prev, [connId]: diagItems } : prev;
            }
            const seen = new Set(diagItems.map((item) => item.id));
            const merged = [...diagItems];
            for (const item of existing) {
              if (!seen.has(item.id)) {
                merged.push(item);
              }
            }
            merged.sort((a, b) => a.id - b.id);
            return {
              ...prev,
              [connId]: merged.length > 300 ? merged.slice(merged.length - 300) : merged,
            };
          });
        },
        () => {},
      );
    }
    return () => request.abort();
  }, [hasRuntime, visibleConnIds, messageRetentionLimit, messageRefreshSeq]);

  // Load subscription catalogs for all visible connection panes
  useEffect(() => {
    if (visibleConnIds.length === 0) return;

    if (!hasRuntime) {
      setSubsByConn((prev) => {
        const next = { ...prev };
        for (const connId of visibleConnIds) {
          next[connId] = previewSubsByConn[connId] ?? emptySubscriptionCatalog;
        }
        return next;
      });
      setTopicStatusByConn((prev) => {
        const next = { ...prev };
        for (const connId of visibleConnIds) {
          next[connId] = "ready";
        }
        return next;
      });
      return;
    }

    setTopicStatusByConn((prev) => {
      const next = { ...prev };
      for (const connId of visibleConnIds) {
        if (!subsByConn[connId]) {
          next[connId] = "loading";
        }
      }
      return next;
    });

    const request = new AbortController();
    for (const connId of visibleConnIds) {
      void Subscriptions.list.with({ signal: request.signal })(connId).then(
        (value) => {
          if (request.signal.aborted) return;
          setSubsByConn((prev) => ({ ...prev, [connId]: value }));
          setTopicStatusByConn((prev) => ({ ...prev, [connId]: "ready" }));
        },
        () => {
          if (!request.signal.aborted) {
            setTopicStatusByConn((prev) => ({ ...prev, [connId]: "error" }));
          }
        },
      );
    }
    return () => request.abort();
  }, [hasRuntime, visibleConnIds, topicRevision, previewSubsByConn]);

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

  // Sync persisted $SYS monitor status across all visible panes in desktop runtime.
  useEffect(() => {
    if (!hasRuntime || visibleConnIds.length === 0) return;
    const request = new AbortController();
    for (const connId of visibleConnIds) {
      void MQTT.sysMonitorStatus.with({ signal: request.signal })(connId).then(
        (enabled) => {
          if (request.signal.aborted) return;
          setSysMonitorByConn((prev) =>
            prev[connId] === enabled ? prev : { ...prev, [connId]: enabled },
          );
        },
        () => {},
      );
    }
    return () => request.abort();
  }, [hasRuntime, visibleConnIds]);

  const refreshConnections = useCallback(() => {
    if (!hasRuntime) return;
    setConnStatus("loading");
    setConnRevision((v) => v + 1);
  }, [hasRuntime]);

  const refreshSubscriptions = useCallback(() => {
    if (!hasRuntime) return;
    if (selectedConnectionId !== undefined) {
      setTopicStatusByConn((prev) => ({ ...prev, [selectedConnectionId]: "loading" }));
    }
    setTopicRevision((v) => v + 1);
  }, [hasRuntime, selectedConnectionId]);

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
          clientId: generateDefaultClientId(settings.defaultClientIdPrefix),
          protocolVersion: settings.defaultProtocolVersion,
          authType: "none",
          username: "",
          password: "",
          caCertPath: "",
          clientCertPath: "",
          clientKeyPath: "",
          tlsEnabled: false,
          tlsInsecureSkipVerify: false,
          keepAlive: settings.defaultKeepAlive,
          connectTimeout: settings.defaultConnectTimeout,
          autoReconnect: true,
          reconnectPeriod: 4,
          cleanStart: true,
          sessionExpiryInterval: 0,
          receiveMaximum: 0,
          connectUserProperties: [],
          wsHeaders: [],
          willEnabled: false,
          willTopic: "",
          willPayload: "",
          willQos: 0,
          willRetained: false,
          willDelayInterval: 0,
          notes: "",
          position: 0,
        },
      });
    },
    [
      currentConnFolder,
      openConnEdit,
      settings.defaultClientIdPrefix,
      settings.defaultProtocolVersion,
      settings.defaultKeepAlive,
      settings.defaultConnectTimeout,
    ],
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
            noLocal: false,
            retainAsPublished: false,
            retainHandling: 0,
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
          if (node.item.willEnabled && !node.item.willTopic.trim()) {
            throw new Error(t("connDialog.lwtTopicPlaceholder"));
          }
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
            cleanStart: node.item.cleanStart ?? true,
            sessionExpiryInterval: Math.max(0, node.item.sessionExpiryInterval ?? 0),
            tlsInsecureSkipVerify: Boolean(node.item.tlsInsecureSkipVerify),
            receiveMaximum: Math.max(0, Math.min(65535, node.item.receiveMaximum ?? 0)),
            connectUserProperties: node.item.connectUserProperties ?? [],
            wsHeaders: node.item.wsHeaders ?? [],
            willEnabled: Boolean(node.item.willEnabled),
            willTopic: node.item.willTopic.trim(),
            willPayload: node.item.willPayload ?? "",
            willQos: node.item.willQos === 1 || node.item.willQos === 2 ? node.item.willQos : 0,
            willRetained: Boolean(node.item.willRetained),
            willDelayInterval: Math.max(0, node.item.willDelayInterval ?? 0),
            id: node.item.id || nextId(),
          };
          setCatalog((prev) => ({
            ...prev,
            connections:
              node.item.id === 0
                ? [...prev.connections, saved]
                : prev.connections.map((c) => (c.id === saved.id ? saved : c)),
          }));
          setTabsState((prev) => openConnectionTab(prev, saved.id));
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
          setTabsState((prev) => closeConnectionTab(prev, node.item.id));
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
        setTabsState((prev) => openConnectionTab(prev, saved.id));
        setSelection({ kind: "entry", id: saved.id });
      }
    } else {
      if (node.kind === "folder") await Connections.deleteFolder(node.item.id);
      else {
        await Connections.deleteConnection(node.item.id);
        setTabsState((prev) => closeConnectionTab(prev, node.item.id));
      }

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
      const connId = sub.connectionId;
      const previousSubCatalog = subsByConn[connId] ?? emptySubscriptionCatalog;

      if (!hasRuntime) {
        setPreviewSubsByConn((prev) => {
          const current = prev[connId] ?? emptySubscriptionCatalog;
          return {
            ...prev,
            [connId]: {
              ...current,
              subscriptions: current.subscriptions.map((item) =>
                item.id === sub.id ? { ...item, color: normalized } : item,
              ),
            },
          };
        });
        return;
      }

      setSubsByConn((prev) => {
        const current = prev[connId] ?? emptySubscriptionCatalog;
        return {
          ...prev,
          [connId]: {
            ...current,
            subscriptions: current.subscriptions.map((item) =>
              item.id === sub.id ? { ...item, color: normalized } : item,
            ),
          },
        };
      });

      try {
        await Subscriptions.setSubscriptionColor(connId, sub.id, normalized);
      } catch (err) {
        setSubsByConn((prev) => ({ ...prev, [connId]: previousSubCatalog }));
        showToast({
          body: err instanceof Error ? err.message : t("app.colorUpdateFailed"),
          type: "error",
          uniqueID: `sub-color-err-${sub.id}`,
        });
      }
    },
    [hasRuntime, showToast, subsByConn, t],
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
      const previousSubCatalog = subsByConn[connId] ?? emptySubscriptionCatalog;
      const reordered = applyLocalTreeReorder(
        previousSubCatalog.folders,
        previousSubCatalog.subscriptions,
        plan,
      );
      const nextSubCatalog: SubscriptionCatalog = {
        folders: reordered.folders,
        subscriptions: reordered.entries,
      };

      setSubsByConn((prev) => ({ ...prev, [connId]: nextSubCatalog }));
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
        setSubsByConn((prev) => ({ ...prev, [connId]: previousSubCatalog }));
        showToast({
          body: err instanceof Error ? err.message : t("app.topicReorderFailed"),
          type: "error",
          uniqueID: "sub-reorder-err",
        });
      }
    },
    [hasRuntime, selectedConnectionId, showToast, subsByConn, t],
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

  const startupAutoConnectDoneRef = useRef(false);
  useEffect(() => {
    if (!hasRuntime || connStatus !== "ready" || startupAutoConnectDoneRef.current) {
      return;
    }
    startupAutoConnectDoneRef.current = true;
    if (!settings.autoReconnectLastActive || !settings.restoreTabsOnStartup) {
      return;
    }
    const targetId = getFocusedConnectionId(tabsState);
    if (targetId === null) return;
    const targetConn = catalog.connections.find((c) => c.id === targetId);
    if (targetConn && (connectionStatesRef.current[targetId] ?? "disconnected") === "disconnected") {
      void handleToggleConnect(targetConn);
    }
  }, [
    hasRuntime,
    connStatus,
    catalog.connections,
    settings.autoReconnectLastActive,
    settings.restoreTabsOnStartup,
    tabsState,
    handleToggleConnect,
  ]);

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

  const handleToggleReceivePausedForConn = useCallback(
    (connId: number, paused: boolean) => {
      setPausedByConn((prev) => ({ ...prev, [connId]: paused }));
      if (hasRuntime) {
        void MQTT.setReceivePaused(connId, paused).catch(() => {});
      }
      showToast({
        body: paused ? t("app.receivePaused") : t("app.receiveResumed"),
        uniqueID: `pause-state-${connId}`,
      });
    },
    [hasRuntime, showToast, t],
  );

  const appendAutomationLog = useCallback((entry: AutomationLogEntry) => {
    setAutomationLogsByConn((prev) => ({
      ...prev,
      [entry.connectionId]: [entry, ...(prev[entry.connectionId] ?? [])].slice(0, 150),
    }));
  }, []);

  const processIncomingAutomation = useCallback(
    (msg: MqttMessage) => {
      if (msg.direction !== "received") return;
      const rules = automationRulesRef.current;
      if (rules.length === 0) return;

      const now = Date.now();
      for (const rule of rules) {
        const evaluation = evaluateAutomationRule(rule, msg, localeRef.current);
        if (!evaluation.matched) continue;

        if (rule.cooldownMs > 0) {
          const lastAt = lastRuleTriggerMsRef.current.get(rule.id) ?? 0;
          if (now - lastAt < rule.cooldownMs) continue;
        }
        lastRuleTriggerMsRef.current.set(rule.id, now);

        const nextSeq = (automationSeqByRuleRef.current.get(rule.id) ?? 0) + 1;
        automationSeqByRuleRef.current.set(rule.id, nextSeq);
        setRuleHitCountById((prev) => ({ ...prev, [rule.id]: (prev[rule.id] ?? 0) + 1 }));

        if (rule.kind === "auto-reply") {
          const plan = resolveAutoReplyPlan(rule, msg, nextSeq, now);
          if (!plan) continue;

          const runReply = async () => {
            try {
              if (hasRuntime) {
                const saved = await MQTT.publish({
                  connectionId: msg.connectionId,
                  topic: plan.topic,
                  payload: plan.payload,
                  qos: plan.qos,
                  retained: plan.retained,
                  properties: plan.properties,
                });
                const converted = toFrontendMessage(saved);
                setMessagesByConn((prev) => {
                  const cur = prev[msg.connectionId] ?? [];
                  if (cur.some((item) => item.id === converted.id)) return prev;
                  return {
                    ...prev,
                    [msg.connectionId]: capMessageList([converted, ...cur], messageLimitRef.current),
                  };
                });
              } else {
                const replyMsg: MqttMessage = {
                  id: `auto-reply-${Date.now()}-${nextSeq}-${Math.random().toString(36).slice(2, 6)}`,
                  connectionId: msg.connectionId,
                  topic: plan.topic,
                  payload: plan.payload,
                  direction: "published",
                  qos: plan.qos,
                  retained: plan.retained,
                  timestampMs: Date.now(),
                  properties: plan.properties,
                };
                setMessagesByConn((prev) => ({
                  ...prev,
                  [msg.connectionId]: capMessageList(
                    [replyMsg, ...(prev[msg.connectionId] ?? [])],
                    messageLimitRef.current,
                  ),
                }));
              }
              appendAutomationLog({
                id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                timestampMs: Date.now(),
                connectionId: msg.connectionId,
                ruleId: rule.id,
                ruleName: rule.name,
                kind: "auto-reply",
                severity: "info",
                sourceTopic: msg.topic,
                targetTopic: plan.topic,
                summary: tRef.current("automation.logAutoReplySummary", {
                  topic: plan.topic,
                  qos: `QoS ${plan.qos}`,
                }),
                status: "ok",
              });
              showToast({
                body: tRef.current("automation.toastReplySent", { topic: plan.topic }),
                uniqueID: `auto-reply-ok-${rule.id}`,
              });
            } catch (err) {
              const errorText = err instanceof Error ? err.message : String(err);
              appendAutomationLog({
                id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                timestampMs: Date.now(),
                connectionId: msg.connectionId,
                ruleId: rule.id,
                ruleName: rule.name,
                kind: "auto-reply",
                severity: "error",
                sourceTopic: msg.topic,
                targetTopic: plan.topic,
                summary: tRef.current("automation.logAutoReplyFailed", { error: errorText }),
                status: "error",
              });
              showToast({
                body: tRef.current("automation.toastReplyFailed", { error: errorText }),
                type: "error",
                uniqueID: `auto-reply-err-${rule.id}`,
              });
            }
          };

          if (plan.delayMs > 0) {
            const timerId = window.setTimeout(() => {
              pendingReplyTimersRef.current.delete(timerId);
              void runReply();
            }, plan.delayMs);
            pendingReplyTimersRef.current.add(timerId);
          } else {
            void runReply();
          }
        } else {
          const renderedAlert = rule.alertMessage.trim()
            ? renderAutomationTemplate(rule.alertMessage, msg, nextSeq, now)
            : tRef.current("automation.logDefaultAlert", { name: rule.name, topic: msg.topic });

          appendAutomationLog({
            id: `log-${now}-${Math.random().toString(36).slice(2, 6)}`,
            timestampMs: now,
            connectionId: msg.connectionId,
            ruleId: rule.id,
            ruleName: rule.name,
            kind: "alert",
            severity: rule.alertSeverity,
            sourceTopic: msg.topic,
            summary: renderedAlert,
            status: "ok",
          });

          showToast({
            body: renderedAlert,
            type: rule.alertSeverity === "error" ? "error" : "info",
            uniqueID: `auto-alert-${rule.id}`,
          });

          if (rule.desktopNotify && typeof Notification !== "undefined") {
            if (Notification.permission === "granted") {
              try {
                new Notification(rule.name, { body: renderedAlert });
              } catch {
                // Ignore Notification errors inside embedded webviews
              }
            } else if (Notification.permission === "default") {
              void Notification.requestPermission().catch(() => {});
            }
          }
        }
      }
    },
    [appendAutomationLog, hasRuntime, showToast],
  );

  const processIncomingAutomationRef = useRef(processIncomingAutomation);
  processIncomingAutomationRef.current = processIncomingAutomation;

  useEffect(() => {
    return () => {
      for (const timerId of pendingReplyTimersRef.current) {
        window.clearTimeout(timerId);
      }
      pendingReplyTimersRef.current.clear();
      for (const timerId of previewSimTimersRef.current.values()) {
        window.clearInterval(timerId);
      }
      previewSimTimersRef.current.clear();
    };
  }, []);

  const handleSaveAutomationRule = useCallback(
    (input: Omit<AutomationRule, "id"> & { id?: string }) => {
      setAutomationRules((prev) => {
        if (input.id) {
          return prev.map((item) => (item.id === input.id ? { ...input, id: input.id } : item));
        }
        const id =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `rule-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        return [{ ...input, id }, ...prev];
      });
    },
    [],
  );

  const handleToggleAutomationRule = useCallback((ruleId: string, enabled: boolean) => {
    setAutomationRules((prev) =>
      prev.map((item) => (item.id === ruleId ? { ...item, enabled } : item)),
    );
  }, []);

  const handleDeleteAutomationRule = useCallback((ruleId: string) => {
    setAutomationRules((prev) => prev.filter((item) => item.id !== ruleId));
  }, []);

  const handleStartSimulatorForConn = useCallback(
    async (connId: number) => {
      const cfg = simConfigByConn[connId] ?? DEFAULT_SIMULATOR_DRAFT_CONFIG;
      if (!cfg.topicTemplate.trim()) return;

      if (hasRuntime) {
        try {
          const st = await Simulator.start({
            connectionId: connId,
            deviceCount: cfg.deviceCount,
            clientIdPrefix: cfg.clientIdPrefix,
            topicTemplate: cfg.topicTemplate,
            payloadTemplate: cfg.payloadTemplate,
            qos: cfg.qos,
            retained: cfg.retained,
            intervalMs: cfg.intervalMs,
            messagesPerDevice: cfg.messagesPerDevice,
            rampUpMs: cfg.rampUpMs,
          });
          setSimStatusByConn((prev) => ({ ...prev, [connId]: st }));
        } catch (err) {
          showToast({
            body: tRef.current("automation.simStartFailed", {
              error: err instanceof Error ? err.message : String(err),
            }),
            type: "error",
            uniqueID: `sim-start-err-${connId}`,
          });
        }
        return;
      }

      // Preview-mode lightweight multi-device simulation
      const oldTimer = previewSimTimersRef.current.get(connId);
      if (oldTimer !== undefined) {
        window.clearInterval(oldTimer);
      }
      const startedAtMs = Date.now();
      const targetDevices = Math.max(1, Math.min(100, cfg.deviceCount));
      let tickSeq = 0;
      let publishedTotal = 0;

      setSimStatusByConn((prev) => ({
        ...prev,
        [connId]: {
          connectionId: connId,
          running: true,
          targetDevices,
          connectedDevices: targetDevices,
          failedDevices: 0,
          publishedCount: 0,
          errorCount: 0,
          startedAtMs,
          elapsedMs: 0,
        },
      }));

      const emitPreviewBatch = () => {
        tickSeq += 1;
        const nowMs = Date.now();
        const batch: MqttMessage[] = [];
        for (let d = 1; d <= targetDevices; d += 1) {
          const devId = `${cfg.clientIdPrefix || "sim-dev-"}${String(d).padStart(3, "0")}`;
          const replaceSimVars = (tmpl: string) =>
            renderPublishTemplateText(
              tmpl
                .replace(/\{\{\s*deviceId\s*\}\}/g, devId)
                .replace(/\{\{\s*deviceIndex\s*\}\}/g, String(d)),
              { seq: tickSeq, nowMs },
            );
          const msg: MqttMessage = {
            id: `sim-${connId}-${nowMs}-${d}-${tickSeq}`,
            connectionId: connId,
            topic: replaceSimVars(cfg.topicTemplate),
            payload: replaceSimVars(cfg.payloadTemplate),
            direction: "received",
            qos: cfg.qos,
            retained: cfg.retained,
            timestampMs: nowMs,
          };
          batch.push(msg);
          processIncomingAutomationRef.current(msg);
        }
        publishedTotal += batch.length;
        setMessagesByConn((prev) => ({
          ...prev,
          [connId]: capMessageList([...batch.reverse(), ...(prev[connId] ?? [])], messageLimitRef.current),
        }));
        const finished = cfg.messagesPerDevice > 0 && tickSeq >= cfg.messagesPerDevice;
        if (finished) {
          const timer = previewSimTimersRef.current.get(connId);
          if (timer !== undefined) {
            window.clearInterval(timer);
            previewSimTimersRef.current.delete(connId);
          }
        }
        setSimStatusByConn((prev) => ({
          ...prev,
          [connId]: {
            connectionId: connId,
            running: !finished,
            targetDevices,
            connectedDevices: finished ? 0 : targetDevices,
            failedDevices: 0,
            publishedCount: publishedTotal,
            errorCount: 0,
            startedAtMs,
            elapsedMs: Date.now() - startedAtMs,
          },
        }));
      };

      emitPreviewBatch();
      if (cfg.messagesPerDevice === 0 || cfg.messagesPerDevice > 1) {
        const timer = window.setInterval(emitPreviewBatch, Math.max(150, cfg.intervalMs));
        previewSimTimersRef.current.set(connId, timer);
      }
    },
    [hasRuntime, showToast, simConfigByConn],
  );

  const handleStopSimulatorForConn = useCallback(
    async (connId: number) => {
      if (hasRuntime) {
        const st = await Simulator.stop(connId);
        setSimStatusByConn((prev) => ({ ...prev, [connId]: st }));
        showToast({
          body: tRef.current("automation.simStoppedToast", { count: st.publishedCount }),
          uniqueID: `sim-stop-${connId}`,
        });
        return;
      }

      const timer = previewSimTimersRef.current.get(connId);
      if (timer !== undefined) {
        window.clearInterval(timer);
        previewSimTimersRef.current.delete(connId);
      }
      setSimStatusByConn((prev) => {
        const cur = prev[connId];
        const next: SimulatorStatus = {
          connectionId: connId,
          running: false,
          targetDevices: cur?.targetDevices ?? 0,
          connectedDevices: 0,
          failedDevices: cur?.failedDevices ?? 0,
          publishedCount: cur?.publishedCount ?? 0,
          errorCount: cur?.errorCount ?? 0,
          startedAtMs: cur?.startedAtMs ?? 0,
          elapsedMs: cur?.elapsedMs ?? 0,
        };
        showToast({
          body: tRef.current("automation.simStoppedToast", { count: next.publishedCount }),
          uniqueID: `sim-stop-${connId}`,
        });
        return { ...prev, [connId]: next };
      });
    },
    [hasRuntime, showToast],
  );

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

  const handleClearRetainedForConn = useCallback(
    async (connId: number, topic: string) => {
      const cleanTopic = topic.trim();
      if (!cleanTopic) return;
      if (hasRuntime && (connectionStatesRef.current[connId] ?? "disconnected") !== "connected") {
        showToast({
          body: t("topicTree.clearRetainedNeedConnect"),
          type: "error",
          uniqueID: `clear-ret-conn-${connId}`,
        });
        return;
      }

      if (!hasRuntime) {
        const nowMs = Date.now();
        const clearedMsg: MqttMessage = {
          id: `pub-clear-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          connectionId: connId,
          topic: cleanTopic,
          payload: "",
          direction: "published",
          qos: 1,
          retained: true,
          timestampMs: nowMs,
        };
        setMessagesByConn((prev) => ({
          ...prev,
          [connId]: capMessageList([clearedMsg, ...(prev[connId] ?? [])], messageLimitRef.current),
        }));
        showToast({
          body: t("topicTree.clearedRetainedToast", { topic: cleanTopic }),
          uniqueID: `clear-ret-ok-${connId}`,
        });
        return;
      }

      try {
        const saved = await MQTT.publish({
          connectionId: connId,
          topic: cleanTopic,
          payload: "",
          qos: 1,
          retained: true,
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
        showToast({
          body: t("topicTree.clearedRetainedToast", { topic: cleanTopic }),
          uniqueID: `clear-ret-ok-${connId}`,
        });
      } catch (err) {
        showToast({
          body: err instanceof Error ? err.message : t("topicTree.clearRetainedFailed"),
          type: "error",
          uniqueID: `clear-ret-err-${connId}`,
        });
      }
    },
    [hasRuntime, showToast, t],
  );

  const handleSelectTopicScope = useCallback(
    (next: ExplorerSelection | null) => {
      updateActiveViewState({ topicSelection: next });
      if (next?.kind === "entry" && selectedConnectionId !== undefined) {
        const sub = topicCatalog.subscriptions.find((item) => item.id === next.id);
        const currentDraft = publishDraftsByConn[selectedConnectionId] ?? basePublishDraft;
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
      basePublishDraft,
      updatePublishDraftForConn,
    ],
  );

  const handleFillPublishForConn = useCallback(
    (
      connId: number,
      pane: PaneSlot,
      topic: string,
      payload: string,
      qos: 0 | 1 | 2,
      properties?: MqttMessageProperties,
    ) => {
      const jsonCheck = formatJsonPayload(payload);
      const nextProps = normalizeMqtt5Properties(properties);
      updatePublishDraftForConn(connId, (prev) => ({
        ...prev,
        topic,
        payload: jsonCheck.valid ? jsonCheck.formatted : payload,
        qos,
        format: payload.trim() === "" ? prev.format : jsonCheck.valid ? "json" : "plaintext",
        properties: nextProps,
      }));
      if (pane === "secondary" && tabsState.splitOpen) {
        secondaryPublishPanel.expand();
      } else {
        publishPanel.expand();
      }
    },
    [updatePublishDraftForConn, publishPanel, secondaryPublishPanel, tabsState.splitOpen],
  );

  const handleFillPublishTopic = useCallback(
    (topic: string) => {
      if (selectedConnectionId === undefined) return;
      updatePublishDraftForConn(selectedConnectionId, { topic });
      if (tabsState.splitOpen && tabsState.focusedPane === "secondary") {
        secondaryPublishPanel.expand();
      } else {
        publishPanel.expand();
      }
    },
    [
      selectedConnectionId,
      updatePublishDraftForConn,
      publishPanel,
      secondaryPublishPanel,
      tabsState.splitOpen,
      tabsState.focusedPane,
    ],
  );

  const handleClearPublishForConn = useCallback(
    (connId: number) => {
      updatePublishDraftForConn(connId, {
        topic: "",
        payload: "",
        qos: settings.defaultPublishQos,
        properties: undefined,
      });
    },
    [settings.defaultPublishQos, updatePublishDraftForConn],
  );

  const publishSingleMessage = useCallback(
    async (connId: number, draft: PublishDraft, seq: number, silent: boolean): Promise<boolean> => {
      const nowMs = Date.now();
      const renderedTopic = renderPublishTemplateText(draft.topic, { seq, nowMs }).trim();
      const renderedPayload = renderPublishTemplateText(draft.payload, { seq, nowMs });
      if (!renderedTopic) return false;

      const targetConn = catalogRef.current.connections.find((c) => c.id === connId);
      const isMqtt5 = !targetConn || targetConn.protocolVersion === "5.0";
      const renderedProps = isMqtt5
        ? renderMqtt5PropertiesVariables(draft.properties, { seq, nowMs })
        : undefined;

      let rawPayloadBase64: string | undefined;
      if (draft.binaryEncoding && draft.binaryEncoding !== "none") {
        try {
          const cfg = codecConfigRef.current;
          let protoSchema = draft.protoSchemaId
            ? cfg.schemas.find((s) => s.id === draft.protoSchemaId)
            : undefined;
          let protoMsgType = draft.protoMessageType;
          if (draft.binaryEncoding === "protobuf" && (!protoSchema || !protoMsgType)) {
            const matched = findMatchingCodecBinding(cfg, connId, renderedTopic);
            if (matched?.codec === "protobuf") {
              protoSchema = protoSchema ?? cfg.schemas.find((s) => s.id === matched.protoSchemaId);
              protoMsgType = protoMsgType ?? matched.protoMessageType;
            }
          }
          const encoded = encodePublishPayload(renderedPayload, draft.binaryEncoding, {
            schema: protoSchema,
            messageType: protoMsgType,
          });
          rawPayloadBase64 = encoded.payloadBase64;
        } catch (err) {
          showToast({
            body: t("publish.encodeFailed", {
              error: err instanceof Error ? err.message : String(err),
            }),
            type: "error",
            uniqueID: silent ? `schedule-enc-err-${connId}` : "publish-encode-err",
          });
          return false;
        }
      }

      if (!hasRuntime) {
        const newMsg: MqttMessage = {
          id: `pub-${nowMs}-${seq}-${Math.random().toString(36).slice(2, 7)}`,
          connectionId: connId,
          topic: renderedTopic,
          payload: renderedPayload,
          ...(rawPayloadBase64 ? { payloadBase64: rawPayloadBase64 } : {}),
          direction: "published",
          qos: draft.qos,
          retained: draft.retained,
          timestampMs: nowMs,
          properties: renderedProps,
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
          ...(rawPayloadBase64 ? { payloadBase64: rawPayloadBase64 } : {}),
          qos: draft.qos,
          retained: draft.retained,
          properties: renderedProps,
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

  const handlePublishForConn = useCallback(
    async (connId: number) => {
      const draft = publishDraftsByConn[connId] ?? basePublishDraft;
      if (!draft.topic.trim()) return;
      const nextSeq = (manualSeqByConnRef.current.get(connId) ?? 0) + 1;
      manualSeqByConnRef.current.set(connId, nextSeq);
      const ok = await publishSingleMessage(connId, draft, nextSeq, false);
      if (ok && settings.clearPayloadAfterPublish) {
        updatePublishDraftForConn(connId, { payload: "" });
      }
    },
    [
      basePublishDraft,
      publishDraftsByConn,
      publishSingleMessage,
      settings.clearPayloadAfterPublish,
      updatePublishDraftForConn,
    ],
  );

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
      const draft = publishDraftsByConn[connId] ?? basePublishDraft;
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

  const refreshTemplateCatalog = useCallback(async () => {
    if (!hasRuntime) return;
    const next = await Templates.catalog();
    setTemplateCatalog(next);
  }, [hasRuntime]);

  const handleToggleTemplateFolderExpanded = useCallback((folderId: number, expanded: boolean) => {
    setCollapsedTemplateFolderIds((prev) => {
      const has = prev.includes(folderId);
      if (expanded) {
        return has ? prev.filter((id) => id !== folderId) : prev;
      }
      return has ? prev : [...prev, folderId];
    });
  }, []);

  const handleReorderTemplates = useCallback(
    async (plan: TreeReorderPlan) => {
      const previousCatalog = templateCatalog;
      const reordered = applyLocalTreeReorder(
        templateCatalog.folders,
        templateCatalog.templates,
        plan,
      );
      setTemplateCatalog({ folders: reordered.folders, templates: reordered.entries });

      if (plan.targetParentId > 0) {
        setCollapsedTemplateFolderIds((prev) =>
          prev.includes(plan.targetParentId)
            ? prev.filter((id) => id !== plan.targetParentId)
            : prev,
        );
      }

      if (!hasRuntime) return;
      try {
        await Templates.reorder(plan);
      } catch (err) {
        setTemplateCatalog(previousCatalog);
        showToast({
          body: err instanceof Error ? err.message : t("templates.reorderFailed"),
          type: "error",
          uniqueID: "tpl-reorder-err",
        });
      }
    },
    [hasRuntime, showToast, t, templateCatalog],
  );

  const handleSavePublishTemplate = useCallback(
    async (tplInput: PublishTemplateSaveInput) => {
      const name = tplInput.name.trim();
      const topic = tplInput.topic.trim();
      if (!name) throw new Error(t("app.errTemplateName"));
      if (!topic) throw new Error(t("app.errTemplateTopic"));
      const folderId = tplInput.folderId ?? 0;
      const normProps = normalizeMqtt5Properties(tplInput.properties);

      if (!hasRuntime) {
        let savedItem: PublishTemplate | undefined;
        setTemplateCatalog((prev) => {
          const isUpdate = Boolean(tplInput.id && tplInput.id > 0);
          const existing = isUpdate ? prev.templates.find((item) => item.id === tplInput.id) : undefined;
          const siblings = prev.templates.filter((item) => item.folderId === folderId);
          const maxPos = siblings.reduce((m, item) => Math.max(m, item.position), -1);
          savedItem = {
            id: existing ? existing.id : nextId(),
            folderId,
            name,
            topic,
            payload: tplInput.payload,
            qos: tplInput.qos,
            retained: tplInput.retained,
            format: tplInput.format,
            properties: normProps,
            position:
              existing && existing.folderId === folderId ? existing.position : maxPos + 1,
            updatedAt: Date.now(),
          };
          const nextTemplates = existing
            ? prev.templates.map((item) => (item.id === savedItem!.id ? savedItem! : item))
            : [...prev.templates, savedItem];
          return { ...prev, templates: nextTemplates };
        });
        if (savedItem) {
          showToast({
            body: t("app.templateSaved", { name: savedItem.name }),
            uniqueID: `tpl-save-${savedItem.id}`,
          });
        }
        return savedItem;
      }

      const saved = await Templates.save({
        id: tplInput.id ?? 0,
        folderId,
        name,
        topic,
        payload: tplInput.payload,
        qos: tplInput.qos,
        retained: tplInput.retained,
        format: tplInput.format,
        properties: normProps as GoMessageProperties | undefined,
        position: 0,
        updatedAt: Date.now(),
      });
      setTemplateCatalog((prev) => {
        const exists = prev.templates.some((item) => item.id === saved.id);
        const nextTemplates = exists
          ? prev.templates.map((item) => (item.id === saved.id ? saved : item))
          : [...prev.templates, saved];
        return { ...prev, templates: nextTemplates };
      });
      showToast({
        body: t("app.templateSaved", { name: saved.name }),
        uniqueID: `tpl-save-${saved.id}`,
      });
      return saved;
    },
    [hasRuntime, showToast, t],
  );

  const handleDeletePublishTemplate = useCallback(
    async (tpl: PublishTemplate) => {
      if (hasRuntime) {
        try {
          await Templates.delete(tpl.id);
        } catch (err) {
          showToast({
            body: err instanceof Error ? err.message : t("app.templateDeleteFailed"),
            type: "error",
            uniqueID: `tpl-del-err-${tpl.id}`,
          });
          return;
        }
      }
      setTemplateCatalog((prev) => ({
        ...prev,
        templates: prev.templates.filter((item) => item.id !== tpl.id),
      }));
      showToast({ body: t("app.templateDeleted", { name: tpl.name }), uniqueID: `tpl-del-${tpl.id}` });
    },
    [hasRuntime, showToast, t],
  );

  const handleBatchDeletePublishTemplates = useCallback(
    async (templateIds: number[]) => {
      if (templateIds.length === 0) return;
      let deleted = templateIds.length;
      if (hasRuntime) {
        deleted = await Templates.batchDelete(templateIds);
        await refreshTemplateCatalog();
      } else {
        const dropSet = new Set(templateIds);
        setTemplateCatalog((prev) => ({
          ...prev,
          templates: prev.templates.filter((item) => !dropSet.has(item.id)),
        }));
      }
      showToast({
        body: t("templates.batchDeleteSuccess", { count: deleted }),
        uniqueID: "tpl-batch-del",
      });
    },
    [hasRuntime, refreshTemplateCatalog, showToast, t],
  );

  const handleSaveTemplateFolder = useCallback(
    async (folder: { id?: number; parentId: number; name: string }): Promise<TemplateFolder> => {
      const name = folder.name.trim();
      if (!name) throw new Error(t("templates.errNeedFolderName"));
      if (!hasRuntime) {
        let savedFolder: TemplateFolder | undefined;
        setTemplateCatalog((prev) => {
          const nextFolders = [...prev.folders];
          if (folder.id && folder.id > 0) {
            const idx = nextFolders.findIndex((f) => f.id === folder.id);
            if (idx >= 0) {
              savedFolder = { ...nextFolders[idx]!, parentId: folder.parentId, name };
              nextFolders[idx] = savedFolder;
            }
          }
          if (!savedFolder) {
            const siblings = nextFolders.filter((f) => f.parentId === folder.parentId);
            const pos = siblings.reduce((m, f) => Math.max(m, f.position), -1) + 1;
            savedFolder = { id: nextId(), parentId: folder.parentId, name, position: pos };
            nextFolders.push(savedFolder);
          }
          return { ...prev, folders: nextFolders };
        });
        showToast({
          body: t("templates.folderSaved", { name }),
          uniqueID: `tpl-folder-save-${savedFolder?.id ?? name}`,
        });
        return savedFolder!;
      }

      const saved = await Templates.saveFolder({
        id: folder.id ?? 0,
        parentId: folder.parentId,
        name,
        position: 0,
      });
      await refreshTemplateCatalog();
      showToast({
        body: t("templates.folderSaved", { name: saved.name }),
        uniqueID: `tpl-folder-save-${saved.id}`,
      });
      return saved;
    },
    [hasRuntime, refreshTemplateCatalog, showToast, t],
  );

  const handleDeleteTemplateFolder = useCallback(
    async (folder: TemplateFolder) => {
      if (hasRuntime) {
        await Templates.deleteFolder(folder.id);
        await refreshTemplateCatalog();
      } else {
        setTemplateCatalog((prev) => {
          const parentId = folder.parentId;
          return {
            folders: prev.folders
              .filter((f) => f.id !== folder.id)
              .map((f) => (f.parentId === folder.id ? { ...f, parentId } : f)),
            templates: prev.templates.map((item) =>
              item.folderId === folder.id ? { ...item, folderId: parentId } : item,
            ),
          };
        });
      }
      showToast({
        body: t("templates.folderDeleted", { name: folder.name }),
        uniqueID: `tpl-folder-del-${folder.id}`,
      });
    },
    [hasRuntime, refreshTemplateCatalog, showToast, t],
  );

  const handleMoveTemplatesToFolder = useCallback(
    async (templateIds: number[], targetFolderId: number) => {
      if (templateIds.length === 0) return;
      let moved = templateIds.length;
      if (hasRuntime) {
        moved = await Templates.moveToFolder({
          templateIds,
          targetFolderId,
        });
        await refreshTemplateCatalog();
      } else {
        const moveSet = new Set(templateIds);
        const nowMs = Date.now();
        setTemplateCatalog((prev) => {
          let nextPos =
            prev.templates
              .filter((item) => item.folderId === targetFolderId)
              .reduce((m, item) => Math.max(m, item.position), -1) + 1;
          return {
            ...prev,
            templates: prev.templates.map((item) => {
              if (!moveSet.has(item.id)) return item;
              return { ...item, folderId: targetFolderId, position: nextPos++, updatedAt: nowMs };
            }),
          };
        });
      }
      showToast({ body: t("templates.moveSuccess", { count: moved }), uniqueID: "tpl-move-ok" });
    },
    [hasRuntime, refreshTemplateCatalog, showToast, t],
  );

  const handleExportTemplates = useCallback(
    async (templateIds: number[]) => {
      if (
        (templateIds.length === 0 && templateCatalog.templates.length === 0) ||
        (templateIds.length > 0 &&
          templateCatalog.templates.every((tpl) => !templateIds.includes(tpl.id)))
      ) {
        showToast({ body: t("templates.exportEmpty"), type: "error", uniqueID: "tpl-export-empty" });
        return;
      }
      const rawJson = hasRuntime
        ? await Templates.exportBundle(templateIds)
        : exportTemplateBundlePreview(templateCatalog, templateIds);
      const dateStr = new Date().toISOString().slice(0, 10);
      const res = await saveTextFileWithPicker({
        title: t("templates.exportDialogTitle"),
        defaultName: `mqtt-pilot-templates-${dateStr}.json`,
        extension: "json",
        content: rawJson,
        mimeType: "application/json;charset=utf-8",
        fileDescription: t("common.fileDescription", { ext: "JSON" }),
      });
      if (!res.saved) return;
      showToast({
        body: res.path
          ? t("templates.exportSuccessPath", { path: res.path })
          : t("templates.exportSuccess"),
        uniqueID: "tpl-export-ok",
      });
    },
    [hasRuntime, showToast, t, templateCatalog],
  );

  const handleImportTemplates = useCallback(
    async (targetFolderId: number, rawJSON: string) => {
      if (hasRuntime) {
        const res = await Templates.importBundle(targetFolderId, rawJSON);
        await refreshTemplateCatalog();
        if (res.templates === 0 && res.folders === 0) {
          showToast({ body: t("templates.importEmpty"), type: "error", uniqueID: "tpl-import-empty" });
          return;
        }
        showToast({
          body:
            res.folders > 0
              ? t("templates.importSuccessWithFolders", {
                  templates: res.templates,
                  folders: res.folders,
                })
              : t("templates.importSuccess", { templates: res.templates }),
          uniqueID: "tpl-import-ok",
        });
        return;
      }

      const { catalog: nextCat, result } = importTemplateBundlePreview(
        templateCatalog,
        targetFolderId,
        rawJSON,
        nextId,
      );
      if (result.templates === 0 && result.folders === 0) {
        showToast({ body: t("templates.importEmpty"), type: "error", uniqueID: "tpl-import-empty" });
        return;
      }
      setTemplateCatalog(nextCat);
      showToast({
        body:
          result.folders > 0
            ? t("templates.importSuccessWithFolders", {
                templates: result.templates,
                folders: result.folders,
              })
            : t("templates.importSuccess", { templates: result.templates }),
        uniqueID: "tpl-import-ok",
      });
    },
    [hasRuntime, refreshTemplateCatalog, showToast, t, templateCatalog],
  );

  const handleClearMessagesForConn = useCallback(
    async (connId: number) => {
      const subCat = subsByConn[connId] ?? emptySubscriptionCatalog;
      const scopeSel = (viewStatesByConn[connId] ?? DEFAULT_CONNECTION_VIEW_STATE).topicSelection;

      let scopeFilters: string[] | null = null;
      let successText = t("app.clearedAll");

      if (scopeSel?.kind === "entry") {
        const sub = subCat.subscriptions.find((item) => item.id === scopeSel.id);
        if (!sub) return;
        scopeFilters = [sub.topicFilter];
        successText = t("app.clearedTopic");
      } else if (scopeSel?.kind === "folder") {
        const subs = collectFolderSubscriptions(
          scopeSel.id,
          subCat.folders,
          subCat.subscriptions,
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
    },
    [hasRuntime, showToast, subsByConn, t, viewStatesByConn],
  );

  const handleFilterByTopicForConn = useCallback(
    (connId: number, slot: PaneSlot, topic: string): boolean => {
      const subCat = subsByConn[connId] ?? emptySubscriptionCatalog;
      const exactSub = subCat.subscriptions.find((sub) => sub.topicFilter === topic);
      if (exactSub) {
        updateViewStateForConn(connId, {
          topicSelection: { kind: "entry", id: exactSub.id },
        });
        setTabsState((prev) => (prev.focusedPane === slot ? prev : { ...prev, focusedPane: slot }));
        return true;
      }
      return false;
    },
    [subsByConn, updateViewStateForConn],
  );

  const handleSplitDividerPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const container = panesContainerRef.current;
      if (!container) return;
      event.preventDefault();
      const target = event.currentTarget;
      try {
        target.setPointerCapture(event.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported.
      }
      const isVertical = tabsState.splitOrientation === "vertical";

      const onMove = (moveEv: PointerEvent) => {
        const rect = container.getBoundingClientRect();
        if (isVertical) {
          if (rect.height <= 0) return;
          const nextRatio = (moveEv.clientY - rect.top) / rect.height;
          setSplitRatio(Math.min(0.75, Math.max(0.25, nextRatio)));
        } else {
          if (rect.width <= 0) return;
          const nextRatio = (moveEv.clientX - rect.left) / rect.width;
          setSplitRatio(Math.min(0.75, Math.max(0.25, nextRatio)));
        }
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [tabsState.splitOrientation],
  );

  function handlePreviewExport(sanitizeSecrets = false): string {
    const topicFolders: TopicFolder[] = [];
    const subscriptions: Subscription[] = [];
    for (const subCat of Object.values(previewSubsByConn)) {
      topicFolders.push(...subCat.folders);
      subscriptions.push(...subCat.subscriptions);
    }
    const raw = JSON.stringify(
      {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        connectionFolders: catalog.folders,
        connections: catalog.connections,
        topicFolders,
        subscriptions,
        templateFolders: templateCatalog.folders,
        publishTemplates: templateCatalog.templates,
      },
      null,
      2,
    );
    return sanitizeSecrets ? sanitizeWorkspaceJsonForExport(raw) : raw;
  }

  function handlePreviewImport(rawJSON: string) {
    const parsed = JSON.parse(rawJSON) as {
      connectionFolders?: { id: number; parentId: number; name: string; position?: number }[];
      connections?: Connection[];
      topicFolders?: TopicFolder[];
      subscriptions?: Subscription[];
      templateFolders?: TemplateFolder[];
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

    const tplFolderMap = new Map<number, number>();
    const nextTplFolders: TemplateFolder[] = [];
    for (const tf of parsed.templateFolders ?? []) {
      const id = nextId();
      tplFolderMap.set(tf.id, id);
      nextTplFolders.push({
        ...tf,
        id,
        parentId: tf.parentId ? (tplFolderMap.get(tf.parentId) ?? 0) : 0,
        position: tf.position ?? 0,
      });
    }
    const nextTemplates: PublishTemplate[] = [];
    for (const tpl of parsed.publishTemplates ?? []) {
      if (!tpl.name?.trim() || !tpl.topic?.trim()) continue;
      nextTemplates.push({
        ...tpl,
        id: nextId(),
        folderId: tpl.folderId ? (tplFolderMap.get(tpl.folderId) ?? 0) : 0,
        qos: tpl.qos === 1 || tpl.qos === 2 ? tpl.qos : 0,
        retained: Boolean(tpl.retained),
        format: tpl.format === "plaintext" ? "plaintext" : "json",
        properties: normalizeMqtt5Properties(tpl.properties as MqttMessageProperties | undefined),
        position: tpl.position ?? nextTemplates.length,
        updatedAt: tpl.updatedAt || Date.now(),
      });
    }
    if (nextTplFolders.length > 0 || nextTemplates.length > 0) {
      setTemplateCatalog((prev) => ({
        folders: [...prev.folders, ...nextTplFolders],
        templates: [...prev.templates, ...nextTemplates],
      }));
    }

    return {
      folders: newFolders.length,
      connections: newConns.length,
      topicFolders: tfMap.size,
      subscriptions: subCount,
      templateFolders: tplFolderMap.size,
      publishTemplates: nextTemplates.length,
    };
  }

  const handleQuickBackupNow = useCallback(async () => {
    if (!hasRuntime) {
      showToast({ body: t("palette.backupDesktopOnly"), uniqueID: "palette-backup-preview" });
      return;
    }
    try {
      const clientDataJson = JSON.stringify({
        settings,
        automationRules,
        payloadCodecs: codecConfig,
      });
      await Backup.createNow(clientDataJson);
      showToast({ body: t("palette.backupCreatedToast"), uniqueID: "palette-backup-ok" });
    } catch (err) {
      showToast({
        body: t("settings.backup.createFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        type: "error",
        uniqueID: "palette-backup-err",
      });
    }
  }, [automationRules, codecConfig, hasRuntime, settings, showToast, t]);

  const paletteItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [];
    const activeConn = selectedConnection;
    const activeConnId = selectedConnectionId;
    const activePaneSlot: PaneSlot =
      tabsState.splitOpen && tabsState.focusedPane === "secondary" ? "secondary" : "primary";
    const activePanePanel =
      activePaneSlot === "secondary" ? secondaryPublishPanel : publishPanel;

    // 1. Connections
    for (const conn of catalog.connections) {
      const status = connectionStates[conn.id] ?? "disconnected";
      const proto = conn.protocolVersion === "3.1.1" ? "MQTT 3.1.1" : "MQTT 5.0";
      items.push({
        id: `conn:${conn.id}`,
        category: "connections",
        title: conn.name,
        subtitle: `${conn.brokerUrl}:${conn.port} · ${proto}`,
        keywords: [conn.brokerUrl, conn.clientId, proto, status],
        statusDot: status,
        active: activeConnId === conn.id,
        onRun: () => {
          setTabsState((prev) => openConnectionTab(prev, conn.id));
          setSelection({ kind: "entry", id: conn.id });
          if (topicsPanel.isCollapsed) topicsPanel.expand();
        },
        onAltRun: () => {
          setTabsState((prev) => openSplitView(prev, conn.id));
          setSelection({ kind: "entry", id: conn.id });
          if (topicsPanel.isCollapsed) topicsPanel.expand();
        },
      });
    }

    // 2. Subscriptions on active connection
    if (activeConnId !== undefined && topicCatalog.subscriptions.length > 0) {
      for (const sub of topicCatalog.subscriptions) {
        const displayTitle = sub.alias ? `${sub.alias} (${sub.topicFilter})` : sub.topicFilter;
        items.push({
          id: `sub:${activeConnId}:${sub.id}`,
          category: "topics",
          title: displayTitle,
          subtitle: t("palette.topicSubtitle", { qos: sub.qos }),
          keywords: [sub.topicFilter, sub.alias, "topic", "filter"],
          onRun: () => {
            if (!handleFilterByTopicForConn(activeConnId, activePaneSlot, sub.topicFilter)) {
              updateViewStateForConn(activeConnId, {
                messageViewMode: "stream",
                messageSearch: sub.topicFilter,
                searchMode: "text",
              });
            }
          },
        });
      }
    }

    // 3. Quick Actions
    items.push({
      id: "act:newConn",
      category: "actions",
      title: t("palette.actionNewConn"),
      keywords: ["connection", "create", "broker", "new"],
      shortcut: SHORTCUT_BY_ID.newConnection,
      onRun: () => createConnection(0),
    });

    if (activeConnId !== undefined && activeConn) {
      const isConnected = (connectionStates[activeConnId] ?? "disconnected") === "connected";
      const isPaused = Boolean(pausedByConn[activeConnId]);

      items.push(
        {
          id: "act:newSub",
          category: "actions",
          title: t("palette.actionNewSub"),
          keywords: ["subscription", "topic", "new"],
          onRun: () => createSubscription(0),
        },
        {
          id: "act:toggleConnect",
          category: "actions",
          title: isConnected
            ? t("palette.actionDisconnectCurrent", { name: activeConn.name })
            : t("palette.actionConnectCurrent", { name: activeConn.name }),
          keywords: ["connect", "disconnect", activeConn.name],
          shortcut: SHORTCUT_BY_ID.toggleConnect,
          onRun: () => void handleToggleConnect(activeConn),
        },
        {
          id: "act:togglePublish",
          category: "actions",
          title: t("palette.actionTogglePublish"),
          keywords: ["publish", "drawer", "send"],
          shortcut: SHORTCUT_BY_ID.togglePublish,
          onRun: () => {
            if (activePanePanel.isCollapsed) activePanePanel.expand();
            else activePanePanel.collapse();
          },
        },
        {
          id: "act:toggleTree",
          category: "actions",
          title: t("palette.actionToggleTopicTree"),
          keywords: ["tree", "stream", "topic", "view"],
          shortcut: SHORTCUT_BY_ID.toggleTopicTree,
          onRun: () => {
            const curMode = activeViewState.messageViewMode ?? "stream";
            updateViewStateForConn(activeConnId, {
              messageViewMode: curMode === "tree" ? "stream" : "tree",
            });
          },
        },
        {
          id: "act:togglePause",
          category: "actions",
          title: isPaused ? t("palette.actionResumeReceive") : t("palette.actionPauseReceive"),
          keywords: ["pause", "resume", "receive"],
          shortcut: SHORTCUT_BY_ID.togglePause,
          onRun: () => handleToggleReceivePausedForConn(activeConnId, !isPaused),
        },
        {
          id: "act:focusSearch",
          category: "actions",
          title: t("palette.actionFocusSearch"),
          keywords: ["search", "filter", "find"],
          shortcut: SHORTCUT_BY_ID.focusSearch,
          onRun: () => setFocusSearchSignal((n) => n + 1),
        },
        {
          id: "act:clearMessages",
          category: "actions",
          title: t("palette.actionClearMessages"),
          keywords: ["clear", "messages", "reset"],
          shortcut: SHORTCUT_BY_ID.clearMessages,
          onRun: () => void handleClearMessagesForConn(activeConnId),
        },
        {
          id: "act:toggleSplit",
          category: "actions",
          title: t("palette.actionToggleSplit"),
          keywords: ["split", "pane", "compare"],
          shortcut: SHORTCUT_BY_ID.toggleSplit,
          onRun: () =>
            setTabsState((prev) =>
              prev.splitOpen ? closeSplitView(prev) : openSplitView(prev, activeConnId),
            ),
        },
      );

      if (tabsState.splitOpen) {
        items.push(
          {
            id: "act:swapPanes",
            category: "actions",
            title: t("palette.actionSwapPanes"),
            keywords: ["swap", "split", "panes"],
            onRun: () => setTabsState((prev) => swapSplitPanes(prev)),
          },
          {
            id: "act:splitOrient",
            category: "actions",
            title: t("palette.actionToggleSplitOrientation"),
            keywords: ["orientation", "horizontal", "vertical", "split"],
            onRun: () => setTabsState((prev) => toggleSplitOrientation(prev)),
          },
        );
      }
    }

    items.push(
      {
        id: "act:openCodecs",
        category: "actions",
        title: t("palette.actionOpenCodecs"),
        keywords: ["protobuf", "msgpack", "cbor", "sparkplug", "codec", "binary"],
        shortcut: SHORTCUT_BY_ID.openCodecs,
        onRun: () => handleOpenCodecManager("bindings"),
      },
      {
        id: "act:toggleConnSidebar",
        category: "actions",
        title: t("palette.actionToggleConnSidebar"),
        keywords: ["sidebar", "connections", "toggle"],
        shortcut: SHORTCUT_BY_ID.toggleConnectionsSidebar,
        onRun: () => {
          if (connectionsPanel.isCollapsed) connectionsPanel.expand();
          else connectionsPanel.collapse();
        },
      },
      {
        id: "act:toggleTopicSidebar",
        category: "actions",
        title: t("palette.actionToggleTopicSidebar"),
        keywords: ["sidebar", "topics", "subscriptions", "toggle"],
        onRun: () => {
          if (topicsPanel.isCollapsed) topicsPanel.expand();
          else topicsPanel.collapse();
        },
      },
      {
        id: "act:backupNow",
        category: "actions",
        title: t("palette.actionBackupNow"),
        keywords: ["backup", "snapshot", "export"],
        onRun: () => void handleQuickBackupNow(),
      },
      {
        id: "act:settings",
        category: "actions",
        title: t("palette.actionOpenSettings"),
        keywords: ["settings", "preferences", "cloud"],
        shortcut: SHORTCUT_BY_ID.settings,
        onRun: () => setSettingsOpen(true),
      },
      {
        id: "act:shortcuts",
        category: "actions",
        title: t("palette.actionOpenShortcuts"),
        keywords: ["shortcuts", "keyboard", "help", "keys"],
        shortcut: SHORTCUT_BY_ID.shortcutsHelp,
        onRun: () => setShortcutsOpen(true),
      },
    );

    // 4. Preferences & Message Format
    items.push(
      {
        id: "pref:theme:system",
        category: "preferences",
        title: t("palette.prefThemeSystem"),
        keywords: ["theme", "system", "appearance"],
        active: settings.appearance === "system",
        onRun: () => onSettingsChange({ appearance: "system" }),
      },
      {
        id: "pref:theme:light",
        category: "preferences",
        title: t("palette.prefThemeLight"),
        keywords: ["theme", "light", "appearance"],
        active: settings.appearance === "light",
        onRun: () => onSettingsChange({ appearance: "light" }),
      },
      {
        id: "pref:theme:dark",
        category: "preferences",
        title: t("palette.prefThemeDark"),
        keywords: ["theme", "dark", "appearance"],
        active: settings.appearance === "dark",
        onRun: () => onSettingsChange({ appearance: "dark" }),
      },
      {
        id: "pref:lang:zh-CN",
        category: "preferences",
        title: t("palette.prefLangZh"),
        keywords: ["language", "chinese", "zh-cn"],
        active: settings.language === "zh-CN",
        onRun: () => onSettingsChange({ language: "zh-CN" }),
      },
      {
        id: "pref:lang:en-US",
        category: "preferences",
        title: t("palette.prefLangEn"),
        keywords: ["language", "english", "en-us"],
        active: settings.language === "en-US",
        onRun: () => onSettingsChange({ language: "en-US" }),
      },
    );

    if (activeConnId !== undefined) {
      const formatChoices: { id: typeof activeViewState.payloadFormat; label: string }[] = [
        { id: "auto", label: t("messages.payloadFormatAuto") },
        { id: "json", label: "JSON" },
        { id: "plaintext", label: "Plaintext" },
        { id: "base64", label: "Base64" },
        { id: "hex", label: "Hex" },
        { id: "protobuf", label: "Protobuf" },
        { id: "msgpack", label: "MessagePack" },
        { id: "cbor", label: "CBOR" },
        { id: "sparkplug_b", label: "Sparkplug B" },
      ];
      for (const fmt of formatChoices) {
        items.push({
          id: `pref:fmt:${fmt.id}`,
          category: "preferences",
          title: t("palette.prefFormat", { format: fmt.label }),
          keywords: ["format", "decode", fmt.label, fmt.id],
          active: activeViewState.payloadFormat === fmt.id,
          onRun: () => updateViewStateForConn(activeConnId, { payloadFormat: fmt.id }),
        });
      }
    }

    return items;
  }, [
    activeViewState,
    catalog.connections,
    connectionStates,
    connectionsPanel,
    createConnection,
    createSubscription,
    handleClearMessagesForConn,
    handleFilterByTopicForConn,
    handleOpenCodecManager,
    handleQuickBackupNow,
    handleToggleConnect,
    handleToggleReceivePausedForConn,
    onSettingsChange,
    pausedByConn,
    publishPanel,
    secondaryPublishPanel,
    selectedConnection,
    selectedConnectionId,
    settings.language,
    settings.appearance,
    t,
    tabsState.focusedPane,
    tabsState.splitOpen,
    topicCatalog.subscriptions,
    topicsPanel,
    updateViewStateForConn,
  ]);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;

      const blockingModalOpen = Boolean(
        connDialog || subDialog || settingsOpen || updateDialogOpen || codecDialogOpen,
      );

      if (matchesShortcut(event, SHORTCUT_BY_ID.palette!, isMac)) {
        if (blockingModalOpen) return;
        event.preventDefault();
        setShortcutsOpen(false);
        setPaletteOpen((prev) => !prev);
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.shortcutsHelp!, isMac)) {
        if (blockingModalOpen) return;
        event.preventDefault();
        setPaletteOpen(false);
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (blockingModalOpen || paletteOpen || shortcutsOpen) {
        return;
      }

      if (event.key === "?" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (!isEditableEventTarget(event.target)) {
          event.preventDefault();
          setShortcutsOpen(true);
        }
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.settings!, isMac)) {
        event.preventDefault();
        setSettingsOpen(true);
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.newConnection!, isMac)) {
        event.preventDefault();
        createConnection(0);
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.toggleConnectionsSidebar!, isMac)) {
        event.preventDefault();
        if (connectionsPanel.isCollapsed) connectionsPanel.expand();
        else connectionsPanel.collapse();
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.openCodecs!, isMac)) {
        event.preventDefault();
        handleOpenCodecManager("bindings");
        return;
      }

      // Mod+1..9 switches to open tab by 1-based position.
      const hasModOnly = isMac
        ? event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
        : event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
      if (hasModOnly && event.key >= "1" && event.key <= "9") {
        const targetTabId = tabsState.openTabIds[Number(event.key) - 1];
        if (targetTabId !== undefined) {
          event.preventDefault();
          setTabsState((prev) => selectTabFromBar(prev, targetTabId));
        }
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.closeTab!, isMac)) {
        if (focusedTabConnId !== null) {
          event.preventDefault();
          setTabsState((prev) => closeConnectionTab(prev, focusedTabConnId));
        }
        return;
      }

      if (selectedConnectionId === undefined) return;

      if (matchesShortcut(event, SHORTCUT_BY_ID.toggleSplit!, isMac)) {
        event.preventDefault();
        setTabsState((prev) =>
          prev.splitOpen ? closeSplitView(prev) : openSplitView(prev, selectedConnectionId),
        );
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.focusSearch!, isMac)) {
        event.preventDefault();
        setFocusSearchSignal((n) => n + 1);
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.togglePublish!, isMac)) {
        event.preventDefault();
        const panePanel =
          tabsState.splitOpen && tabsState.focusedPane === "secondary"
            ? secondaryPublishPanel
            : publishPanel;
        if (panePanel.isCollapsed) panePanel.expand();
        else panePanel.collapse();
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.toggleTopicTree!, isMac)) {
        event.preventDefault();
        const curMode = activeViewState.messageViewMode ?? "stream";
        updateViewStateForConn(selectedConnectionId, {
          messageViewMode: curMode === "tree" ? "stream" : "tree",
        });
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.toggleConnect!, isMac)) {
        if (selectedConnection) {
          event.preventDefault();
          void handleToggleConnect(selectedConnection);
        }
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.togglePause!, isMac)) {
        event.preventDefault();
        const isPaused = Boolean(pausedByConn[selectedConnectionId]);
        handleToggleReceivePausedForConn(selectedConnectionId, !isPaused);
        return;
      }

      if (matchesShortcut(event, SHORTCUT_BY_ID.clearMessages!, isMac)) {
        event.preventDefault();
        void handleClearMessagesForConn(selectedConnectionId);
      }
    };

    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, [
    activeViewState.messageViewMode,
    codecDialogOpen,
    connDialog,
    connectionsPanel,
    createConnection,
    focusedTabConnId,
    handleClearMessagesForConn,
    handleOpenCodecManager,
    handleToggleConnect,
    handleToggleReceivePausedForConn,
    isMac,
    paletteOpen,
    pausedByConn,
    publishPanel,
    secondaryPublishPanel,
    selectedConnection,
    selectedConnectionId,
    settingsOpen,
    shortcutsOpen,
    subDialog,
    tabsState.focusedPane,
    tabsState.openTabIds,
    tabsState.splitOpen,
    updateDialogOpen,
    updateViewStateForConn,
  ]);

  const connectionByIdMap = useMemo(() => {
    const map = new Map<number, Connection>();
    for (const c of catalog.connections) {
      map.set(c.id, c);
    }
    return map;
  }, [catalog.connections]);

  const paneSelectorOptions = useMemo(
    () =>
      catalog.connections.map((c) => ({
        value: String(c.id),
        label: c.name,
      })),
    [catalog.connections],
  );

  function renderWorkspacePane(slot: PaneSlot, connId: number | null) {
    const paneConn = connId !== null ? connectionByIdMap.get(connId) : undefined;
    const resolvedConnId = paneConn?.id;
    const panePublish = slot === "secondary" ? secondaryPublishPanel : publishPanel;
    const paneViewState =
      resolvedConnId !== undefined
        ? (viewStatesByConn[resolvedConnId] ?? DEFAULT_CONNECTION_VIEW_STATE)
        : DEFAULT_CONNECTION_VIEW_STATE;
    const paneSubs =
      resolvedConnId !== undefined
        ? (subsByConn[resolvedConnId] ?? emptySubscriptionCatalog)
        : emptySubscriptionCatalog;
    const paneMessages =
      resolvedConnId !== undefined ? (messagesByConn[resolvedConnId] ?? []) : [];
    const panePaused = resolvedConnId !== undefined && Boolean(pausedByConn[resolvedConnId]);
    const paneSysEntries =
      resolvedConnId !== undefined ? (sysEntriesByConn[resolvedConnId] ?? emptySysEntries) : emptySysEntries;
    const paneSysMonitoring =
      resolvedConnId !== undefined && Boolean(sysMonitorByConn[resolvedConnId]);
    const paneSysMonitorBusy =
      resolvedConnId !== undefined && Boolean(sysMonitorBusyByConn[resolvedConnId]);
    const paneSysError =
      resolvedConnId !== undefined ? (sysErrorByConn[resolvedConnId] ?? null) : null;
    const paneDraft =
      resolvedConnId !== undefined
        ? (publishDraftsByConn[resolvedConnId] ?? basePublishDraft)
        : basePublishDraft;
    const paneScheduleConfig =
      resolvedConnId !== undefined
        ? (scheduleConfigByConn[resolvedConnId] ?? DEFAULT_SCHEDULE_CONFIG)
        : DEFAULT_SCHEDULE_CONFIG;
    const paneScheduleStatus =
      resolvedConnId !== undefined
        ? (scheduledStatusByConn[resolvedConnId] ?? IDLE_SCHEDULE_STATUS)
        : IDLE_SCHEDULE_STATUS;

    const isFocused = tabsState.splitOpen && tabsState.focusedPane === slot;
    const paneStyle = tabsState.splitOpen
      ? { flex: `${slot === "primary" ? splitRatio : 1 - splitRatio} 1 0%` }
      : undefined;

    return (
      <div
        className={`workspace-pane${isFocused ? " is-focused" : ""}`}
        style={paneStyle}
        onMouseDownCapture={() => {
          if (tabsState.splitOpen && tabsState.focusedPane !== slot) {
            setTabsState((prev) => ({ ...prev, focusedPane: slot }));
          }
        }}
      >
        {tabsState.splitOpen ? (
          <div className="split-pane-header">
            <span className="split-pane-badge">
              {t("tabs.paneLabel", { index: slot === "primary" ? 1 : 2 })}
            </span>
            {paneSelectorOptions.length > 0 ? (
              <Selector
                label={t("tabs.paneSelectLabel")}
                isLabelHidden
                size="sm"
                width={180}
                options={paneSelectorOptions}
                value={resolvedConnId !== undefined ? String(resolvedConnId) : undefined}
                onChange={(val) => {
                  const id = Number(val);
                  if (Number.isFinite(id) && id > 0) {
                    setTabsState((prev) => openConnectionTab(prev, id, slot));
                  }
                }}
              />
            ) : null}
            <div className="split-pane-header-spacer" />
            <Tooltip content={t("tabs.paneClose")} placement="below">
              <Button
                label={t("tabs.paneClose")}
                icon={<X size={13} strokeWidth={1.8} aria-hidden="true" />}
                variant="ghost"
                size="sm"
                isIconOnly
                onClick={() =>
                  setTabsState((prev) =>
                    closeSplitView(prev, slot === "primary" ? "secondary" : "primary"),
                  )
                }
              />
            </Tooltip>
          </div>
        ) : null}

        <MessagePane
          key={`${slot}-${resolvedConnId ?? "empty"}`}
          connection={paneConn}
          connectionStatus={
            paneConn ? (connectionStates[paneConn.id] ?? "disconnected") : "disconnected"
          }
          onToggleConnect={() => {
            if (paneConn) void handleToggleConnect(paneConn);
          }}
          onCreateConnection={() => createConnection(0)}
          topicCatalog={paneSubs}
          topicSelection={paneViewState.topicSelection}
          onClearTopicSelection={() => {
            if (resolvedConnId !== undefined) {
              updateViewStateForConn(resolvedConnId, { topicSelection: null });
            }
          }}
          viewState={paneViewState}
          onViewStateChange={(updater) => {
            if (resolvedConnId !== undefined) {
              updateViewStateForConn(resolvedConnId, updater);
            }
          }}
          messages={paneMessages}
          onClearMessages={() => {
            if (resolvedConnId !== undefined) {
              void handleClearMessagesForConn(resolvedConnId);
            }
          }}
          isReceivePaused={panePaused}
          onToggleReceivePaused={(paused) => {
            if (resolvedConnId !== undefined) {
              handleToggleReceivePausedForConn(resolvedConnId, paused);
            }
          }}
          onFilterByTopic={
            resolvedConnId !== undefined
              ? (topic) => handleFilterByTopicForConn(resolvedConnId, slot, topic)
              : undefined
          }
          onClearRetained={
            resolvedConnId !== undefined
              ? (topic) => handleClearRetainedForConn(resolvedConnId, topic)
              : undefined
          }
          sysEntries={paneSysEntries}
          isSysMonitoring={paneSysMonitoring}
          isSysMonitorBusy={paneSysMonitorBusy}
          sysMonitorError={paneSysError}
          onToggleSysMonitor={(enabled) => {
            if (resolvedConnId !== undefined) {
              void handleToggleSysMonitor(resolvedConnId, enabled);
            }
          }}
          onClearSysEntries={() => {
            if (resolvedConnId !== undefined) {
              handleClearSysEntries(resolvedConnId);
            }
          }}
          onDismissSysError={() => {
            if (resolvedConnId !== undefined) {
              handleDismissSysError(resolvedConnId);
            }
          }}
          defaultMessageDisplay={settings.defaultMessageDisplay}
          timestampFormat={settings.timestampFormat}
          longPayloadThreshold={settings.longPayloadThreshold}
          jsonIndent={settings.jsonIndent}
          publishShortcutMode={settings.publishShortcutMode}
          codecConfig={codecConfig}
          codecVersion={codecVersion}
          onOpenCodecManager={handleOpenCodecManager}
          focusSearchSignal={
            (tabsState.splitOpen ? tabsState.focusedPane === slot : slot === "primary")
              ? focusSearchSignal
              : 0
          }
          publishOpen={!panePublish.isCollapsed}
          onTogglePublish={(open) => (open ? panePublish.expand() : panePublish.collapse())}
          publishPanel={panePublish}
          publishDraft={paneDraft}
          onPublishDraftChange={(patch) => {
            if (resolvedConnId !== undefined) {
              updatePublishDraftForConn(resolvedConnId, patch);
            }
          }}
          onClearPublish={() => {
            if (resolvedConnId !== undefined) {
              handleClearPublishForConn(resolvedConnId);
            }
          }}
          onPublish={() => {
            if (resolvedConnId !== undefined) {
              void handlePublishForConn(resolvedConnId);
            }
          }}
          onFillPublish={(topic, payload, qos, props) => {
            if (resolvedConnId !== undefined) {
              handleFillPublishForConn(resolvedConnId, slot, topic, payload, qos, props);
            }
          }}
          templateCatalog={templateCatalog}
          collapsedTemplateFolderIds={collapsedTemplateFolderIds}
          onToggleTemplateFolderExpanded={handleToggleTemplateFolderExpanded}
          onReorderTemplates={(plan) => void handleReorderTemplates(plan)}
          onSavePublishTemplate={handleSavePublishTemplate}
          onDeletePublishTemplate={handleDeletePublishTemplate}
          onBatchDeletePublishTemplates={handleBatchDeletePublishTemplates}
          onSaveTemplateFolder={handleSaveTemplateFolder}
          onDeleteTemplateFolder={handleDeleteTemplateFolder}
          onMoveTemplatesToFolder={handleMoveTemplatesToFolder}
          onExportTemplates={handleExportTemplates}
          onImportTemplates={handleImportTemplates}
          scheduleConfig={paneScheduleConfig}
          onScheduleConfigChange={(patch) => {
            if (resolvedConnId === undefined) return;
            setScheduleConfigByConn((prev) => ({
              ...prev,
              [resolvedConnId]: {
                ...(prev[resolvedConnId] ?? DEFAULT_SCHEDULE_CONFIG),
                ...patch,
              },
            }));
          }}
          scheduleStatus={paneScheduleStatus}
          onStartSchedule={() => {
            if (resolvedConnId !== undefined) {
              startScheduledPublishForConn(resolvedConnId);
            }
          }}
          onStopSchedule={() => {
            if (resolvedConnId !== undefined) {
              stopScheduledPublishForConn(resolvedConnId, t("app.scheduleStoppedManual"));
            }
          }}
          automationRules={automationRules}
          ruleHitCountById={ruleHitCountById}
          onSaveAutomationRule={handleSaveAutomationRule}
          onToggleAutomationRule={handleToggleAutomationRule}
          onDeleteAutomationRule={handleDeleteAutomationRule}
          automationLogs={
            resolvedConnId !== undefined ? (automationLogsByConn[resolvedConnId] ?? []) : []
          }
          onClearAutomationLogs={() => {
            if (resolvedConnId !== undefined) {
              setAutomationLogsByConn((prev) => ({ ...prev, [resolvedConnId]: [] }));
            }
          }}
          simConfig={
            resolvedConnId !== undefined
              ? (simConfigByConn[resolvedConnId] ?? DEFAULT_SIMULATOR_DRAFT_CONFIG)
              : DEFAULT_SIMULATOR_DRAFT_CONFIG
          }
          onSimConfigChange={(patch) => {
            if (resolvedConnId === undefined) return;
            setSimConfigByConn((prev) => ({
              ...prev,
              [resolvedConnId]: {
                ...(prev[resolvedConnId] ?? DEFAULT_SIMULATOR_DRAFT_CONFIG),
                ...patch,
              },
            }));
          }}
          simStatus={
            resolvedConnId !== undefined ? (simStatusByConn[resolvedConnId] ?? null) : null
          }
          onStartSimulator={() => {
            if (resolvedConnId !== undefined) {
              return handleStartSimulatorForConn(resolvedConnId);
            }
          }}
          onStopSimulator={() => {
            if (resolvedConnId !== undefined) {
              return handleStopSimulatorForConn(resolvedConnId);
            }
          }}
          diagnosticEvents={
            resolvedConnId !== undefined ? (diagnosticsByConn[resolvedConnId] ?? []) : []
          }
          onClearDiagnostics={() => {
            if (resolvedConnId === undefined) return;
            setDiagnosticsByConn((prev) => ({ ...prev, [resolvedConnId]: [] }));
            if (hasRuntime) {
              void MQTT.clearDiagnostics(resolvedConnId);
            }
          }}
        />
      </div>
    );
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

        <div className="titlebar-center">
          <button
            type="button"
            className="titlebar-command-trigger"
            aria-label={t("palette.title")}
            onClick={() => setPaletteOpen(true)}
          >
            <Search size={12} strokeWidth={1.85} aria-hidden="true" />
            <span className="titlebar-command-text">{t("palette.triggerPlaceholder")}</span>
            <span className="titlebar-command-kbds">
              {formatShortcutTokens(SHORTCUT_BY_ID.palette!, isMac).map((tok, i) => (
                <kbd key={i} className="titlebar-kbd">
                  {tok}
                </kbd>
              ))}
            </span>
          </button>
        </div>

        <div className="titlebar-right">
          <Tooltip content={t("shortcuts.tooltip")} placement="below">
            <button
              type="button"
              className="titlebar-action-btn"
              aria-label={t("shortcuts.title")}
              onClick={() => setShortcutsOpen(true)}
            >
              <Keyboard size={14} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </Tooltip>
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
                      setTabsState((prev) => openConnectionTab(prev, node.item.id));
                      setSelection({ kind: "entry", id: node.item.id });
                      if (topicsPanel.isCollapsed) {
                        topicsPanel.expand();
                      }
                    }}
                    onToggleConnect={(conn) => void handleToggleConnect(conn)}
                    onOpenInSplit={(conn) => {
                      setTabsState((prev) => openSplitView(prev, conn.id));
                      setSelection({ kind: "entry", id: conn.id });
                      if (topicsPanel.isCollapsed) {
                        topicsPanel.expand();
                      }
                    }}
                    onEdit={openConnEdit}
                    onDelete={(node) => {
                      if (connStatus === "ready") setConnDialog({ mode: "delete", node });
                    }}
                    onCreateFolder={createConnFolder}
                    onCreateConnection={createConnection}
                    onCopyBrokerUrl={(conn) => handleCopyText(conn.brokerUrl, t("connections.brokerUrlLabel"))}
                    appVersion={appVersion}
                    updateInfo={updateInfo}
                    checkingUpdate={checkingUpdate}
                    onCheckUpdate={() => void handleCheckForUpdates(false)}
                    onOpenUpdateDialog={() => setUpdateDialogOpen(true)}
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
                    {updateInfo?.available ? (
                      <Tooltip
                        content={t("update.availableTooltip", { version: updateInfo.latestVersion })}
                        placement="end"
                      >
                        <Button
                          label={t("update.newVersionBtn")}
                          icon={<ArrowUpCircle size={14} strokeWidth={1.8} aria-hidden="true" />}
                          variant="ghost"
                          size="sm"
                          isIconOnly
                          className="collapsed-rail-update-btn"
                          onClick={() => setUpdateDialogOpen(true)}
                        />
                      </Tooltip>
                    ) : null}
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
                          onExpandAllFolders={() =>
                            updateActiveViewState({ collapsedTopicFolderIds: [] })
                          }
                          onCollapseAllFolders={() =>
                            updateActiveViewState({
                              collapsedTopicFolderIds: topicCatalog.folders.map((f) => f.id),
                            })
                          }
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
                    {tabsState.openTabIds.length > 0 || catalog.connections.length > 0 ? (
                      <SessionTabBar
                        connections={catalog.connections}
                        openTabIds={tabsState.openTabIds}
                        primaryTabId={tabsState.primaryTabId}
                        secondaryTabId={tabsState.secondaryTabId}
                        splitOpen={tabsState.splitOpen}
                        splitOrientation={tabsState.splitOrientation}
                        focusedPane={tabsState.focusedPane}
                        connectionStates={connectionStates}
                        scheduledConnIds={scheduledConnIds}
                        onSelectTab={(connId) =>
                          setTabsState((prev) => selectTabFromBar(prev, connId))
                        }
                        onCloseTab={(connId) =>
                          setTabsState((prev) => closeConnectionTab(prev, connId))
                        }
                        onCloseOtherTabs={(connId) =>
                          setTabsState((prev) => closeOtherTabs(prev, connId))
                        }
                        onCloseAllTabs={() => setTabsState((prev) => closeAllTabs(prev))}
                        onOpenInSplit={(connId) =>
                          setTabsState((prev) => openSplitView(prev, connId))
                        }
                        onToggleSplit={() =>
                          setTabsState((prev) =>
                            prev.splitOpen ? closeSplitView(prev) : openSplitView(prev),
                          )
                        }
                        onToggleSplitOrientation={() =>
                          setTabsState((prev) => toggleSplitOrientation(prev))
                        }
                        onSwapPanes={() => setTabsState((prev) => swapSplitPanes(prev))}
                      />
                    ) : null}

                    <div
                      ref={panesContainerRef}
                      className={`workbench-panes-container${
                        tabsState.splitOpen ? ` is-split is-${tabsState.splitOrientation}` : ""
                      }`}
                    >
                      {renderWorkspacePane("primary", tabsState.primaryTabId)}
                      {tabsState.splitOpen ? (
                        <>
                          <div
                            role="separator"
                            aria-orientation={
                              tabsState.splitOrientation === "vertical" ? "horizontal" : "vertical"
                            }
                            aria-label={t("tabs.resizeSplitHandle")}
                            className={`split-divider is-${tabsState.splitOrientation}`}
                            onPointerDown={handleSplitDividerPointerDown}
                            onDoubleClick={() => setSplitRatio(0.5)}
                          />
                          {renderWorkspacePane("secondary", tabsState.secondaryTabId)}
                        </>
                      ) : null}
                    </div>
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
            defaultClientIdPrefix={settings.defaultClientIdPrefix}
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
            protocolVersion={selectedConnection?.protocolVersion}
            onSubmit={commitSubscription}
            onClose={() => setSubDialog(null)}
          />
        </Suspense>
      ) : null}

      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsDialog
            settings={settings}
            appVersion={appVersion}
            updateInfo={updateInfo}
            checkingUpdate={checkingUpdate}
            connections={catalog.connections}
            onCheckUpdate={() => void handleCheckForUpdates(false)}
            onOpenUpdateDialog={() => {
              setSettingsOpen(false);
              setUpdateDialogOpen(true);
            }}
            onResetSettings={() => {
              onSettingsChange(DEFAULT_SETTINGS);
            }}
            onSettingsChange={onSettingsChange}
            onExportPreview={handlePreviewExport}
            onImportPreview={handlePreviewImport}
            onMessagesPruned={(prunedConnId) => {
              setMessagesByConn((prev) => {
                if (prunedConnId > 0) {
                  const next = { ...prev };
                  delete next[prunedConnId];
                  return next;
                }
                return {};
              });
              setMessageRefreshSeq((v) => v + 1);
            }}
            getClientBackupData={() =>
              JSON.stringify({
                settings,
                automationRules,
                payloadCodecs: codecConfig,
              })
            }
            onRestoreClientData={(rawClientJSON, mode) => {
              if (mode === "replace") {
                for (const timerId of pendingReplyTimersRef.current) window.clearTimeout(timerId);
                pendingReplyTimersRef.current.clear();
                lastRuleTriggerMsRef.current.clear();
                automationSeqByRuleRef.current.clear();
                setRuleHitCountById({});
                setAutomationLogsByConn({});
              }
              let hasRules = false;
              try {
                const parsed = JSON.parse(rawClientJSON || "{}") as {
                  settings?: Partial<AppSettings>;
                  automationRules?: unknown;
                  payloadCodecs?: unknown;
                };
                if (parsed.settings && typeof parsed.settings === "object") {
                  onSettingsChange(parsed.settings);
                }
                if (Array.isArray(parsed.automationRules)) {
                  hasRules = true;
                  const restored = sanitizeAutomationRules(parsed.automationRules);
                  setAutomationRules((current) =>
                    mode === "merge" ? mergeRestoredAutomationRules(current, restored) : restored,
                  );
                }
                if (parsed.payloadCodecs && typeof parsed.payloadCodecs === "object") {
                  handleCodecConfigChange(sanitizePayloadCodecConfig(parsed.payloadCodecs));
                }
              } catch {
                // Ignore malformed client preferences section inside backup
              }
              if (mode === "replace" && !hasRules) {
                // Scoped rules from the replaced workspace must not inherit reused IDs.
                setAutomationRules((current) => current.filter((rule) => rule.connectionId === null));
              }
            }}
            onWorkspaceImported={() => {
              refreshConnections();
              refreshSubscriptions();
              setTemplateRevision((v) => v + 1);
            }}
            onClose={() => setSettingsOpen(false)}
          />
        </Suspense>
      ) : null}

      {updateDialogOpen && updateInfo ? (
        <Suspense fallback={null}>
          <UpdateDialog
            updateInfo={updateInfo}
            appIconColor={settings.appIconColor}
            installing={updateInstalling}
            progress={updateProgress}
            onInstall={() => void handleInstallUpdate()}
            onOpenReleasePage={() => void handleOpenUpdateURL(updateInfo.releaseUrl)}
            onClose={() => setUpdateDialogOpen(false)}
          />
        </Suspense>
      ) : null}

      {codecDialogOpen ? (
        <Suspense fallback={null}>
          <CodecManagerDialog
            config={codecConfig}
            connections={catalog.connections}
            activeConnectionId={selectedConnectionId}
            initialTab={codecDialogTab}
            onChange={handleCodecConfigChange}
            onClose={() => setCodecDialogOpen(false)}
          />
        </Suspense>
      ) : null}

      {paletteOpen ? (
        <Suspense fallback={null}>
          <CommandPaletteDialog
            items={paletteItems}
            recentIds={recentCommandIds}
            onExecuted={(item) =>
              setRecentCommandIds((prev) => recordRecentCommandId(item.id, prev))
            }
            onClose={() => setPaletteOpen(false)}
          />
        </Suspense>
      ) : null}

      {shortcutsOpen ? (
        <Suspense fallback={null}>
          <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
