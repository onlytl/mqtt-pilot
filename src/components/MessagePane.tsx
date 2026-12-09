import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { ContextMenu, type ContextMenuOption } from "@astryxdesign/core/ContextMenu";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { ResizeHandle, type ResizableRegion } from "@astryxdesign/core/Resizable";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  Activity,
  ArrowUp,
  Binary,
  Bot,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Copy,
  Download,
  FileText,
  Folder,
  GitCompareArrows,
  Hash,
  Layers,
  LineChart,
  MessageSquare,
  Network,
  Pause,
  Pin,
  Play,
  Radio,
  Search,
  Send,
  Stethoscope,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  type PayloadCodecConfig,
} from "../lib/codecs/codecRegistry";
import { DEFAULT_TIME_RANGE, type ConnectionViewState } from "../lib/connectionViewState";
import { useI18n } from "../lib/i18n";
import {
  buildMessageExportFilename,
  saveTextFileWithPicker,
  serializeMessagesToCsv,
  serializeMessagesToJson,
} from "../lib/messageExport";
import {
  compileMessageQuery,
  formatDateTimeLocalValue,
  matchesTimeRange,
  parseDateTimeLocalValue,
} from "../lib/messageQuery";
import {
  collectFolderSubscriptions,
  formatBrokerEndpoint,
  formatTimestamp,
  getFolderPath,
  matchesTopicFilter,
} from "../lib/mqttTopic";
import type {
  DefaultMessageDisplay,
  PublishShortcutMode,
  TimestampFormat,
} from "../lib/settings";
import type {
  AutomationLogEntry,
  AutomationRule,
  SimulatorDraftConfig,
} from "../lib/automationRules";
import { useAppToast } from "../lib/toast";
import { normalizeTopicColor, resolveMessageTopicColor } from "../lib/topicColors";
import type { TreeReorderPlan } from "../lib/treeOrder";
import type {
  ConnectionDiagnosticEvent,
  ConnectionStatus,
  MessageDirectionFilter,
  MessageSearchMode,
  MessageTimeRangePreset,
  MqttMessage,
  MqttMessageProperties,
  PayloadFormat,
  PublishDraft,
  PublishTemplateSaveInput,
  ScheduledPublishConfig,
  ScheduledPublishStatus,
} from "../lib/types";
import type {
  Connection,
  PublishTemplate,
  SimulatorStatus,
  SubscriptionCatalog,
  TemplateCatalog,
  TemplateFolder,
} from "../mygo";
import type { ExplorerSelection } from "./ExplorerTree";
import { AutomationPanel } from "./AutomationPanel";
import { BrokerSysPanel } from "./BrokerSysPanel";
import type { CodecDialogTab } from "./CodecManagerDialog";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import { formatMessageForCopy, MessageCard } from "./MessageCard";
import { MessageChartPanel } from "./MessageChartPanel";
import { PublishPanel } from "./PublishPanel";
import { TopicTreeView } from "./TopicTreeView";
import { VirtualMessageList } from "./VirtualMessageList";
import type { BrokerSysEntry } from "../lib/brokerSys";

interface MessagePaneProps {
  connection?: Connection;
  connectionStatus: ConnectionStatus;
  onToggleConnect: () => void;
  onCreateConnection: () => void;
  topicCatalog: SubscriptionCatalog;
  topicSelection: ExplorerSelection | null;
  onClearTopicSelection: () => void;
  viewState: ConnectionViewState;
  onViewStateChange: (
    updater:
      | Partial<ConnectionViewState>
      | ((prev: ConnectionViewState) => ConnectionViewState),
  ) => void;
  messages: MqttMessage[];
  onClearMessages: () => void;
  isReceivePaused: boolean;
  onToggleReceivePaused: (paused: boolean) => void;
  onFilterByTopic?: (topic: string) => boolean;
  onClearRetained?: (topic: string) => void | Promise<void>;
  sysEntries: ReadonlyMap<string, BrokerSysEntry>;
  isSysMonitoring: boolean;
  isSysMonitorBusy: boolean;
  sysMonitorError: string | null;
  onToggleSysMonitor: (enabled: boolean) => void;
  onClearSysEntries: () => void;
  onDismissSysError: () => void;
  defaultMessageDisplay: DefaultMessageDisplay;
  timestampFormat?: TimestampFormat;
  longPayloadThreshold?: number;
  jsonIndent?: 2 | 4;
  publishShortcutMode?: PublishShortcutMode;
  publishOpen: boolean;
  onTogglePublish: (open: boolean) => void;
  publishPanel: ResizableRegion;
  publishDraft: PublishDraft;
  onPublishDraftChange: (patch: Partial<PublishDraft>) => void;
  onClearPublish: () => void;
  onPublish: () => void;
  onFillPublish: (
    topic: string,
    payload: string,
    qos: 0 | 1 | 2,
    properties?: MqttMessageProperties,
  ) => void;
  templateCatalog: TemplateCatalog;
  collapsedTemplateFolderIds: readonly number[];
  onToggleTemplateFolderExpanded: (folderId: number, expanded: boolean) => void;
  onReorderTemplates: (plan: TreeReorderPlan) => void;
  onSavePublishTemplate: (input: PublishTemplateSaveInput) => Promise<PublishTemplate | undefined>;
  onDeletePublishTemplate: (tpl: PublishTemplate) => void | Promise<void>;
  onBatchDeletePublishTemplates: (templateIds: number[]) => Promise<void>;
  onSaveTemplateFolder: (folder: {
    id?: number;
    parentId: number;
    name: string;
  }) => Promise<TemplateFolder>;
  onDeleteTemplateFolder: (folder: TemplateFolder) => Promise<void>;
  onMoveTemplatesToFolder: (templateIds: number[], targetFolderId: number) => Promise<void>;
  onExportTemplates: (templateIds: number[]) => Promise<void>;
  onImportTemplates: (targetFolderId: number, rawJSON: string) => Promise<void>;
  scheduleConfig: ScheduledPublishConfig;
  onScheduleConfigChange: (patch: Partial<ScheduledPublishConfig>) => void;
  scheduleStatus: ScheduledPublishStatus;
  onStartSchedule: () => void;
  onStopSchedule: () => void;
  automationRules: readonly AutomationRule[];
  ruleHitCountById: Record<string, number>;
  onSaveAutomationRule: (rule: Omit<AutomationRule, "id"> & { id?: string }) => void;
  onToggleAutomationRule: (ruleId: string, enabled: boolean) => void;
  onDeleteAutomationRule: (ruleId: string) => void;
  automationLogs: readonly AutomationLogEntry[];
  onClearAutomationLogs: () => void;
  simConfig: SimulatorDraftConfig;
  onSimConfigChange: (patch: Partial<SimulatorDraftConfig>) => void;
  simStatus: SimulatorStatus | null;
  onStartSimulator: () => void | Promise<void>;
  onStopSimulator: () => void | Promise<void>;
  codecConfig?: PayloadCodecConfig;
  codecVersion?: number;
  onOpenCodecManager?: (tab?: CodecDialogTab) => void;
  focusSearchSignal?: number;
  diagnosticEvents?: ConnectionDiagnosticEvent[];
  onClearDiagnostics?: () => void;
}

export function MessagePane({
  connection,
  connectionStatus,
  onToggleConnect,
  onCreateConnection,
  topicCatalog,
  topicSelection,
  onClearTopicSelection,
  viewState,
  onViewStateChange,
  messages,
  onClearMessages,
  isReceivePaused,
  onToggleReceivePaused,
  onFilterByTopic,
  onClearRetained,
  sysEntries,
  isSysMonitoring,
  isSysMonitorBusy,
  sysMonitorError,
  onToggleSysMonitor,
  onClearSysEntries,
  onDismissSysError,
  defaultMessageDisplay,
  timestampFormat = "full",
  longPayloadThreshold = 12000,
  jsonIndent = 2,
  publishShortcutMode = "ctrlEnter",
  publishOpen,
  onTogglePublish,
  publishPanel,
  publishDraft,
  onPublishDraftChange,
  onClearPublish,
  onPublish,
  onFillPublish,
  templateCatalog,
  collapsedTemplateFolderIds,
  onToggleTemplateFolderExpanded,
  onReorderTemplates,
  onSavePublishTemplate,
  onDeletePublishTemplate,
  onBatchDeletePublishTemplates,
  onSaveTemplateFolder,
  onDeleteTemplateFolder,
  onMoveTemplatesToFolder,
  onExportTemplates,
  onImportTemplates,
  scheduleConfig,
  onScheduleConfigChange,
  scheduleStatus,
  onStartSchedule,
  onStopSchedule,
  automationRules,
  ruleHitCountById,
  onSaveAutomationRule,
  onToggleAutomationRule,
  onDeleteAutomationRule,
  automationLogs,
  onClearAutomationLogs,
  simConfig,
  onSimConfigChange,
  simStatus,
  onStartSimulator,
  onStopSimulator,
  codecConfig,
  codecVersion = 0,
  onOpenCodecManager,
  focusSearchSignal = 0,
  diagnosticEvents = [],
  onClearDiagnostics,
}: MessagePaneProps) {
  const { t, locale } = useI18n();
  const showToast = useAppToast();

  const payloadFormatOptions = useMemo<{ value: PayloadFormat; label: string }[]>(
    () => [
      { value: "auto", label: t("messages.payloadFormatAuto") },
      { value: "json", label: "JSON" },
      { value: "plaintext", label: "Plaintext" },
      { value: "base64", label: "Base64" },
      { value: "hex", label: "Hex" },
      { value: "protobuf", label: "Protobuf" },
      { value: "msgpack", label: "MessagePack" },
      { value: "cbor", label: "CBOR" },
      { value: "sparkplug_b", label: "Sparkplug B" },
    ],
    [t],
  );

  const activeCodecBindingsCount = useMemo(() => {
    if (!codecConfig) return 0;
    const cid = connection?.id;
    return codecConfig.bindings.filter(
      (b) => b.enabled && (b.connectionId === null || (cid !== undefined && b.connectionId === cid)),
    ).length;
  }, [codecConfig, connection?.id]);

  const searchModeOptions = useMemo<{ value: MessageSearchMode; label: string }[]>(
    () => [
      { value: "text", label: t("messages.searchModeText") },
      { value: "regex", label: t("messages.searchModeRegex") },
      { value: "jsonpath", label: t("messages.searchModeJsonPath") },
    ],
    [t],
  );

  const timeRangeOptions = useMemo<{ value: MessageTimeRangePreset; label: string }[]>(
    () => [
      { value: "all", label: t("messages.timeAll") },
      { value: "5m", label: t("messages.time5m") },
      { value: "15m", label: t("messages.time15m") },
      { value: "1h", label: t("messages.time1h") },
      { value: "24h", label: t("messages.time24h") },
      { value: "custom", label: t("messages.timeCustom") },
    ],
    [t],
  );

  const searchPlaceholderMap = useMemo<Record<MessageSearchMode, string>>(
    () => ({
      text: t("messages.searchPlaceholderText"),
      regex: t("messages.searchPlaceholderRegex"),
      jsonpath: t("messages.searchPlaceholderJsonPath"),
    }),
    [t],
  );
  const search = viewState.messageSearch;
  const searchMode = viewState.searchMode;
  const timeRange = viewState.timeRange;
  const deferredSearch = useDeferredValue(search);
  const directionFilter = viewState.directionFilter;
  const payloadFormat = viewState.payloadFormat;
  const messageViewMode = viewState.messageViewMode ?? "stream";
  const defaultCollapsed = viewState.defaultCollapsed ?? defaultMessageDisplay === "collapsed";
  const collapseOverrides = viewState.collapseOverrides;
  const expandedLongIds = viewState.expandedLongIds;

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focusSearchSignal) return;
    const input = searchBoxRef.current?.querySelector<HTMLInputElement>("input");
    if (input) {
      input.focus();
      input.select();
    }
  }, [focusSearchSignal]);
  const [isScrolledAway, setIsScrolledAway] = useState(false);
  const [scrollToTopSignal, setScrollToTopSignal] = useState(0);
  const [diffOpenIds, setDiffOpenIds] = useState<Record<string, boolean>>({});
  const [pinnedBaselineId, setPinnedBaselineId] = useState<string | null>(null);
  const [chartOpen, setChartOpen] = useState(false);
  const [chartExpanded, setChartExpanded] = useState(false);
  const [chartTopic, setChartTopic] = useState<string | null>(null);
  const [sysPanelOpen, setSysPanelOpen] = useState(false);
  const [sysPanelExpanded, setSysPanelExpanded] = useState(false);
  const [automationOpen, setAutomationOpen] = useState(false);
  const [automationExpanded, setAutomationExpanded] = useState(false);
  const [diagPanelOpen, setDiagPanelOpen] = useState(false);
  const [diagPanelExpanded, setDiagPanelExpanded] = useState(false);
  const [clockTick, setClockTick] = useState(0);
  const [streamMenuTarget, setStreamMenuTarget] = useState<{
    messageId: string | null;
    selectedText: string;
  }>({ messageId: null, selectedText: "" });

  // Periodically advance the relative time window reference when a preset range is active.
  useEffect(() => {
    if (timeRange.preset === "all" || timeRange.preset === "custom") return;
    const id = window.setInterval(() => setClockTick((v) => v + 1), 30_000);
    return () => window.clearInterval(id);
  }, [timeRange.preset]);

  // Sync only when the user explicitly changes the global default message display setting.
  const prevDefaultDisplayRef = useRef(defaultMessageDisplay);
  useEffect(() => {
    if (prevDefaultDisplayRef.current === defaultMessageDisplay) return;
    prevDefaultDisplayRef.current = defaultMessageDisplay;
    onViewStateChange({
      defaultCollapsed: defaultMessageDisplay === "collapsed",
      collapseOverrides: {},
    });
  }, [defaultMessageDisplay, onViewStateChange]);

  // Reset transient UI state when switching connections while preserving remembered view state.
  useEffect(() => {
    setIsScrolledAway(false);
    setDiffOpenIds({});
    setPinnedBaselineId(null);
    setChartOpen(false);
    setChartExpanded(false);
    setChartTopic(null);
    setSysPanelOpen(false);
    setSysPanelExpanded(false);
    setAutomationOpen(false);
    setAutomationExpanded(false);
    setDiagPanelOpen(false);
    setDiagPanelExpanded(false);
  }, [connection?.id]);

  const handleToggleChartPanel = useCallback((open: boolean) => {
    setChartOpen(open);
    if (open) {
      setSysPanelOpen(false);
      setSysPanelExpanded(false);
      setAutomationOpen(false);
      setAutomationExpanded(false);
      setDiagPanelOpen(false);
      setDiagPanelExpanded(false);
    } else {
      setChartExpanded(false);
    }
  }, []);

  const handleToggleSysPanel = useCallback((open: boolean) => {
    setSysPanelOpen(open);
    if (open) {
      setChartOpen(false);
      setChartExpanded(false);
      setAutomationOpen(false);
      setAutomationExpanded(false);
      setDiagPanelOpen(false);
      setDiagPanelExpanded(false);
    } else {
      setSysPanelExpanded(false);
    }
  }, []);

  const handleToggleAutomationPanel = useCallback((open: boolean) => {
    setAutomationOpen(open);
    if (open) {
      setChartOpen(false);
      setChartExpanded(false);
      setSysPanelOpen(false);
      setSysPanelExpanded(false);
      setDiagPanelOpen(false);
      setDiagPanelExpanded(false);
    } else {
      setAutomationExpanded(false);
    }
  }, []);

  const handleToggleDiagPanel = useCallback((open: boolean) => {
    setDiagPanelOpen(open);
    if (open) {
      setChartOpen(false);
      setChartExpanded(false);
      setSysPanelOpen(false);
      setSysPanelExpanded(false);
      setAutomationOpen(false);
      setAutomationExpanded(false);
    } else {
      setDiagPanelExpanded(false);
    }
  }, []);

  const diagErrorCount = useMemo(
    () =>
      diagnosticEvents.filter(
        (ev) => ev.level === "error" || ev.stage === "error",
      ).length,
    [diagnosticEvents],
  );

  const activeConnectionRulesCount = useMemo(() => {
    if (!connection) return 0;
    return automationRules.filter(
      (r) => r.enabled && (r.connectionId === null || r.connectionId === connection.id),
    ).length;
  }, [automationRules, connection]);

  const activeSubscription = useMemo(() => {
    if (topicSelection?.kind !== "entry") return undefined;
    return topicCatalog.subscriptions.find((s) => s.id === topicSelection.id);
  }, [topicCatalog.subscriptions, topicSelection]);

  // Clear manual chart topic override when switching to a scoped subscription/folder.
  useEffect(() => {
    setChartTopic(null);
  }, [topicSelection]);

  const activeFolder = useMemo(() => {
    if (topicSelection?.kind !== "folder") return undefined;
    return topicCatalog.folders.find((f) => f.id === topicSelection.id);
  }, [topicCatalog.folders, topicSelection]);

  const activeFolderSubs = useMemo(() => {
    if (!activeFolder) return [];
    return collectFolderSubscriptions(activeFolder.id, topicCatalog.folders, topicCatalog.subscriptions);
  }, [activeFolder, topicCatalog.folders, topicCatalog.subscriptions]);

  const folderBreadcrumb = useMemo(() => {
    if (!activeFolder) return "";
    return getFolderPath(activeFolder.id, topicCatalog.folders).join(" / ");
  }, [activeFolder, topicCatalog.folders]);

  const scopedMessages = useMemo(() => {
    return messages.filter((msg) => {
      if (activeSubscription) {
        return matchesTopicFilter(msg.topic, activeSubscription.topicFilter);
      }
      if (activeFolder) {
        if (activeFolderSubs.length === 0) return false;
        return activeFolderSubs.some((sub) => matchesTopicFilter(msg.topic, sub.topicFilter));
      }
      return true;
    });
  }, [messages, activeSubscription, activeFolder, activeFolderSubs]);

  const filterNowMs = useMemo(() => Date.now(), [messages, timeRange, clockTick]);

  const timeFilteredMessages = useMemo(() => {
    if (timeRange.preset === "all") return scopedMessages;
    return scopedMessages.filter((msg) =>
      matchesTimeRange(msg.timestampMs, timeRange, filterNowMs),
    );
  }, [scopedMessages, timeRange, filterNowMs]);

  const directionCounts = useMemo(() => {
    let received = 0;
    let published = 0;
    for (const msg of timeFilteredMessages) {
      if (msg.direction === "received") received += 1;
      else published += 1;
    }
    return { all: timeFilteredMessages.length, received, published };
  }, [timeFilteredMessages]);

  const compiledQuery = useMemo(
    () => compileMessageQuery(deferredSearch, searchMode, locale),
    [deferredSearch, locale, searchMode],
  );

  const filteredMessages = useMemo(() => {
    return timeFilteredMessages.filter((msg) => {
      if (directionFilter !== "all" && msg.direction !== directionFilter) {
        return false;
      }
      if (compiledQuery.isActive && compiledQuery.ok) {
        return compiledQuery.match(msg);
      }
      return true;
    });
  }, [timeFilteredMessages, directionFilter, compiledQuery]);

  // Precompute immediate previous frame with the same topic (messages array is newest-first).
  const previousSameTopicMap = useMemo(() => {
    const prevMap = new Map<string, MqttMessage>();
    const lastByTopic = new Map<string, MqttMessage>();
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i]!;
      const prior = lastByTopic.get(msg.topic);
      if (prior) {
        prevMap.set(msg.id, prior);
      }
      lastByTopic.set(msg.topic, msg);
    }
    return prevMap;
  }, [messages]);

  const pinnedBaselineMsg = useMemo(() => {
    if (!pinnedBaselineId) return undefined;
    return messages.find((m) => m.id === pinnedBaselineId);
  }, [messages, pinnedBaselineId]);

  const getDiffBaselineFor = useCallback(
    (msg: MqttMessage): { baseline?: MqttMessage; usingPinned: boolean } => {
      if (pinnedBaselineMsg && pinnedBaselineMsg.id !== msg.id) {
        return { baseline: pinnedBaselineMsg, usingPinned: true };
      }
      return { baseline: previousSameTopicMap.get(msg.id), usingPinned: false };
    },
    [pinnedBaselineMsg, previousSameTopicMap],
  );

  const allCollapsed =
    filteredMessages.length > 0
      ? filteredMessages.every((msg) => collapseOverrides[msg.id] ?? defaultCollapsed)
      : defaultCollapsed;

  const handleCopyPayload = useCallback(
    (id: string, content: string) => {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard.writeText(content).then(
          () => {
            setCopiedId(id);
            window.setTimeout(() => {
              setCopiedId((current) => (current === id ? null : current));
            }, 1500);
          },
          () => {
            showToast({ body: t("common.clipboardError"), type: "error", uniqueID: "clipboard-fail" });
          },
        );
      }
    },
    [showToast, t],
  );

  const handleToggleCollapseOne = useCallback(
    (id: string) => {
      onViewStateChange((prev) => {
        const currentDefault = prev.defaultCollapsed ?? defaultMessageDisplay === "collapsed";
        const current = prev.collapseOverrides[id] ?? currentDefault;
        const nextValue = !current;
        if (nextValue === currentDefault) {
          if (!(id in prev.collapseOverrides)) return prev;
          const copy = { ...prev.collapseOverrides };
          delete copy[id];
          return { ...prev, collapseOverrides: copy };
        }
        return {
          ...prev,
          collapseOverrides: { ...prev.collapseOverrides, [id]: nextValue },
        };
      });
    },
    [defaultMessageDisplay, onViewStateChange],
  );

  const handleToggleLongExpand = useCallback(
    (id: string) => {
      onViewStateChange((prev) => ({
        ...prev,
        expandedLongIds: {
          ...prev.expandedLongIds,
          [id]: !prev.expandedLongIds[id],
        },
      }));
    },
    [onViewStateChange],
  );

  const handleToggleDiff = useCallback(
    (id: string) => {
      setDiffOpenIds((prev) => {
        const nextOpen = !prev[id];
        if (nextOpen) {
          onViewStateChange((state) => {
            const curDefault = state.defaultCollapsed ?? defaultMessageDisplay === "collapsed";
            const isCurrentlyCollapsed = state.collapseOverrides[id] ?? curDefault;
            if (!isCurrentlyCollapsed) return state;
            if (curDefault === false) {
              const copy = { ...state.collapseOverrides };
              delete copy[id];
              return { ...state, collapseOverrides: copy };
            }
            return {
              ...state,
              collapseOverrides: { ...state.collapseOverrides, [id]: false },
            };
          });
        }
        return { ...prev, [id]: nextOpen };
      });
    },
    [defaultMessageDisplay, onViewStateChange],
  );

  const handleClearPinnedBaseline = useCallback(() => {
    setPinnedBaselineId(null);
  }, []);

  const handleToggleCollapseAll = useCallback(() => {
    const nextDefault = !allCollapsed;
    onViewStateChange({
      defaultCollapsed: nextDefault,
      collapseOverrides: {},
    });
  }, [allCollapsed, onViewStateChange]);

  const handleExportMessages = useCallback(
    async (format: "json" | "csv") => {
      if (filteredMessages.length === 0) return;
      const scopeLabel = activeSubscription
        ? activeSubscription.topicFilter
        : activeFolder
          ? folderBreadcrumb
          : t("topics.all");
      const content =
        format === "json"
          ? serializeMessagesToJson(filteredMessages, {
              connectionName: connection?.name,
              scopeLabel,
            })
          : serializeMessagesToCsv(filteredMessages);
      const filename = buildMessageExportFilename(connection?.name, format);
      const mimeType =
        format === "json" ? "application/json;charset=utf-8" : "text/csv;charset=utf-8";
      const fmtUpper = format.toUpperCase();
      try {
        const result = await saveTextFileWithPicker({
          title: t("messages.exportTitle", { format: fmtUpper }),
          defaultName: filename,
          extension: format,
          content,
          mimeType,
          fileDescription: t("common.fileDescription", { ext: fmtUpper }),
        });
        if (!result.saved) return;
        showToast({
          body: result.path
            ? t("messages.exportSuccessPath", {
                count: filteredMessages.length,
                path: result.path,
              })
            : t("messages.exportSuccess", {
                count: filteredMessages.length,
                format: fmtUpper,
              }),
          uniqueID: `export-msgs-${format}`,
        });
      } catch (err) {
        showToast({
          body: err instanceof Error ? err.message : t("messages.exportFailed"),
          type: "error",
          uniqueID: `export-msgs-err-${format}`,
        });
      }
    },
    [activeFolder, activeSubscription, connection?.name, filteredMessages, folderBreadcrumb, showToast, t],
  );

  function resetFilters() {
    onViewStateChange({
      messageSearch: "",
      searchMode: "text",
      timeRange: DEFAULT_TIME_RANGE,
      directionFilter: "all",
    });
    onClearTopicSelection();
  }

  const getMessageLayoutKey = useCallback(
    (msg: MqttMessage) => {
      const isCollapsed = collapseOverrides[msg.id] ?? defaultCollapsed;
      const mode = isCollapsed ? "c" : expandedLongIds[msg.id] ? "f" : "e";
      const isDiff = !isCollapsed && Boolean(diffOpenIds[msg.id]);
      const diffKey = isDiff ? `d:${getDiffBaselineFor(msg).baseline?.id ?? ""}` : "";
      return `${msg.id}|${mode}|${payloadFormat}|v${codecVersion}|${diffKey}`;
    },
    [
      codecVersion,
      collapseOverrides,
      defaultCollapsed,
      diffOpenIds,
      expandedLongIds,
      getDiffBaselineFor,
      payloadFormat,
    ],
  );

  const estimateMessageHeight = useCallback(
    (msg: MqttMessage) => {
      const isCollapsed = collapseOverrides[msg.id] ?? defaultCollapsed;
      if (isCollapsed) return 36;
      if (diffOpenIds[msg.id]) return 220;
      const estLines = Math.min(14, Math.max(2, Math.ceil(msg.payload.length / 44)));
      return 36 + 16 + Math.min(220, estLines * 18);
    },
    [collapseOverrides, defaultCollapsed, diffOpenIds],
  );

  const renderMessageItem = useCallback(
    (msg: MqttMessage) => {
      const isCollapsed = collapseOverrides[msg.id] ?? defaultCollapsed;
      const isLongExpanded = Boolean(expandedLongIds[msg.id]);
      const topicColor = resolveMessageTopicColor(msg.topic, topicCatalog.subscriptions);
      const { baseline, usingPinned } = getDiffBaselineFor(msg);
      return (
        <MessageCard
          msg={msg}
          topicColor={topicColor}
          payloadFormat={payloadFormat}
          codecConfig={codecConfig}
          codecVersion={codecVersion}
          timestampFormat={timestampFormat}
          longPayloadThreshold={longPayloadThreshold}
          jsonIndent={jsonIndent}
          isCollapsed={isCollapsed}
          isLongExpanded={isLongExpanded}
          isCopied={copiedId === msg.id}
          diffBaseline={baseline}
          isDiffPinnedBaseline={pinnedBaselineMsg?.id === msg.id}
          isDiffUsingPinned={usingPinned}
          isDiffOpen={Boolean(diffOpenIds[msg.id])}
          onToggleDiff={handleToggleDiff}
          onClearPinnedBaseline={handleClearPinnedBaseline}
          onToggleCollapse={handleToggleCollapseOne}
          onToggleLongExpand={handleToggleLongExpand}
          onCopy={handleCopyPayload}
          onFillPublish={onFillPublish}
          onReplyToMessage={(responseTopic, correlationData) =>
            onFillPublish(
              responseTopic,
              "",
              0,
              correlationData ? { correlationData } : undefined,
            )
          }
        />
      );
    },
    [
      collapseOverrides,
      defaultCollapsed,
      expandedLongIds,
      topicCatalog.subscriptions,
      getDiffBaselineFor,
      pinnedBaselineMsg?.id,
      diffOpenIds,
      handleToggleDiff,
      handleClearPinnedBaseline,
      payloadFormat,
      codecConfig,
      codecVersion,
      timestampFormat,
      longPayloadThreshold,
      jsonIndent,
      copiedId,
      handleToggleCollapseOne,
      handleToggleLongExpand,
      handleCopyPayload,
      onFillPublish,
    ],
  );

  const hasScopeFilter = Boolean(activeSubscription || activeFolder);
  const clearActionLabel = activeSubscription
    ? t("messages.clearTopic")
    : activeFolder
      ? t("messages.clearFolder")
      : t("messages.clearAll");

  const streamMenuItems = useMemo<ContextMenuOption[]>(() => {
    const items: ContextMenuOption[] = [];
    if (streamMenuTarget.selectedText) {
      items.push({
        label: t("messages.copySelection"),
        icon: <Copy size={14} aria-hidden="true" />,
        onClick: () => {
          void navigator.clipboard?.writeText(streamMenuTarget.selectedText).then(
            () => showToast({ body: t("messages.copiedSelection"), uniqueID: "copy-sel-ok" }),
            () => showToast({ body: t("common.clipboardError"), type: "error", uniqueID: "copy-sel-err" }),
          );
        },
      });
    }

    const targetMsg = streamMenuTarget.messageId
      ? filteredMessages.find((item) => item.id === streamMenuTarget.messageId)
      : undefined;

    if (targetMsg) {
      if (items.length > 0) items.push({ type: "divider" });
      const msgCollapsed = collapseOverrides[targetMsg.id] ?? defaultCollapsed;
      const { baseline, usingPinned } = getDiffBaselineFor(targetMsg);
      const isDiffOpen = Boolean(diffOpenIds[targetMsg.id]);
      const isPinnedTarget = pinnedBaselineId === targetMsg.id;

      items.push(
        {
          label: msgCollapsed ? t("messages.expandMsg") : t("messages.collapseMsg"),
          icon: msgCollapsed ? (
            <ChevronsUpDown size={14} aria-hidden="true" />
          ) : (
            <ChevronsDownUp size={14} aria-hidden="true" />
          ),
          onClick: () => handleToggleCollapseOne(targetMsg.id),
        },
        {
          label: isDiffOpen
            ? t("diff.closeTooltip")
            : usingPinned
              ? t("diff.pinnedTooltip")
              : t("diff.previousTooltip"),
          icon: <GitCompareArrows size={14} aria-hidden="true" />,
          isDisabled: !baseline,
          onClick: () => handleToggleDiff(targetMsg.id),
        },
        {
          label: isPinnedTarget ? t("messages.unpinBaseline") : t("messages.pinBaseline"),
          icon: <Pin size={14} aria-hidden="true" />,
          onClick: () => {
            if (isPinnedTarget) {
              setPinnedBaselineId(null);
            } else {
              setPinnedBaselineId(targetMsg.id);
              showToast({
                body: t("messages.pinnedBaselineToast", {
                  time: formatTimestamp(targetMsg.timestampMs),
                }),
                uniqueID: "diff-pin-ok",
              });
            }
          },
        },
        { type: "divider" },
        {
          label: t("messages.copyPayload"),
          icon: <Copy size={14} aria-hidden="true" />,
          onClick: () =>
            handleCopyPayload(
              targetMsg.id,
              formatMessageForCopy(targetMsg, payloadFormat, codecConfig, codecVersion, jsonIndent),
            ),
        },
        {
          label: t("messages.copyTopic"),
          icon: <Hash size={14} aria-hidden="true" />,
          onClick: () => {
            void navigator.clipboard?.writeText(targetMsg.topic).then(
              () => showToast({ body: t("messages.copiedTopic"), uniqueID: "copy-msg-topic" }),
              () => showToast({ body: t("common.clipboardError"), type: "error", uniqueID: "copy-topic-err" }),
            );
          },
        },
        {
          label: t("messages.resend"),
          icon: <Send size={14} aria-hidden="true" />,
          onClick: () => onFillPublish(targetMsg.topic, targetMsg.payload, targetMsg.qos),
        },
        { type: "divider" },
        {
          label: t("messages.filterByTopic"),
          icon: <Search size={14} aria-hidden="true" />,
          onClick: () => {
            if (!onFilterByTopic?.(targetMsg.topic)) {
              onViewStateChange({ messageSearch: targetMsg.topic, searchMode: "text" });
            }
          },
        },
        {
          label: t("chart.chartThisTopic"),
          icon: <LineChart size={14} aria-hidden="true" />,
          onClick: () => {
            setChartTopic(targetMsg.topic);
            setChartOpen(true);
          },
        },
      );
      return items;
    }

    if (items.length > 0) items.push({ type: "divider" });
    items.push(
      {
        label: allCollapsed ? t("messages.expandAll") : t("messages.collapseAll"),
        icon: allCollapsed ? (
          <ChevronsUpDown size={14} aria-hidden="true" />
        ) : (
          <ChevronsDownUp size={14} aria-hidden="true" />
        ),
        isDisabled: filteredMessages.length === 0,
        onClick: handleToggleCollapseAll,
      },
      {
        label: chartOpen ? t("chart.closeAction") : t("chart.openAction"),
        icon: <LineChart size={14} aria-hidden="true" />,
        onClick: () => handleToggleChartPanel(!chartOpen),
      },
      {
        label: sysPanelOpen ? t("sys.close") : t("sys.title"),
        icon: <Activity size={14} aria-hidden="true" />,
        onClick: () => handleToggleSysPanel(!sysPanelOpen),
      },
      {
        label: t("messages.exportFiltered"),
        icon: <Download size={14} aria-hidden="true" />,
        isDisabled: filteredMessages.length === 0,
        items: [
          {
            id: "export-json",
            label: t("messages.exportJsonCount", { count: filteredMessages.length }),
            icon: <FileText size={14} aria-hidden="true" />,
            onClick: () => void handleExportMessages("json"),
          },
          {
            id: "export-csv",
            label: t("messages.exportCsvCount", { count: filteredMessages.length }),
            icon: <FileText size={14} aria-hidden="true" />,
            onClick: () => void handleExportMessages("csv"),
          },
        ],
      },
      {
        label: isReceivePaused ? t("messages.resumeReceive") : t("messages.pauseReceive"),
        icon: isReceivePaused ? (
          <Play size={14} aria-hidden="true" />
        ) : (
          <Pause size={14} aria-hidden="true" />
        ),
        onClick: () => onToggleReceivePaused(!isReceivePaused),
      },
      {
        label: publishOpen ? t("messages.hidePublish") : t("messages.openPublish"),
        icon: <Send size={14} aria-hidden="true" />,
        onClick: () => onTogglePublish(!publishOpen),
      },
      { type: "divider" },
      {
        label: clearActionLabel,
        icon: <Trash2 size={14} aria-hidden="true" />,
        variant: "destructive",
        isDisabled: scopedMessages.length === 0,
        onClick: onClearMessages,
      },
    );
    return items;
  }, [
    streamMenuTarget,
    filteredMessages,
    collapseOverrides,
    defaultCollapsed,
    getDiffBaselineFor,
    diffOpenIds,
    pinnedBaselineId,
    payloadFormat,
    allCollapsed,
    chartOpen,
    sysPanelOpen,
    isReceivePaused,
    publishOpen,
    clearActionLabel,
    scopedMessages.length,
    showToast,
    handleToggleCollapseOne,
    handleToggleDiff,
    handleToggleCollapseAll,
    handleToggleChartPanel,
    handleToggleSysPanel,
    handleExportMessages,
    handleCopyPayload,
    onFillPublish,
    onFilterByTopic,
    onViewStateChange,
    onToggleReceivePaused,
    onTogglePublish,
    onClearMessages,
    t,
  ]);

  if (!connection) {
    return (
      <main className="message-pane message-pane-empty" aria-label={t("messages.paneEmptyAria")}>
        <EmptyState
          icon={<Radio size={24} strokeWidth={1.5} aria-hidden="true" />}
          title={t("messages.emptyNoConnTitle")}
          description={t("messages.emptyNoConnDesc")}
          actions={
            <Button label={t("connections.newConnection")} variant="primary" size="sm" onClick={onCreateConnection} />
          }
        />
      </main>
    );
  }

  const isConnected = connectionStatus === "connected";
  const isConnecting = connectionStatus === "connecting";
  const brokerEndpoint = formatBrokerEndpoint(connection);

  return (
    <main className="message-pane" aria-label={t("messages.paneAria")}>
      {/* Header Row 1: Active Topic/Folder Scope & Connection Status */}
      <header className="message-header-bar">
        <div className="message-scope-info">
          {activeSubscription ? (
            <>
              {normalizeTopicColor(activeSubscription.color) ? (
                <span
                  className={`topic-color-dot is-${normalizeTopicColor(activeSubscription.color)}`}
                  aria-hidden="true"
                />
              ) : null}
              <Hash size={15} strokeWidth={1.8} className="scope-icon" aria-hidden="true" />
              <span className="scope-title scope-title-mono" title={activeSubscription.topicFilter}>
                {activeSubscription.topicFilter}
              </span>
              {activeSubscription.alias ? (
                <Badge variant="info" label={activeSubscription.alias} />
              ) : null}
              {!activeSubscription.enabled ? <Badge variant="neutral" label={t("topics.disabled")} /> : null}
              <Badge variant="neutral" label={`QoS ${activeSubscription.qos}`} />
            </>
          ) : activeFolder ? (
            <>
              <Folder size={15} strokeWidth={1.7} className="scope-icon" aria-hidden="true" />
              <span className="scope-title" title={folderBreadcrumb}>
                {folderBreadcrumb}
              </span>
              <Badge
                variant="neutral"
                label={t("messages.folderSubCount", { count: activeFolderSubs.length })}
              />
            </>
          ) : (
            <>
              <Layers size={15} strokeWidth={1.7} className="scope-icon" aria-hidden="true" />
              <span className="scope-title">{t("topics.all")}</span>
              <span className="scope-subtitle" title={`${connection.name} · ${brokerEndpoint}`}>
                {connection.name} · <code>{brokerEndpoint}</code>
              </span>
            </>
          )}

          {hasScopeFilter ? (
            <Tooltip content={t("messages.clearScopeTooltip")} placement="below">
              <Button
                label={t("messages.clearScopeLabel")}
                icon={<X size={13} strokeWidth={1.8} aria-hidden="true" />}
                variant="ghost"
                size="sm"
                isIconOnly
                onClick={onClearTopicSelection}
              />
            </Tooltip>
          ) : null}
        </div>

        <div className="message-header-actions">
          <div className="connection-status-pill" title={brokerEndpoint}>
            <StatusDot
              variant={isConnected ? "success" : isConnecting ? "warning" : "neutral"}
              label={
                isConnected
                  ? t("messages.statusConnected")
                  : isConnecting
                    ? t("messages.statusConnecting")
                    : t("messages.statusDisconnected")
              }
              isPulsing={isConnected || isConnecting}
            />
            <span>
              {isConnected
                ? t("messages.statusConnected")
                : isConnecting
                  ? t("messages.statusConnecting")
                  : t("messages.statusDisconnected")}
            </span>
            <span className="scope-proto">MQTT {connection.protocolVersion}</span>
          </div>

          <Button
            label={
              isConnected
                ? t("messages.btnDisconnect")
                : isConnecting
                  ? t("messages.btnConnecting")
                  : t("messages.btnConnect")
            }
            variant={isConnected || isConnecting ? "secondary" : "primary"}
            size="sm"
            isLoading={isConnecting}
            onClick={onToggleConnect}
          />
        </div>
      </header>

      {/* Header Row 2: Search Mode + Input, Time Range, Direction Counts, Format Dropdown, Pause/Resume, Clear, Export, Expand/Collapse All, Publish Toggle */}
      <div className="message-toolbar">
        <div className="message-toolbar-left">
          <div className="message-search-group">
            <Selector
              label={t("messages.searchModeLabel")}
              isLabelHidden
              size="sm"
              width={92}
              options={searchModeOptions}
              value={searchMode}
              onChange={(value) => {
                if (value === "text" || value === "regex" || value === "jsonpath") {
                  onViewStateChange({ searchMode: value });
                }
              }}
            />
            <div ref={searchBoxRef} className="message-search-box">
              <TextInput
                type="search"
                label={t("messages.searchInputLabel")}
                isLabelHidden
                size="sm"
                hasClear
                autoComplete="off"
                placeholder={searchPlaceholderMap[searchMode]}
                startIcon={<Search size={13} strokeWidth={1.6} aria-hidden="true" />}
                value={search}
                onChange={(value) => onViewStateChange({ messageSearch: value })}
              />
            </div>
          </div>

          <Selector
            label={t("messages.timeRangeLabel")}
            isLabelHidden
            size="sm"
            width={108}
            options={timeRangeOptions}
            value={timeRange.preset}
            onChange={(value) => {
              if (
                value === "all" ||
                value === "5m" ||
                value === "15m" ||
                value === "1h" ||
                value === "24h" ||
                value === "custom"
              ) {
                if (value === "custom") {
                  const end = timeRange.endMs ?? Date.now();
                  const start = timeRange.startMs ?? end - 30 * 60_000;
                  onViewStateChange({
                    timeRange: { preset: "custom", startMs: start, endMs: end },
                  });
                } else {
                  onViewStateChange({
                    timeRange: { preset: value, startMs: null, endMs: null },
                  });
                }
              }
            }}
          />

          <SegmentedControl
            label={t("messages.directionFilterLabel")}
            size="sm"
            value={directionFilter}
            onChange={(value) => {
              if (value === "all" || value === "received" || value === "published") {
                onViewStateChange({ directionFilter: value });
              }
            }}
          >
            <SegmentedControlItem value="all" label={t("messages.dirAll", { count: directionCounts.all })} />
            <SegmentedControlItem
              value="received"
              label={t("messages.dirReceived", { count: directionCounts.received })}
            />
            <SegmentedControlItem
              value="published"
              label={t("messages.dirPublished", { count: directionCounts.published })}
            />
          </SegmentedControl>

          <Selector
            label={t("messages.payloadFormatLabel")}
            isLabelHidden
            size="sm"
            width={124}
            options={payloadFormatOptions}
            value={payloadFormat}
            onChange={(value) => {
              if (
                value === "auto" ||
                value === "json" ||
                value === "plaintext" ||
                value === "base64" ||
                value === "hex" ||
                value === "protobuf" ||
                value === "msgpack" ||
                value === "cbor" ||
                value === "sparkplug_b"
              ) {
                onViewStateChange({ payloadFormat: value });
              }
            }}
          />

          {onOpenCodecManager ? (
            <Tooltip content={t("codecs.toolbarTooltip")} placement="below">
              <Button
                label={t("codecs.dialogTitle")}
                icon={<Binary size={14} strokeWidth={1.7} aria-hidden="true" />}
                variant={activeCodecBindingsCount > 0 ? "secondary" : "ghost"}
                size="sm"
                isIconOnly
                onClick={() => onOpenCodecManager("bindings")}
              />
            </Tooltip>
          ) : null}

          <ToggleButton
            label={isReceivePaused ? t("messages.resumeShort") : t("messages.pauseShort")}
            icon={
              isReceivePaused ? (
                <Play size={13} strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Pause size={13} strokeWidth={1.75} aria-hidden="true" />
              )
            }
            size="sm"
            isPressed={isReceivePaused}
            onPressedChange={onToggleReceivePaused}
            tooltip={isReceivePaused ? t("messages.resumeTooltip") : t("messages.pauseTooltip")}
          />

          <Tooltip content={clearActionLabel} placement="below">
            <Button
              label={clearActionLabel}
              icon={<Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              isDisabled={scopedMessages.length === 0}
              onClick={onClearMessages}
            />
          </Tooltip>
        </div>

        <div className="message-toolbar-right">
          {simStatus?.running || activeConnectionRulesCount > 0 ? (
            <Tooltip content={t("automation.toggleTooltip")} placement="below">
              <button
                type="button"
                className={`toolbar-automation-pill${simStatus?.running ? " is-sim" : ""}`}
                onClick={() => handleToggleAutomationPanel(true)}
              >
                <Bot size={12} strokeWidth={2} aria-hidden="true" />
                <span>
                  {simStatus?.running
                    ? t("automation.pillSimRunning", {
                        connected: simStatus.connectedDevices,
                        target: simStatus.targetDevices,
                      })
                    : t("automation.pillRulesActive", { count: activeConnectionRulesCount })}
                </span>
              </button>
            </Tooltip>
          ) : null}

          {scheduleStatus.running ? (
            <Tooltip content={t("messages.schedulePillTooltip")} placement="below">
              <button
                type="button"
                className="toolbar-schedule-pill"
                onClick={() => onTogglePublish(true)}
              >
                <Timer size={12} strokeWidth={2} aria-hidden="true" />
                <span>
                  {scheduleStatus.totalCount > 0
                    ? t("messages.schedulePillCount", {
                        sent: scheduleStatus.sentCount,
                        total: scheduleStatus.totalCount,
                      })
                    : t("messages.schedulePillLoop", { sent: scheduleStatus.sentCount })}
                </span>
              </button>
            </Tooltip>
          ) : null}

          <DropdownMenu
            menuWidth={196}
            placement="below"
            alignment="end"
            hasChevron={false}
            button={{
              label: t("messages.exportFiltered"),
              tooltip: t("messages.exportFilteredTooltip"),
              icon: <Download size={14} strokeWidth={1.7} aria-hidden="true" />,
              variant: "ghost",
              size: "sm",
              isIconOnly: true,
              isDisabled: filteredMessages.length === 0,
            }}
            items={[
              {
                id: "toolbar-export-json",
                label: t("messages.exportJsonCount", { count: filteredMessages.length }),
                icon: <FileText size={14} aria-hidden="true" />,
                onClick: () => void handleExportMessages("json"),
              },
              {
                id: "toolbar-export-csv",
                label: t("messages.exportCsvCount", { count: filteredMessages.length }),
                icon: <FileText size={14} aria-hidden="true" />,
                onClick: () => void handleExportMessages("csv"),
              },
            ]}
          />

          <Tooltip content={allCollapsed ? t("messages.expandAll") : t("messages.collapseAll")} placement="below">
            <Button
              label={allCollapsed ? t("messages.expandAll") : t("messages.collapseAll")}
              icon={
                allCollapsed ? (
                  <ChevronsUpDown size={14} strokeWidth={1.7} aria-hidden="true" />
                ) : (
                  <ChevronsDownUp size={14} strokeWidth={1.7} aria-hidden="true" />
                )
              }
              variant="ghost"
              size="sm"
              isIconOnly
              isDisabled={filteredMessages.length === 0 || messageViewMode === "tree"}
              onClick={handleToggleCollapseAll}
            />
          </Tooltip>

          <ToggleButton
            label={t("topicTree.title")}
            icon={<Network size={14} strokeWidth={1.7} aria-hidden="true" />}
            size="sm"
            isIconOnly
            isPressed={messageViewMode === "tree"}
            onPressedChange={(pressed) =>
              onViewStateChange({ messageViewMode: pressed ? "tree" : "stream" })
            }
            tooltip={t("topicTree.toggleTooltip")}
          />

          <ToggleButton
            label={t("automation.title")}
            icon={<Bot size={14} strokeWidth={1.7} aria-hidden="true" />}
            size="sm"
            isIconOnly
            isPressed={automationOpen}
            onPressedChange={handleToggleAutomationPanel}
            tooltip={t("automation.toggleTooltip")}
          />

          <ToggleButton
            label={t("sys.title")}
            icon={<Activity size={14} strokeWidth={1.7} aria-hidden="true" />}
            size="sm"
            isIconOnly
            isPressed={sysPanelOpen}
            onPressedChange={handleToggleSysPanel}
            tooltip={t("sys.toggleTooltip")}
          />

          <ToggleButton
            label={t("chart.title")}
            icon={<LineChart size={14} strokeWidth={1.7} aria-hidden="true" />}
            size="sm"
            isIconOnly
            isPressed={chartOpen}
            onPressedChange={handleToggleChartPanel}
            tooltip={t("chart.toggleTooltip")}
          />

          <div className="diag-toolbar-btn-wrap">
            <ToggleButton
              label={t("diag.title")}
              icon={<Stethoscope size={14} strokeWidth={1.7} aria-hidden="true" />}
              size="sm"
              isIconOnly
              isPressed={diagPanelOpen}
              onPressedChange={handleToggleDiagPanel}
              tooltip={t("diag.toolbarTooltip")}
            />
            {diagErrorCount > 0 ? <span className="diag-toolbar-error-dot" aria-hidden="true" /> : null}
          </div>

          <ToggleButton
            label={publishOpen ? t("messages.hidePublish") : t("messages.openPublish")}
            icon={<Send size={14} strokeWidth={1.7} aria-hidden="true" />}
            size="sm"
            isIconOnly
            isPressed={publishOpen}
            onPressedChange={onTogglePublish}
            tooltip={publishOpen ? t("messages.hidePublish") : t("messages.openPublish")}
          />
        </div>
      </div>

      {/* Optional Sub-toolbar: Custom Time Range, Query Error, Pinned Diff Baseline */}
      {timeRange.preset === "custom" ||
      (!compiledQuery.ok && compiledQuery.error) ||
      pinnedBaselineMsg ? (
        <div className="message-subtoolbar">
          {timeRange.preset === "custom" ? (
            <div className="time-range-bar">
              <Clock size={12} strokeWidth={1.8} className="time-range-icon" aria-hidden="true" />
              <span className="time-range-label">{t("messages.timeRangeStart")}</span>
              <input
                type="datetime-local"
                className="time-range-input"
                aria-label={t("messages.timeRangeStartAria")}
                value={formatDateTimeLocalValue(timeRange.startMs)}
                onChange={(e) =>
                  onViewStateChange({
                    timeRange: {
                      ...timeRange,
                      startMs: parseDateTimeLocalValue(e.target.value),
                    },
                  })
                }
              />
              <span className="time-range-sep">{t("messages.timeRangeTo")}</span>
              <input
                type="datetime-local"
                className="time-range-input"
                aria-label={t("messages.timeRangeEndAria")}
                value={formatDateTimeLocalValue(timeRange.endMs)}
                onChange={(e) =>
                  onViewStateChange({
                    timeRange: {
                      ...timeRange,
                      endMs: parseDateTimeLocalValue(e.target.value),
                    },
                  })
                }
              />
              <button
                type="button"
                className="subtoolbar-link-btn"
                onClick={() => onViewStateChange({ timeRange: DEFAULT_TIME_RANGE })}
              >
                {t("messages.clearTimeRange")}
              </button>
            </div>
          ) : null}

          {!compiledQuery.ok && compiledQuery.error ? (
            <div className="query-error-strip" role="status">
              <span>{t("messages.queryErrorPrefix", { error: compiledQuery.error })}</span>
            </div>
          ) : null}

          {pinnedBaselineMsg ? (
            <div className="diff-baseline-strip">
              <Pin size={12} strokeWidth={1.8} aria-hidden="true" />
              <span>
                {t("messages.pinnedBannerPrefix")} <code>{pinnedBaselineMsg.topic}</code> (
                {formatTimestamp(pinnedBaselineMsg.timestampMs)})
              </span>
              <button
                type="button"
                className="subtoolbar-link-btn"
                onClick={handleClearPinnedBaseline}
              >
                {t("messages.clearBaselineBtn")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {chartOpen ? (
        <MessageChartPanel
          messages={filteredMessages}
          selectedTopic={chartTopic}
          onSelectTopic={setChartTopic}
          isExpanded={chartExpanded}
          onToggleExpanded={() => setChartExpanded((v) => !v)}
          onClose={() => handleToggleChartPanel(false)}
        />
      ) : null}

      {sysPanelOpen ? (
        <BrokerSysPanel
          entries={sysEntries}
          isConnected={isConnected}
          isMonitoring={isSysMonitoring}
          isTogglingMonitor={isSysMonitorBusy}
          monitorError={sysMonitorError}
          isExpanded={sysPanelExpanded}
          onToggleMonitor={onToggleSysMonitor}
          onClear={onClearSysEntries}
          onDismissError={onDismissSysError}
          onToggleExpanded={() => setSysPanelExpanded((v) => !v)}
          onClose={() => handleToggleSysPanel(false)}
        />
      ) : null}

      {automationOpen ? (
        <AutomationPanel
          connectionId={connection.id}
          connectionName={connection.name}
          isExpanded={automationExpanded}
          onToggleExpanded={() => setAutomationExpanded((v) => !v)}
          onClose={() => handleToggleAutomationPanel(false)}
          rules={automationRules}
          ruleHitCountById={ruleHitCountById}
          onSaveRule={onSaveAutomationRule}
          onToggleRuleEnabled={onToggleAutomationRule}
          onDeleteRule={onDeleteAutomationRule}
          logs={automationLogs}
          onClearLogs={onClearAutomationLogs}
          templateCatalog={templateCatalog}
          simConfig={simConfig}
          onSimConfigChange={onSimConfigChange}
          simStatus={simStatus}
          onStartSimulator={onStartSimulator}
          onStopSimulator={onStopSimulator}
        />
      ) : null}

      {diagPanelOpen ? (
        <DiagnosticsPanel
          connection={{
            id: connection.id,
            name: connection.name,
            brokerUrl: connection.brokerUrl,
            port: connection.port,
            protocolVersion: connection.protocolVersion,
            clientId: connection.clientId,
            tlsEnabled: connection.tlsEnabled,
            tlsInsecureSkipVerify: connection.tlsInsecureSkipVerify,
          }}
          events={diagnosticEvents}
          isExpanded={diagPanelExpanded}
          onClear={() => onClearDiagnostics?.()}
          onToggleExpanded={() => setDiagPanelExpanded((v) => !v)}
          onClose={() => handleToggleDiagPanel(false)}
        />
      ) : null}

      {/* Middle Message Stream OR Real-Time Topic Tree */}
      {!(chartOpen && chartExpanded) &&
      !(sysPanelOpen && sysPanelExpanded) &&
      !(automationOpen && automationExpanded) &&
      !(diagPanelOpen && diagPanelExpanded) ? (
        messageViewMode === "tree" ? (
          <TopicTreeView
            messages={filteredMessages}
            payloadFormat={payloadFormat}
            codecConfig={codecConfig}
            codecVersion={codecVersion}
            timestampFormat={timestampFormat}
            jsonIndent={jsonIndent}
            isConnected={isConnected}
            onFillPublish={onFillPublish}
            onClearRetained={onClearRetained}
            onFilterInStream={(topic) => {
              onViewStateChange({ messageViewMode: "stream" });
              if (!onFilterByTopic?.(topic)) {
                onViewStateChange({
                  messageViewMode: "stream",
                  messageSearch: topic,
                  searchMode: "text",
                });
              }
            }}
            onOpenChart={(topic) => {
              setChartTopic(topic);
              setChartOpen(true);
            }}
            onCopyText={(text, label) => {
              if (typeof navigator === "undefined" || !navigator.clipboard) return;
              void navigator.clipboard.writeText(text).then(
                () => showToast({ body: t("common.copiedItem", { label }), uniqueID: "copy-ok" }),
                () => showToast({ body: t("common.clipboardError"), type: "error", uniqueID: "copy-err" }),
              );
            }}
            onOpenPublish={() => onTogglePublish(true)}
          />
        ) : (
        <div className="message-stream-context">
        <ContextMenu
          label={t("messages.contextMenuLabel")}
          className="explorer-context-menu"
          triggerAs="div"
          size="sm"
          menuWidth={184}
          items={streamMenuItems}
          onContextMenuCapture={(event) => {
            const target = event.target instanceof Element ? event.target : null;
            const cardEl = target?.closest<HTMLElement>("[data-message-id]") ?? null;
            const selectedText = window.getSelection()?.toString().trim() ?? "";
            setStreamMenuTarget({
              messageId: cardEl?.dataset.messageId ?? null,
              selectedText,
            });
          }}
        >
          {filteredMessages.length === 0 ? (
            <div className="message-stream" role="region" aria-label={t("messages.listAria")}>
              <div className="message-stream-empty">
                {messages.length === 0 ? (
                  <EmptyState
                    isCompact
                    icon={<MessageSquare size={22} strokeWidth={1.5} aria-hidden="true" />}
                    title={t("messages.emptyNoMsgTitle")}
                    description={
                      isConnected
                        ? t("messages.emptyNoMsgConnected")
                        : t("messages.emptyNoMsgDisconnected")
                    }
                    actions={
                      <Button
                        label={publishOpen ? t("messages.focusPublish") : t("messages.openPublish")}
                        variant="secondary"
                        size="sm"
                        onClick={() => onTogglePublish(true)}
                      />
                    }
                  />
                ) : activeFolder && activeFolderSubs.length === 0 ? (
                  <EmptyState
                    isCompact
                    icon={<Folder size={22} strokeWidth={1.5} aria-hidden="true" />}
                    title={t("messages.emptyFolderTitle")}
                    description={t("messages.emptyFolderDesc")}
                    actions={
                      <Button label={t("messages.viewAllTopics")} variant="secondary" size="sm" onClick={onClearTopicSelection} />
                    }
                  />
                ) : (
                  <EmptyState
                    isCompact
                    icon={<Search size={22} strokeWidth={1.5} aria-hidden="true" />}
                    title={t("messages.emptyNoMatchTitle")}
                    description={t("messages.emptyNoMatchDesc")}
                    actions={
                      <Button label={t("messages.resetFilters")} variant="secondary" size="sm" onClick={resetFilters} />
                    }
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="message-stream-wrap">
              <VirtualMessageList
                items={filteredMessages}
                getLayoutKey={getMessageLayoutKey}
                estimateHeight={estimateMessageHeight}
                renderItem={renderMessageItem}
                gap={6}
                overscan={4}
                className="message-stream"
                ariaLabel={t("messages.listAria")}
                onScrolledAwayChange={setIsScrolledAway}
                scrollToTopSignal={scrollToTopSignal}
              />
              {isScrolledAway ? (
                <button
                  type="button"
                  className="message-jump-top-btn"
                  onClick={() => setScrollToTopSignal((n) => n + 1)}
                >
                  <ArrowUp size={13} strokeWidth={2} aria-hidden="true" />
                  <span>{t("messages.jumpToLatest")}</span>
                </button>
              ) : null}
            </div>
          )}
        </ContextMenu>
        </div>
        )
      ) : null}

      {/* Bottom Collapsible & Resizable Publish Drawer */}
      {publishOpen ? (
        <>
          <ResizeHandle
            direction="vertical"
            hasDivider
            isReversed
            isAlwaysVisible={false}
            resizable={publishPanel.props}
            label={t("messages.resizePublishHandle")}
          />
          <div className="publish-drawer" style={{ height: publishPanel.size }}>
            <PublishPanel
              connectionId={connection.id}
              protocolVersion={connection.protocolVersion}
              topic={publishDraft.topic}
              payload={publishDraft.payload}
              qos={publishDraft.qos}
              retained={publishDraft.retained}
              format={publishDraft.format}
              binaryEncoding={publishDraft.binaryEncoding ?? "none"}
              protoSchemaId={publishDraft.protoSchemaId}
              protoMessageType={publishDraft.protoMessageType}
              codecConfig={codecConfig}
              properties={publishDraft.properties}
              isConnected={isConnected}
              templateCatalog={templateCatalog}
              collapsedTemplateFolderIds={collapsedTemplateFolderIds}
              onToggleTemplateFolderExpanded={onToggleTemplateFolderExpanded}
              onReorderTemplates={onReorderTemplates}
              onSaveTemplate={onSavePublishTemplate}
              onDeleteTemplate={onDeletePublishTemplate}
              onBatchDeleteTemplates={onBatchDeletePublishTemplates}
              onSaveTemplateFolder={onSaveTemplateFolder}
              onDeleteTemplateFolder={onDeleteTemplateFolder}
              onMoveTemplatesToFolder={onMoveTemplatesToFolder}
              onExportTemplates={onExportTemplates}
              onImportTemplates={onImportTemplates}
              scheduleConfig={scheduleConfig}
              onScheduleConfigChange={onScheduleConfigChange}
              scheduleStatus={scheduleStatus}
              onStartSchedule={onStartSchedule}
              onStopSchedule={onStopSchedule}
              onTopicChange={(topic) => onPublishDraftChange({ topic })}
              onPayloadChange={(payload) => onPublishDraftChange({ payload })}
              onQosChange={(qos) => onPublishDraftChange({ qos })}
              onRetainedChange={(retained) => onPublishDraftChange({ retained })}
              onFormatChange={(format) => onPublishDraftChange({ format })}
              onBinaryEncodingChange={(binaryEncoding) =>
                onPublishDraftChange({ binaryEncoding })
              }
              onProtoSelectionChange={(patch) => onPublishDraftChange(patch)}
              onOpenCodecManager={onOpenCodecManager}
              onPropertiesChange={(properties) => onPublishDraftChange({ properties })}
              publishShortcutMode={publishShortcutMode}
              jsonIndent={jsonIndent}
              onClear={onClearPublish}
              onPublish={onPublish}
            />
          </div>
        </>
      ) : null}
    </main>
  );
}
