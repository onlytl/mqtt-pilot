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
import { useToast } from "@astryxdesign/core/Toast";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  ArrowUp,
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
  MessageSquare,
  Pause,
  Pin,
  Play,
  Radio,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_TIME_RANGE, type ConnectionViewState } from "../lib/connectionViewState";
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
import type { DefaultMessageDisplay } from "../lib/settings";
import { normalizeTopicColor, resolveMessageTopicColor } from "../lib/topicColors";
import type {
  ConnectionStatus,
  MessageDirectionFilter,
  MessageSearchMode,
  MessageTimeRangePreset,
  MqttMessage,
  PayloadFormat,
  PublishDraft,
} from "../lib/types";
import type { Connection, SubscriptionCatalog } from "../mygo";
import type { ExplorerSelection } from "./ExplorerTree";
import { formatMessageForCopy, MessageCard } from "./MessageCard";
import { PublishPanel } from "./PublishPanel";
import { VirtualMessageList } from "./VirtualMessageList";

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
  defaultMessageDisplay: DefaultMessageDisplay;
  publishOpen: boolean;
  onTogglePublish: (open: boolean) => void;
  publishPanel: ResizableRegion;
  publishDraft: PublishDraft;
  onPublishDraftChange: (patch: Partial<PublishDraft>) => void;
  onClearPublish: () => void;
  onPublish: () => void;
  onFillPublish: (topic: string, payload: string, qos: 0 | 1 | 2) => void;
}

const payloadFormatOptions: { value: PayloadFormat; label: string }[] = [
  { value: "json", label: "JSON" },
  { value: "plaintext", label: "Plaintext" },
  { value: "base64", label: "Base64" },
  { value: "hex", label: "Hex" },
];

const searchModeOptions: { value: MessageSearchMode; label: string }[] = [
  { value: "text", label: "文本" },
  { value: "regex", label: "正则" },
  { value: "jsonpath", label: "JSONPath" },
];

const timeRangeOptions: { value: MessageTimeRangePreset; label: string }[] = [
  { value: "all", label: "全部时间" },
  { value: "5m", label: "近 5 分钟" },
  { value: "15m", label: "近 15 分钟" },
  { value: "1h", label: "近 1 小时" },
  { value: "24h", label: "近 24 小时" },
  { value: "custom", label: "自定义范围" },
];

const searchPlaceholderMap: Record<MessageSearchMode, string> = {
  text: "搜索主题或消息内容…",
  regex: "输入正则，例如 VW40(12|14) 或 /err/i",
  jsonpath: "JSONPath，如 $..VW4012 > 500",
};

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
  defaultMessageDisplay,
  publishOpen,
  onTogglePublish,
  publishPanel,
  publishDraft,
  onPublishDraftChange,
  onClearPublish,
  onPublish,
  onFillPublish,
}: MessagePaneProps) {
  const showToast = useToast();
  const search = viewState.messageSearch;
  const searchMode = viewState.searchMode;
  const timeRange = viewState.timeRange;
  const deferredSearch = useDeferredValue(search);
  const directionFilter = viewState.directionFilter;
  const payloadFormat = viewState.payloadFormat;
  const defaultCollapsed = viewState.defaultCollapsed ?? defaultMessageDisplay === "collapsed";
  const collapseOverrides = viewState.collapseOverrides;
  const expandedLongIds = viewState.expandedLongIds;

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isScrolledAway, setIsScrolledAway] = useState(false);
  const [scrollToTopSignal, setScrollToTopSignal] = useState(0);
  const [diffOpenIds, setDiffOpenIds] = useState<Record<string, boolean>>({});
  const [pinnedBaselineId, setPinnedBaselineId] = useState<string | null>(null);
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
  }, [connection?.id]);

  const activeSubscription = useMemo(() => {
    if (topicSelection?.kind !== "entry") return undefined;
    return topicCatalog.subscriptions.find((s) => s.id === topicSelection.id);
  }, [topicCatalog.subscriptions, topicSelection]);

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
    () => compileMessageQuery(deferredSearch, searchMode),
    [deferredSearch, searchMode],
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
            showToast({ body: "无法访问剪贴板", type: "error", uniqueID: "clipboard-fail" });
          },
        );
      }
    },
    [showToast],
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
          : "全部主题";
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
      try {
        const result = await saveTextFileWithPicker({
          title: `导出筛选消息 (${format.toUpperCase()})`,
          defaultName: filename,
          extension: format,
          content,
          mimeType,
        });
        if (!result.saved) return;
        showToast({
          body: result.path
            ? `已导出 ${filteredMessages.length} 条消息至 ${result.path}`
            : `已导出 ${filteredMessages.length} 条筛选消息 (${format.toUpperCase()})`,
          uniqueID: `export-msgs-${format}`,
        });
      } catch (err) {
        showToast({
          body: err instanceof Error ? err.message : "导出消息失败",
          type: "error",
          uniqueID: `export-msgs-err-${format}`,
        });
      }
    },
    [activeFolder, activeSubscription, connection?.name, filteredMessages, folderBreadcrumb, showToast],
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
      return `${msg.id}|${mode}|${payloadFormat}|${diffKey}`;
    },
    [collapseOverrides, defaultCollapsed, diffOpenIds, expandedLongIds, getDiffBaselineFor, payloadFormat],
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
      copiedId,
      handleToggleCollapseOne,
      handleToggleLongExpand,
      handleCopyPayload,
      onFillPublish,
    ],
  );

  const hasScopeFilter = Boolean(activeSubscription || activeFolder);
  const clearActionLabel = activeSubscription
    ? "清空当前主题消息"
    : activeFolder
      ? "清空当前目录消息"
      : "清空全部消息";

  const streamMenuItems = useMemo<ContextMenuOption[]>(() => {
    const items: ContextMenuOption[] = [];
    if (streamMenuTarget.selectedText) {
      items.push({
        label: "复制选中文本",
        icon: <Copy size={14} aria-hidden="true" />,
        onClick: () => {
          void navigator.clipboard?.writeText(streamMenuTarget.selectedText).then(
            () => showToast({ body: "已复制选中文本", uniqueID: "copy-sel-ok" }),
            () => showToast({ body: "无法访问剪贴板", type: "error", uniqueID: "copy-sel-err" }),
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
          label: msgCollapsed ? "展开消息" : "收起消息",
          icon: msgCollapsed ? (
            <ChevronsUpDown size={14} aria-hidden="true" />
          ) : (
            <ChevronsDownUp size={14} aria-hidden="true" />
          ),
          onClick: () => handleToggleCollapseOne(targetMsg.id),
        },
        {
          label: isDiffOpen
            ? "关闭字段 Diff 对比"
            : usingPinned
              ? "与固定基准帧对比"
              : "与上一帧同主题对比",
          icon: <GitCompareArrows size={14} aria-hidden="true" />,
          isDisabled: !baseline,
          onClick: () => handleToggleDiff(targetMsg.id),
        },
        {
          label: isPinnedTarget ? "取消对比基准帧" : "设为对比基准帧",
          icon: <Pin size={14} aria-hidden="true" />,
          onClick: () => {
            if (isPinnedTarget) {
              setPinnedBaselineId(null);
            } else {
              setPinnedBaselineId(targetMsg.id);
              showToast({
                body: `已将 ${formatTimestamp(targetMsg.timestampMs)} 设为对比基准帧`,
                uniqueID: "diff-pin-ok",
              });
            }
          },
        },
        { type: "divider" },
        {
          label: "复制消息内容",
          icon: <Copy size={14} aria-hidden="true" />,
          onClick: () => handleCopyPayload(targetMsg.id, formatMessageForCopy(targetMsg, payloadFormat)),
        },
        {
          label: "复制主题",
          icon: <Hash size={14} aria-hidden="true" />,
          onClick: () => {
            void navigator.clipboard?.writeText(targetMsg.topic).then(
              () => showToast({ body: "已复制主题", uniqueID: "copy-msg-topic" }),
              () => showToast({ body: "无法访问剪贴板", type: "error", uniqueID: "copy-topic-err" }),
            );
          },
        },
        {
          label: "填入发布区重发",
          icon: <Send size={14} aria-hidden="true" />,
          onClick: () => onFillPublish(targetMsg.topic, targetMsg.payload, targetMsg.qos),
        },
        { type: "divider" },
        {
          label: "仅查看此主题消息",
          icon: <Search size={14} aria-hidden="true" />,
          onClick: () => {
            if (!onFilterByTopic?.(targetMsg.topic)) {
              onViewStateChange({ messageSearch: targetMsg.topic, searchMode: "text" });
            }
          },
        },
      );
      return items;
    }

    if (items.length > 0) items.push({ type: "divider" });
    items.push(
      {
        label: allCollapsed ? "展开全部消息" : "收缩全部消息",
        icon: allCollapsed ? (
          <ChevronsUpDown size={14} aria-hidden="true" />
        ) : (
          <ChevronsDownUp size={14} aria-hidden="true" />
        ),
        isDisabled: filteredMessages.length === 0,
        onClick: handleToggleCollapseAll,
      },
      {
        label: "导出当前筛选消息",
        icon: <Download size={14} aria-hidden="true" />,
        isDisabled: filteredMessages.length === 0,
        items: [
          {
            id: "export-json",
            label: `导出为 JSON (${filteredMessages.length} 条)`,
            icon: <FileText size={14} aria-hidden="true" />,
            onClick: () => void handleExportMessages("json"),
          },
          {
            id: "export-csv",
            label: `导出为 CSV (${filteredMessages.length} 条)`,
            icon: <FileText size={14} aria-hidden="true" />,
            onClick: () => void handleExportMessages("csv"),
          },
        ],
      },
      {
        label: isReceivePaused ? "继续接收" : "暂停接收",
        icon: isReceivePaused ? (
          <Play size={14} aria-hidden="true" />
        ) : (
          <Pause size={14} aria-hidden="true" />
        ),
        onClick: () => onToggleReceivePaused(!isReceivePaused),
      },
      {
        label: publishOpen ? "隐藏发布区" : "打开发布区",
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
    isReceivePaused,
    publishOpen,
    clearActionLabel,
    scopedMessages.length,
    showToast,
    handleToggleCollapseOne,
    handleToggleDiff,
    handleToggleCollapseAll,
    handleExportMessages,
    handleCopyPayload,
    onFillPublish,
    onFilterByTopic,
    onViewStateChange,
    onToggleReceivePaused,
    onTogglePublish,
    onClearMessages,
  ]);

  if (!connection) {
    return (
      <main className="message-pane message-pane-empty" aria-label="消息工作区">
        <EmptyState
          icon={<Radio size={24} strokeWidth={1.5} aria-hidden="true" />}
          title="选择或新建一个连接"
          description="从左侧连接目录选择 Broker 开始监控主题与收发消息，支持右键管理目录、连接和订阅。"
          actions={
            <Button label="新建连接" variant="primary" size="sm" onClick={onCreateConnection} />
          }
        />
      </main>
    );
  }

  const isConnected = connectionStatus === "connected";
  const isConnecting = connectionStatus === "connecting";
  const brokerEndpoint = formatBrokerEndpoint(connection);

  return (
    <main className="message-pane" aria-label="消息与发布工作区">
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
              {!activeSubscription.enabled ? <Badge variant="neutral" label="已停用" /> : null}
              <Badge variant="neutral" label={`QoS ${activeSubscription.qos}`} />
            </>
          ) : activeFolder ? (
            <>
              <Folder size={15} strokeWidth={1.7} className="scope-icon" aria-hidden="true" />
              <span className="scope-title" title={folderBreadcrumb}>
                {folderBreadcrumb}
              </span>
              <Badge variant="neutral" label={`含 ${activeFolderSubs.length} 个订阅`} />
            </>
          ) : (
            <>
              <Layers size={15} strokeWidth={1.7} className="scope-icon" aria-hidden="true" />
              <span className="scope-title">全部主题</span>
              <span className="scope-subtitle" title={`${connection.name} · ${brokerEndpoint}`}>
                {connection.name} · <code>{brokerEndpoint}</code>
              </span>
            </>
          )}

          {hasScopeFilter ? (
            <Tooltip content="清除主题筛选，查看全部消息" placement="below">
              <Button
                label="清除主题筛选"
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
              label={isConnected ? "已连接" : isConnecting ? "连接中" : "未连接"}
              isPulsing={isConnected || isConnecting}
            />
            <span>{isConnected ? "已连接" : isConnecting ? "连接中" : "未连接"}</span>
            <span className="scope-proto">MQTT {connection.protocolVersion}</span>
          </div>

          <Button
            label={isConnected ? "断开" : isConnecting ? "连接中…" : "连接"}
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
              label="检索模式"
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
            <div className="message-search-box">
              <TextInput
                type="search"
                label="搜索消息"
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
            label="时间范围"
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
            label="消息方向筛选"
            size="sm"
            value={directionFilter}
            onChange={(value) => {
              if (value === "all" || value === "received" || value === "published") {
                onViewStateChange({ directionFilter: value });
              }
            }}
          >
            <SegmentedControlItem value="all" label={`全部 ${directionCounts.all}`} />
            <SegmentedControlItem value="received" label={`接收 ${directionCounts.received}`} />
            <SegmentedControlItem value="published" label={`发布 ${directionCounts.published}`} />
          </SegmentedControl>

          <Selector
            label="消息展示格式"
            isLabelHidden
            size="sm"
            width={106}
            options={payloadFormatOptions}
            value={payloadFormat}
            onChange={(value) => {
              if (
                value === "json" ||
                value === "plaintext" ||
                value === "base64" ||
                value === "hex"
              ) {
                onViewStateChange({ payloadFormat: value });
              }
            }}
          />

          <ToggleButton
            label={isReceivePaused ? "继续" : "暂停"}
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
            tooltip={isReceivePaused ? "当前已暂停接收，点击继续接收消息" : "暂停接收新消息"}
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
          <DropdownMenu
            menuWidth={196}
            placement="below"
            alignment="end"
            hasChevron={false}
            button={{
              label: "导出当前筛选消息",
              tooltip: "导出当前筛选消息 (JSON / CSV)",
              icon: <Download size={14} strokeWidth={1.7} aria-hidden="true" />,
              variant: "ghost",
              size: "sm",
              isIconOnly: true,
              isDisabled: filteredMessages.length === 0,
            }}
            items={[
              {
                id: "toolbar-export-json",
                label: `导出为 JSON (${filteredMessages.length} 条)`,
                icon: <FileText size={14} aria-hidden="true" />,
                onClick: () => void handleExportMessages("json"),
              },
              {
                id: "toolbar-export-csv",
                label: `导出为 CSV (${filteredMessages.length} 条)`,
                icon: <FileText size={14} aria-hidden="true" />,
                onClick: () => void handleExportMessages("csv"),
              },
            ]}
          />

          <Tooltip content={allCollapsed ? "展开全部消息" : "收缩全部消息"} placement="below">
            <Button
              label={allCollapsed ? "展开全部消息" : "收缩全部消息"}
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
              isDisabled={filteredMessages.length === 0}
              onClick={handleToggleCollapseAll}
            />
          </Tooltip>

          <ToggleButton
            label={publishOpen ? "隐藏发布区" : "打开发布区"}
            icon={<Send size={14} strokeWidth={1.7} aria-hidden="true" />}
            size="sm"
            isIconOnly
            isPressed={publishOpen}
            onPressedChange={onTogglePublish}
            tooltip={publishOpen ? "隐藏发布区" : "打开发布区"}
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
              <span className="time-range-label">时间区间</span>
              <input
                type="datetime-local"
                className="time-range-input"
                aria-label="起始时间"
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
              <span className="time-range-sep">至</span>
              <input
                type="datetime-local"
                className="time-range-input"
                aria-label="结束时间"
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
                清除时间限制
              </button>
            </div>
          ) : null}

          {!compiledQuery.ok && compiledQuery.error ? (
            <div className="query-error-strip" role="status">
              <span>检索表达式有误：{compiledQuery.error}</span>
            </div>
          ) : null}

          {pinnedBaselineMsg ? (
            <div className="diff-baseline-strip">
              <Pin size={12} strokeWidth={1.8} aria-hidden="true" />
              <span>
                已固定对比基准帧：<code>{pinnedBaselineMsg.topic}</code> (
                {formatTimestamp(pinnedBaselineMsg.timestampMs)})
              </span>
              <button
                type="button"
                className="subtoolbar-link-btn"
                onClick={handleClearPinnedBaseline}
              >
                取消基准
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Middle Virtualized Message Stream with Delegated Context Menu */}
      <div className="message-stream-context">
        <ContextMenu
          label="消息列表右键菜单"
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
            <div className="message-stream" role="region" aria-label="消息列表">
              <div className="message-stream-empty">
                {messages.length === 0 ? (
                  <EmptyState
                    isCompact
                    icon={<MessageSquare size={22} strokeWidth={1.5} aria-hidden="true" />}
                    title="暂无消息记录"
                    description={
                      isConnected
                        ? "点击工具栏右侧发布按钮打开发布区发送消息，或等待订阅主题推送。"
                        : "连接 Broker 开始收发消息，也可打开发布区进行本地消息调试。"
                    }
                    actions={
                      <Button
                        label={publishOpen ? "聚焦发布区" : "打开发布区"}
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
                    title="该目录下暂无订阅"
                    description="在左侧主题目录中右键新建订阅后，选中目录即可聚合查看下属全部主题消息。"
                    actions={
                      <Button label="查看全部主题" variant="secondary" size="sm" onClick={onClearTopicSelection} />
                    }
                  />
                ) : (
                  <EmptyState
                    isCompact
                    icon={<Search size={22} strokeWidth={1.5} aria-hidden="true" />}
                    title="没有匹配的消息"
                    description="当前主题筛选、方向或关键词未匹配到消息。"
                    actions={
                      <Button label="重置筛选" variant="secondary" size="sm" onClick={resetFilters} />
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
                ariaLabel="消息列表"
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
                  <span>回到最新消息</span>
                </button>
              ) : null}
            </div>
          )}
        </ContextMenu>
      </div>

      {/* Bottom Collapsible & Resizable Publish Drawer */}
      {publishOpen ? (
        <>
          <ResizeHandle
            direction="vertical"
            hasDivider
            isReversed
            isAlwaysVisible={false}
            resizable={publishPanel.props}
            label="调整发布区高度"
          />
          <div className="publish-drawer" style={{ height: publishPanel.size }}>
            <PublishPanel
              topic={publishDraft.topic}
              payload={publishDraft.payload}
              qos={publishDraft.qos}
              retained={publishDraft.retained}
              format={publishDraft.format}
              onTopicChange={(topic) => onPublishDraftChange({ topic })}
              onPayloadChange={(payload) => onPublishDraftChange({ payload })}
              onQosChange={(qos) => onPublishDraftChange({ qos })}
              onRetainedChange={(retained) => onPublishDraftChange({ retained })}
              onFormatChange={(format) => onPublishDraftChange({ format })}
              onClear={onClearPublish}
              onPublish={onPublish}
            />
          </div>
        </>
      ) : null}
    </main>
  );
}
