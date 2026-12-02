import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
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
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Folder,
  Hash,
  Layers,
  MessageSquare,
  Pause,
  Play,
  Radio,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  collectFolderSubscriptions,
  encodePayloadBase64,
  encodePayloadHex,
  formatBrokerEndpoint,
  formatByteSize,
  formatJsonPayload,
  formatTimestamp,
  getFolderPath,
  matchesTopicFilter,
} from "../lib/mqttTopic";
import type {
  ConnectionStatus,
  MessageDirectionFilter,
  MqttMessage,
  PayloadFormat,
  PublishDraft,
} from "../lib/types";
import type { Connection, SubscriptionCatalog } from "../mygo";
import type { ExplorerSelection } from "./ExplorerTree";
import { PublishPanel } from "./PublishPanel";

interface MessagePaneProps {
  connection?: Connection;
  connectionStatus: ConnectionStatus;
  onToggleConnect: () => void;
  onCreateConnection: () => void;
  topicCatalog: SubscriptionCatalog;
  topicSelection: ExplorerSelection | null;
  onClearTopicSelection: () => void;
  messages: MqttMessage[];
  onClearMessages: () => void;
  isReceivePaused: boolean;
  onToggleReceivePaused: (paused: boolean) => void;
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

export function MessagePane({
  connection,
  connectionStatus,
  onToggleConnect,
  onCreateConnection,
  topicCatalog,
  topicSelection,
  onClearTopicSelection,
  messages,
  onClearMessages,
  isReceivePaused,
  onToggleReceivePaused,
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
  const [search, setSearch] = useState("");
  const [directionFilter, setDirectionFilter] = useState<MessageDirectionFilter>("all");
  const [payloadFormat, setPayloadFormat] = useState<PayloadFormat>("json");
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [expandedLongIds, setExpandedLongIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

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

  const directionCounts = useMemo(() => {
    let received = 0;
    let published = 0;
    for (const msg of scopedMessages) {
      if (msg.direction === "received") received += 1;
      else published += 1;
    }
    return { all: scopedMessages.length, received, published };
  }, [scopedMessages]);

  const filteredMessages = useMemo(() => {
    const query = search.trim().toLowerCase();
    return scopedMessages.filter((msg) => {
      if (directionFilter !== "all" && msg.direction !== directionFilter) {
        return false;
      }
      if (query) {
        const matchTopic = msg.topic.toLowerCase().includes(query);
        const matchPayload = msg.payload.toLowerCase().includes(query);
        if (!matchTopic && !matchPayload) return false;
      }
      return true;
    });
  }, [scopedMessages, directionFilter, search]);

  const allCollapsed =
    filteredMessages.length > 0 && filteredMessages.every((msg) => Boolean(collapsedIds[msg.id]));

  function formatDisplayPayload(raw: string): {
    text: string;
    isJsonValid: boolean;
    isBinaryFormat: boolean;
  } {
    if (payloadFormat === "json") {
      const res = formatJsonPayload(raw);
      return { text: res.formatted, isJsonValid: res.valid, isBinaryFormat: false };
    }
    if (payloadFormat === "base64") {
      return { text: encodePayloadBase64(raw), isJsonValid: false, isBinaryFormat: true };
    }
    if (payloadFormat === "hex") {
      return { text: encodePayloadHex(raw), isJsonValid: false, isBinaryFormat: true };
    }
    return { text: raw, isJsonValid: false, isBinaryFormat: false };
  }

  function handleCopyPayload(msg: MqttMessage) {
    const content = formatDisplayPayload(msg.payload).text;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(content).then(
        () => {
          setCopiedId(msg.id);
          window.setTimeout(() => {
            setCopiedId((current) => (current === msg.id ? null : current));
          }, 1500);
        },
        () => {
          showToast({ body: "无法写入剪贴板", type: "error", uniqueID: "clipboard-fail" });
        },
      );
    }
  }

  function handleToggleCollapseAll() {
    if (filteredMessages.length === 0) return;
    const nextValue = !allCollapsed;
    setCollapsedIds((prev) => {
      const next = { ...prev };
      for (const msg of filteredMessages) {
        next[msg.id] = nextValue;
      }
      return next;
    });
  }

  function resetFilters() {
    setSearch("");
    setDirectionFilter("all");
    onClearTopicSelection();
  }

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
  const hasScopeFilter = Boolean(activeSubscription || activeFolder);
  const brokerEndpoint = formatBrokerEndpoint(connection);

  return (
    <main className="message-pane" aria-label="消息与发布工作区">
      {/* Header Row 1: Active Topic/Folder Scope & Connection Status */}
      <header className="message-header-bar">
        <div className="message-scope-info">
          {activeSubscription ? (
            <>
              <Hash size={15} strokeWidth={1.8} className="scope-icon" aria-hidden="true" />
              <span className="scope-title scope-title-mono" title={activeSubscription.topicFilter}>
                {activeSubscription.topicFilter}
              </span>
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

      {/* Header Row 2: Search, Direction Counts, Format Dropdown, Pause/Resume, Clear, Expand/Collapse All, Publish Toggle */}
      <div className="message-toolbar">
        <div className="message-toolbar-left">
          <div className="message-search-box">
            <TextInput
              type="search"
              label="搜索消息"
              isLabelHidden
              size="sm"
              hasClear
              autoComplete="off"
              placeholder="搜索主题或消息内容…"
              startIcon={<Search size={13} strokeWidth={1.6} aria-hidden="true" />}
              value={search}
              onChange={setSearch}
            />
          </div>

          <SegmentedControl
            label="消息方向筛选"
            size="sm"
            value={directionFilter}
            onChange={(value) => {
              if (value === "all" || value === "received" || value === "published") {
                setDirectionFilter(value);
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
            width={112}
            options={payloadFormatOptions}
            value={payloadFormat}
            onChange={(value) => {
              if (
                value === "json" ||
                value === "plaintext" ||
                value === "base64" ||
                value === "hex"
              ) {
                setPayloadFormat(value);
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

          <Tooltip content="清空当前消息" placement="below">
            <Button
              label="清空当前消息"
              icon={<Trash2 size={14} strokeWidth={1.6} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              isDisabled={messages.length === 0}
              onClick={onClearMessages}
            />
          </Tooltip>
        </div>

        <div className="message-toolbar-right">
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

      {/* Middle Message Stream */}
      <div className="message-stream" role="region" aria-label="消息列表">
        {filteredMessages.length === 0 ? (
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
        ) : (
          <div className="message-list">
            {filteredMessages.map((msg) => {
              const isReceived = msg.direction === "received";
              const isCollapsed = Boolean(collapsedIds[msg.id]);
              const display = formatDisplayPayload(msg.payload);
              const lineCount = display.text.split("\n").length;
              const isLong = lineCount > 10 || display.text.length > 420;
              const isLongExpanded = Boolean(expandedLongIds[msg.id]);

              return (
                <article
                  key={msg.id}
                  className={`message-card ${isReceived ? "is-received" : "is-published"}${isCollapsed ? " is-collapsed" : ""}`}
                >
                  <div className="message-card-header">
                    <div className="message-card-meta">
                      <span className={`message-dir-pill ${isReceived ? "is-received" : "is-published"}`}>
                        {isReceived ? (
                          <ArrowDownLeft size={11} strokeWidth={2.2} aria-hidden="true" />
                        ) : (
                          <ArrowUpRight size={11} strokeWidth={2.2} aria-hidden="true" />
                        )}
                        {isReceived ? "接收" : "发布"}
                      </span>

                      <span className="message-topic" title={msg.topic}>
                        {msg.topic}
                      </span>

                      <span className="message-meta-chip">QoS {msg.qos}</span>
                      {msg.retained ? <span className="message-meta-chip is-retain">Retain</span> : null}
                      {payloadFormat === "json" && !display.isJsonValid ? (
                        <span className="message-meta-chip">文本</span>
                      ) : null}
                    </div>

                    <div className="message-card-right">
                      <div className="message-card-actions">
                        <Tooltip content={copiedId === msg.id ? "已复制" : "复制内容"} placement="above">
                          <Button
                            label="复制消息内容"
                            icon={
                              copiedId === msg.id ? (
                                <Check size={12} strokeWidth={2} aria-hidden="true" />
                              ) : (
                                <Copy size={12} strokeWidth={1.7} aria-hidden="true" />
                              )
                            }
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            onClick={() => handleCopyPayload(msg)}
                          />
                        </Tooltip>

                        <Tooltip content="填入发布区重发" placement="above">
                          <Button
                            label="填入发布区"
                            icon={<Send size={12} strokeWidth={1.7} aria-hidden="true" />}
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            onClick={() => onFillPublish(msg.topic, msg.payload, msg.qos)}
                          />
                        </Tooltip>
                      </div>

                      <span className="message-size">{formatByteSize(msg.payload)}</span>
                      <time className="message-time">{formatTimestamp(msg.timestampMs)}</time>

                      <Tooltip content={isCollapsed ? "展开消息" : "收起消息"} placement="above">
                        <Button
                          label={isCollapsed ? "展开消息" : "收起消息"}
                          icon={
                            isCollapsed ? (
                              <ChevronRight size={13} strokeWidth={1.8} aria-hidden="true" />
                            ) : (
                              <ChevronDown size={13} strokeWidth={1.8} aria-hidden="true" />
                            )
                          }
                          variant="ghost"
                          size="sm"
                          isIconOnly
                          onClick={() =>
                            setCollapsedIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                          }
                        />
                      </Tooltip>
                    </div>
                  </div>

                  {!isCollapsed ? (
                    <>
                      <div className={`message-card-body${isLong && !isLongExpanded ? " is-clamped" : ""}`}>
                        {payloadFormat === "json" && display.isJsonValid ? (
                          <CodeBlock
                            code={display.text}
                            language="json"
                            container="section"
                            hasLanguageLabel={false}
                            hasCopyButton={false}
                            size="sm"
                            isWrapped
                            width="100%"
                          />
                        ) : (
                          <pre
                            className={`message-plaintext${display.isBinaryFormat ? " is-binary-encoded" : ""}`}
                          >
                            {display.text}
                          </pre>
                        )}
                      </div>

                      {isLong ? (
                        <div className="message-expand-bar">
                          <button
                            type="button"
                            className="message-expand-btn"
                            onClick={() =>
                              setExpandedLongIds((prev) => ({
                                ...prev,
                                [msg.id]: !prev[msg.id],
                              }))
                            }
                          >
                            {isLongExpanded ? "收起内容" : `展开完整内容 (${lineCount} 行)`}
                          </button>
                        </div>
                      ) : null}
                    </>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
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
