import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { ContextMenu, type ContextMenuOption } from "@astryxdesign/core/ContextMenu";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Folder,
  FolderOpen,
  Hash,
  LineChart,
  Network,
  Pin,
  Reply,
  Search,
  Send,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../lib/i18n";
import {
  extractInlinePreview,
  getJsonTokenClassName,
  tokenizeJson,
  type JsonToken,
} from "../lib/jsonHighlight";
import { countActiveMqtt5Properties } from "../lib/mqtt5Props";
import { decodeMessagePayload, type PayloadCodecConfig } from "../lib/codecs/codecRegistry";
import {
  formatByteCount,
  formatTimestamp,
  getMessageByteLength,
} from "../lib/mqttTopic";
import type { TimestampFormat } from "../lib/settings";
import {
  buildTopicTree,
  collectBranchPaths,
  flattenTopicTree,
  resolveTopicHistory,
  type TopicTreeNode,
} from "../lib/topicTree";
import type { MqttMessage, MqttMessageProperties, PayloadFormat } from "../lib/types";

interface TopicTreeViewProps {
  messages: readonly MqttMessage[];
  payloadFormat: PayloadFormat;
  codecConfig?: PayloadCodecConfig;
  codecVersion?: number;
  timestampFormat?: TimestampFormat;
  jsonIndent?: 2 | 4;
  isConnected: boolean;
  onFillPublish: (
    topic: string,
    payload: string,
    qos: 0 | 1 | 2,
    properties?: MqttMessageProperties,
  ) => void;
  onClearRetained?: (topic: string) => void | Promise<void>;
  onFilterInStream: (topic: string) => void;
  onOpenChart: (topic: string) => void;
  onCopyText: (text: string, label: string) => void;
  onOpenPublish: () => void;
}

const RECENT_ACTIVITY_WINDOW_MS = 2500;
const HIGHLIGHT_CHAR_LIMIT = 64 * 1024;

function findFirstConcreteNode(nodes: readonly TopicTreeNode[]): TopicTreeNode | null {
  for (const node of nodes) {
    if (node.latestMessage) return node;
    const nested = findFirstConcreteNode(node.children);
    if (nested) return nested;
  }
  return nodes[0] ?? null;
}

interface FormattedInspectorPayload {
  text: string;
  tokens: JsonToken[] | null;
  isBinaryFormat: boolean;
  codecBadge?: string;
  codecError?: string;
}

function formatInspectorPayload(
  msg: MqttMessage,
  format: PayloadFormat,
  codecConfig?: PayloadCodecConfig,
  jsonIndent: 2 | 4 = 2,
): FormattedInspectorPayload {
  if (!msg.payload && !msg.payloadBase64) {
    return { text: "", tokens: null, isBinaryFormat: false };
  }

  const decoded = decodeMessagePayload(msg, format, codecConfig, msg.connectionId, jsonIndent);
  const tokens =
    (format === "json" ||
      format === "auto" ||
      format === "protobuf" ||
      format === "msgpack" ||
      format === "cbor" ||
      format === "sparkplug_b") &&
    decoded.isJsonValid &&
    !decoded.isBinaryFormat &&
    decoded.text.length <= HIGHLIGHT_CHAR_LIMIT
      ? tokenizeJson(decoded.text)
      : null;

  return {
    text: decoded.text,
    tokens,
    isBinaryFormat: decoded.isBinaryFormat,
    codecBadge: decoded.codecBadge,
    codecError: decoded.codecError,
  };
}

export function TopicTreeView({
  messages,
  payloadFormat,
  codecConfig,
  codecVersion = 0,
  timestampFormat = "full",
  jsonIndent = 2,
  isConnected,
  onFillPublish,
  onClearRetained,
  onFilterInStream,
  onOpenChart,
  onCopyText,
  onOpenPublish,
}: TopicTreeViewProps) {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState("");
  const [retainedOnly, setRetainedOnly] = useState(false);
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(() => new Set());
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [contextTopicPath, setContextTopicPath] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const tree = useMemo(
    () => buildTopicTree(messages, { filter, retainedOnly }),
    [messages, filter, retainedOnly],
  );

  const flatRows = useMemo(
    () => flattenTopicTree(tree.roots, collapsedPaths),
    [tree.roots, collapsedPaths],
  );

  const allBranchPaths = useMemo(() => collectBranchPaths(tree.roots), [tree.roots]);
  const allBranchesCollapsed =
    allBranchPaths.length > 0 && allBranchPaths.every((p) => collapsedPaths.has(p));

  const latestOverallTimestamp = useMemo(() => {
    let maxTs = 0;
    for (const root of tree.roots) {
      if (root.latestTimestampMs > maxTs) maxTs = root.latestTimestampMs;
    }
    return maxTs;
  }, [tree.roots]);

  useEffect(() => {
    setNowMs(Date.now());
    if (latestOverallTimestamp <= 0) return;
    if (Date.now() - latestOverallTimestamp >= RECENT_ACTIVITY_WINDOW_MS) return;

    const interval = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current - latestOverallTimestamp >= RECENT_ACTIVITY_WINDOW_MS) {
        window.clearInterval(interval);
      }
    }, 900);
    return () => window.clearInterval(interval);
  }, [latestOverallTimestamp]);

  const resolvedSelectedNode = useMemo(() => {
    if (selectedPath && tree.nodeByPath.has(selectedPath)) {
      return tree.nodeByPath.get(selectedPath) ?? null;
    }
    return findFirstConcreteNode(tree.roots);
  }, [selectedPath, tree.nodeByPath, tree.roots]);

  const topicHistory = useMemo(() => {
    if (!resolvedSelectedNode || resolvedSelectedNode.directCount === 0) return [];
    return resolveTopicHistory(messages, resolvedSelectedNode.path, 30);
  }, [messages, resolvedSelectedNode]);

  const activeMessage = useMemo(() => {
    if (!resolvedSelectedNode) return null;
    if (selectedHistoryId) {
      const matched = topicHistory.find((item) => item.id === selectedHistoryId);
      if (matched) return matched;
    }
    return resolvedSelectedNode.latestMessage ?? topicHistory[0] ?? null;
  }, [resolvedSelectedNode, selectedHistoryId, topicHistory]);

  const formattedPayload = useMemo(() => {
    if (!activeMessage) return null;
    void codecVersion;
    return formatInspectorPayload(activeMessage, payloadFormat, codecConfig, jsonIndent);
  }, [activeMessage, codecConfig, codecVersion, payloadFormat, jsonIndent]);

  const toggleBranch = (path: string) => {
    setCollapsedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const handleToggleExpandAll = () => {
    if (allBranchesCollapsed) {
      setCollapsedPaths(new Set());
    } else {
      setCollapsedPaths(new Set(allBranchPaths));
    }
  };

  const contextMenuItems = useMemo<ContextMenuOption[]>(() => {
    const node = contextTopicPath ? tree.nodeByPath.get(contextTopicPath) : undefined;
    if (!node) return [];
    const latest = node.latestMessage;

    return [
      {
        label: t("topicTree.actionFillPublish"),
        icon: <Send size={14} aria-hidden="true" />,
        onClick: () =>
          onFillPublish(
            node.path,
            latest?.payload ?? "",
            (latest?.qos ?? 1) as 0 | 1 | 2,
            latest?.properties,
          ),
      },
      {
        label: t("topicTree.actionCopyTopic"),
        icon: <Hash size={14} aria-hidden="true" />,
        onClick: () => onCopyText(node.path, t("topics.topicLabel")),
      },
      {
        label: t("topicTree.actionCopyPayload"),
        icon: <Copy size={14} aria-hidden="true" />,
        isDisabled: !latest,
        onClick: () => {
          if (latest) onCopyText(latest.payload, t("topicTree.latestPayload"));
        },
      },
      { type: "divider" },
      {
        label: t("topicTree.actionFilterStream"),
        icon: <Search size={14} aria-hidden="true" />,
        onClick: () => onFilterInStream(node.path),
      },
      {
        label: t("topicTree.actionChart"),
        icon: <LineChart size={14} aria-hidden="true" />,
        isDisabled: !latest,
        onClick: () => onOpenChart(node.path),
      },
      { type: "divider" },
      {
        label: t("topicTree.actionClearRetained"),
        icon: <Trash2 size={14} aria-hidden="true" />,
        variant: "destructive",
        isDisabled: !onClearRetained,
        onClick: () => {
          void onClearRetained?.(node.path);
        },
      },
    ];
  }, [
    contextTopicPath,
    onClearRetained,
    onCopyText,
    onFillPublish,
    onFilterInStream,
    onOpenChart,
    t,
    tree.nodeByPath,
  ]);

  const hasActiveFilter = filter.trim().length > 0 || retainedOnly;

  if (messages.length === 0) {
    return (
      <div className="topic-tree-host">
        <div className="topic-tree-empty-wrap">
          <EmptyState
            isCompact
            icon={<Network size={22} strokeWidth={1.5} aria-hidden="true" />}
            title={t("topicTree.emptyTitle")}
            description={t("topicTree.emptyDesc")}
            actions={
              <Button
                label={t("messages.openPublish")}
                variant="secondary"
                size="sm"
                onClick={onOpenPublish}
              />
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div className="topic-tree-host">
    <div className="topic-tree-shell" aria-label={t("topicTree.title")}>
      {/* Left Pane: Real-Time Topic Hierarchy */}
      <div className="topic-tree-list-pane">
        <div className="topic-tree-toolbar">
          <div className="topic-tree-search-box">
            <TextInput
              type="search"
              label={t("topicTree.filterAria")}
              isLabelHidden
              size="sm"
              hasClear
              autoComplete="off"
              placeholder={t("topicTree.filterPlaceholder")}
              startIcon={<Search size={13} strokeWidth={1.6} aria-hidden="true" />}
              value={filter}
              onChange={setFilter}
            />
          </div>

          <ToggleButton
            label={t("topicTree.retainedOnlyLabel")}
            icon={<Pin size={12} strokeWidth={1.8} aria-hidden="true" />}
            size="sm"
            isPressed={retainedOnly}
            onPressedChange={setRetainedOnly}
            tooltip={t("topicTree.retainedOnlyTooltip")}
          />

          <Tooltip
            content={allBranchesCollapsed ? t("topicTree.expandAll") : t("topicTree.collapseAll")}
            placement="below"
          >
            <Button
              label={allBranchesCollapsed ? t("topicTree.expandAll") : t("topicTree.collapseAll")}
              icon={
                allBranchesCollapsed ? (
                  <ChevronsUpDown size={13} strokeWidth={1.7} aria-hidden="true" />
                ) : (
                  <ChevronsDownUp size={13} strokeWidth={1.7} aria-hidden="true" />
                )
              }
              variant="ghost"
              size="sm"
              isIconOnly
              isDisabled={allBranchPaths.length === 0}
              onClick={handleToggleExpandAll}
            />
          </Tooltip>
        </div>

        <div className="topic-tree-stats-bar">
          <span className="topic-tree-stat">{t("topicTree.statsTopics", { count: tree.totalTopics })}</span>
          {tree.retainedCount > 0 ? (
            <span className="topic-tree-stat is-retained">
              <Pin size={10} strokeWidth={2} aria-hidden="true" />
              <span>{t("topicTree.statsRetained", { count: tree.retainedCount })}</span>
            </span>
          ) : null}
        </div>

        <div className="topic-tree-rows-scroll">
          {flatRows.length === 0 ? (
            <div className="topic-tree-filter-empty">
              <EmptyState
                isCompact
                icon={<Search size={20} strokeWidth={1.5} aria-hidden="true" />}
                title={t("topicTree.emptyFilterTitle")}
                description={t("topicTree.emptyFilterDesc")}
                actions={
                  hasActiveFilter ? (
                    <Button
                      label={t("topicTree.resetFilter")}
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setFilter("");
                        setRetainedOnly(false);
                      }}
                    />
                  ) : undefined
                }
              />
            </div>
          ) : (
            <ContextMenu
              label={t("topicTree.contextMenuLabel")}
              className="explorer-context-menu"
              triggerAs="div"
              size="sm"
              menuWidth={196}
              items={contextMenuItems}
              onContextMenuCapture={(event) => {
                const target = event.target instanceof Element ? event.target : null;
                const rowEl = target?.closest<HTMLElement>("[data-topic-path]") ?? null;
                setContextTopicPath(rowEl?.dataset.topicPath ?? null);
              }}
            >
              <div className="topic-tree-rows" role="tree" aria-label={t("topicTree.title")}>
                {flatRows.map(({ node, hasChildren, isExpanded }) => {
                  const isSelected = resolvedSelectedNode?.path === node.path;
                  const isRecent =
                    node.latestTimestampMs > 0 &&
                    nowMs - node.latestTimestampMs < RECENT_ACTIVITY_WINDOW_MS;
                  const inlinePreview = node.latestMessage
                    ? node.latestMessage.payload.length > 0
                      ? extractInlinePreview(node.latestMessage.payload, 72)
                      : t("topicTree.emptyPayloadPlaceholder")
                    : "";

                  return (
                    <div
                      key={node.path}
                      role="treeitem"
                      aria-expanded={hasChildren ? isExpanded : undefined}
                      aria-selected={isSelected}
                      data-topic-path={node.path}
                      className={`topic-tree-row${isSelected ? " is-selected" : ""}${
                        isRecent ? " is-recent" : ""
                      }`}
                      style={{ paddingInlineStart: `${8 + node.depth * 14}px` }}
                      onClick={() => {
                        setSelectedPath(node.path);
                        setSelectedHistoryId(null);
                      }}
                      onDoubleClick={() => {
                        if (hasChildren) toggleBranch(node.path);
                      }}
                    >
                      {hasChildren ? (
                        <button
                          type="button"
                          className="topic-tree-chevron-btn"
                          tabIndex={-1}
                          aria-label={isExpanded ? t("topicTree.collapseAll") : t("topicTree.expandAll")}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleBranch(node.path);
                          }}
                        >
                          {isExpanded ? (
                            <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={12} strokeWidth={2} aria-hidden="true" />
                          )}
                        </button>
                      ) : (
                        <span className="topic-tree-chevron-spacer" aria-hidden="true" />
                      )}

                      <span className="topic-tree-node-icon" aria-hidden="true">
                        {hasChildren ? (
                          isExpanded ? (
                            <FolderOpen size={13} strokeWidth={1.7} />
                          ) : (
                            <Folder size={13} strokeWidth={1.7} />
                          )
                        ) : (
                          <Hash size={12} strokeWidth={1.8} />
                        )}
                      </span>

                      <span className="topic-tree-segment" title={node.path}>
                        {node.segment}
                      </span>

                      {isRecent ? <span className="topic-tree-activity-dot" aria-hidden="true" /> : null}

                      {node.retained ? (
                        <span className="topic-tree-retained-badge" title={t("topicTree.retainedBadge")}>
                          R
                        </span>
                      ) : node.hasRetainedDescendant ? (
                        <span
                          className="topic-tree-retained-branch-dot"
                          title={t("topicTree.retainedBadge")}
                          aria-hidden="true"
                        />
                      ) : null}

                      {inlinePreview ? (
                        <span className="topic-tree-inline-preview">{inlinePreview}</span>
                      ) : (
                        <span className="topic-tree-spacer" />
                      )}

                      <span className="topic-tree-count-pill">
                        {hasChildren ? node.totalCount : node.directCount}
                      </span>
                    </div>
                  );
                })}
              </div>
            </ContextMenu>
          )}
        </div>
      </div>

      {/* Right Pane: Selected Topic / Branch Inspector */}
      <div className="topic-tree-inspector">
        {!resolvedSelectedNode ? (
          <EmptyState
            isCompact
            icon={<Network size={22} strokeWidth={1.5} aria-hidden="true" />}
            title={t("topicTree.selectPromptTitle")}
            description={t("topicTree.selectPromptDesc")}
          />
        ) : activeMessage ? (
          <div className="topic-tree-inspector-inner">
            <div className="topic-tree-inspector-head">
              <div className="topic-tree-inspector-topic-row">
                <code className="topic-tree-inspector-path">{resolvedSelectedNode.path}</code>
              </div>

              <div className="topic-tree-inspector-badges">
                <Badge
                  variant={activeMessage.direction === "received" ? "success" : "info"}
                  icon={
                    activeMessage.direction === "received" ? (
                      <ArrowDownLeft size={10} strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <ArrowUpRight size={10} strokeWidth={2.2} aria-hidden="true" />
                    )
                  }
                  label={
                    activeMessage.direction === "received"
                      ? t("messages.received")
                      : t("messages.published")
                  }
                />
                <Badge variant="neutral" label={`QoS ${activeMessage.qos}`} />
                {activeMessage.retained && activeMessage.payload.length > 0 ? (
                  <Badge variant="warning" label={t("topicTree.retainedBadge")} />
                ) : null}
                <span className="topic-tree-inspector-meta">
                  {formatByteCount(getMessageByteLength(activeMessage))}
                </span>
                {formattedPayload?.codecBadge ? (
                  <Badge
                    variant={formattedPayload.codecError ? "warning" : "info"}
                    label={formattedPayload.codecBadge}
                  />
                ) : null}
                <span className="topic-tree-inspector-meta">
                  {formatTimestamp(activeMessage.timestampMs, timestampFormat, locale)}
                </span>
              </div>

              <div className="topic-tree-inspector-actions">
                <Button
                  label={t("topicTree.actionCopyPayload")}
                  icon={<Copy size={12} strokeWidth={1.7} aria-hidden="true" />}
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    onCopyText(
                      formattedPayload?.text ?? activeMessage.payload,
                      t("topicTree.latestPayload"),
                    )
                  }
                />
                <Button
                  label={t("topicTree.actionFillPublish")}
                  icon={<Send size={12} strokeWidth={1.7} aria-hidden="true" />}
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    onFillPublish(
                      activeMessage.topic,
                      activeMessage.payload,
                      activeMessage.qos,
                      activeMessage.properties,
                    )
                  }
                />
                <Button
                  label={t("topicTree.actionChart")}
                  icon={<LineChart size={12} strokeWidth={1.7} aria-hidden="true" />}
                  variant="ghost"
                  size="sm"
                  onClick={() => onOpenChart(resolvedSelectedNode.path)}
                />
                <Button
                  label={t("topicTree.actionFilterStream")}
                  icon={<Search size={12} strokeWidth={1.7} aria-hidden="true" />}
                  variant="ghost"
                  size="sm"
                  onClick={() => onFilterInStream(resolvedSelectedNode.path)}
                />
                {resolvedSelectedNode.retained && onClearRetained ? (
                  <Button
                    label={t("topicTree.actionClearRetained")}
                    icon={<Trash2 size={12} strokeWidth={1.7} aria-hidden="true" />}
                    variant="ghost"
                    size="sm"
                    onClick={() => void onClearRetained(resolvedSelectedNode.path)}
                  />
                ) : null}
              </div>
            </div>

            {activeMessage.properties && countActiveMqtt5Properties(activeMessage.properties) > 0 ? (
              <div className="message-props-box">
                <div className="message-props-chips">
                  {activeMessage.properties.contentType ? (
                    <span className="message-props-chip">
                      <span className="message-props-k">{t("props.contentType")}:</span>
                      <code className="message-props-v">{activeMessage.properties.contentType}</code>
                    </span>
                  ) : null}
                  {activeMessage.properties.payloadFormatIndicator === 0 ||
                  activeMessage.properties.payloadFormatIndicator === 1 ? (
                    <span className="message-props-chip">
                      <span className="message-props-k">{t("props.payloadFormat")}:</span>
                      <code className="message-props-v">
                        {activeMessage.properties.payloadFormatIndicator === 1
                          ? t("props.payloadFormatChip1")
                          : t("props.payloadFormatChip0")}
                      </code>
                    </span>
                  ) : null}
                  {activeMessage.properties.responseTopic ? (
                    <span className="message-props-chip">
                      <span className="message-props-k">{t("props.responseTopic")}:</span>
                      <code className="message-props-v">{activeMessage.properties.responseTopic}</code>
                      <button
                        type="button"
                        className="message-props-reply-btn"
                        title={t("props.replyTooltip")}
                        onClick={() =>
                          onFillPublish(
                            activeMessage.properties!.responseTopic!,
                            activeMessage.payload,
                            activeMessage.qos,
                            activeMessage.properties?.correlationData
                              ? { correlationData: activeMessage.properties.correlationData }
                              : undefined,
                          )
                        }
                      >
                        <Reply size={10} strokeWidth={2} aria-hidden="true" />
                        <span>{t("topicTree.fillReply")}</span>
                      </button>
                    </span>
                  ) : null}
                  {activeMessage.properties.correlationData ? (
                    <span className="message-props-chip">
                      <span className="message-props-k">{t("props.correlationData")}:</span>
                      <code className="message-props-v">{activeMessage.properties.correlationData}</code>
                    </span>
                  ) : null}
                  {activeMessage.properties.messageExpiryInterval !== undefined ? (
                    <span className="message-props-chip">
                      <span className="message-props-k">{t("props.messageExpiry")}:</span>
                      <code className="message-props-v">
                        {t("props.expiryValue", {
                          seconds: activeMessage.properties.messageExpiryInterval,
                        })}
                      </code>
                    </span>
                  ) : null}
                  {activeMessage.properties.topicAlias !== undefined ? (
                    <span className="message-props-chip">
                      <span className="message-props-k">{t("props.topicAlias")}:</span>
                      <code className="message-props-v">
                        {t("props.aliasValue", { alias: activeMessage.properties.topicAlias })}
                      </code>
                    </span>
                  ) : null}
                  {activeMessage.properties.userProperties?.map((up, idx) => (
                    <span key={`${up.key}:${idx}`} className="message-props-chip is-user">
                      <span className="message-props-k">{up.key}=</span>
                      <code className="message-props-v">{up.value}</code>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="topic-tree-payload-box">
              {formattedPayload?.codecError ? (
                <div className="message-codec-error">
                  {t("codecs.cardDecodeError", { error: formattedPayload.codecError })}
                </div>
              ) : null}
              {!activeMessage.payload && !activeMessage.payloadBase64 ? (
                <div className="topic-tree-payload-empty">
                  {t("topicTree.emptyPayloadPlaceholder")}
                </div>
              ) : formattedPayload?.tokens ? (
                <pre className="json-highlight-pre">
                  {formattedPayload.tokens.map((tok, idx) => {
                    const cls = getJsonTokenClassName(tok.type);
                    return cls ? (
                      <span key={idx} className={cls}>
                        {tok.text}
                      </span>
                    ) : (
                      tok.text
                    );
                  })}
                </pre>
              ) : (
                <pre
                  className={`message-plaintext${
                    formattedPayload?.isBinaryFormat ? " is-binary-encoded" : ""
                  }`}
                >
                  {formattedPayload?.text ?? activeMessage.payload}
                </pre>
              )}
            </div>

            {topicHistory.length > 0 ? (
              <div className="topic-tree-history">
                <div className="topic-tree-history-title">
                  {t("topicTree.historyTitle", { count: topicHistory.length })}
                </div>
                <div className="topic-tree-history-list">
                  {topicHistory.map((item, idx) => {
                    const isHistoryActive = activeMessage.id === item.id;
                    const snippet = item.payload
                      ? extractInlinePreview(item.payload, 84)
                      : t("topicTree.emptyPayloadPlaceholder");
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`topic-tree-history-row${isHistoryActive ? " is-active" : ""}`}
                        onClick={() => setSelectedHistoryId(item.id)}
                      >
                        <span className="topic-tree-history-time">
                          {formatTimestamp(item.timestampMs, timestampFormat, locale)}
                        </span>
                        {idx === 0 ? (
                          <span className="topic-tree-history-latest">
                            {t("topicTree.historyLatestTag")}
                          </span>
                        ) : null}
                        <span className="topic-tree-history-snippet">{snippet}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="topic-tree-inspector-inner">
            <div className="topic-tree-inspector-head">
              <div className="topic-tree-inspector-topic-row">
                <code className="topic-tree-inspector-path">{resolvedSelectedNode.path}</code>
              </div>
              <p className="topic-tree-branch-summary">
                {t("topicTree.branchStats", {
                  topics: resolvedSelectedNode.subTopicCount,
                  messages: resolvedSelectedNode.totalCount,
                  retained: resolvedSelectedNode.children.filter(
                    (c) => c.retained || c.hasRetainedDescendant,
                  ).length,
                })}
              </p>
            </div>

            <div className="topic-tree-branch-children">
              <div className="topic-tree-history-title">{t("topicTree.branchChildrenTitle")}</div>
              <div className="topic-tree-history-list">
                {resolvedSelectedNode.children.map((child) => (
                  <button
                    key={child.path}
                    type="button"
                    className="topic-tree-branch-child-row"
                    onClick={() => {
                      setSelectedPath(child.path);
                      setSelectedHistoryId(null);
                    }}
                  >
                    <span className="topic-tree-branch-child-name">{child.segment}</span>
                    {child.retained ? (
                      <span className="topic-tree-retained-badge">R</span>
                    ) : null}
                    <span className="topic-tree-history-snippet">
                      {child.latestMessage
                        ? extractInlinePreview(child.latestMessage.payload, 72)
                        : t("topicTree.directMessages", { count: child.totalCount })}
                    </span>
                    <span className="topic-tree-count-pill">{child.totalCount}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
    </div>
  );
}
