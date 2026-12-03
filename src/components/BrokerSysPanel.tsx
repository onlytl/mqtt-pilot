import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  Activity,
  AlertTriangle,
  Clock,
  Copy,
  Maximize2,
  Minimize2,
  Play,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  type BrokerSysCategory,
  type BrokerSysEntry,
  type BrokerSysLoadRow,
  formatSysBytes,
  formatSysCount,
  parseBrokerSysOverview,
} from "../lib/brokerSys";
import { useI18n } from "../lib/i18n";
import { formatNumericDelta } from "../lib/messageDiff";
import { formatTimestamp } from "../lib/mqttTopic";
import { useAppToast } from "../lib/toast";

interface BrokerSysPanelProps {
  entries: ReadonlyMap<string, BrokerSysEntry>;
  isConnected: boolean;
  isMonitoring: boolean;
  isTogglingMonitor: boolean;
  monitorError: string | null;
  isExpanded: boolean;
  onToggleMonitor: (enabled: boolean) => void;
  onClear: () => void;
  onDismissError: () => void;
  onToggleExpanded: () => void;
  onClose: () => void;
}

type CategoryFilter = "all" | BrokerSysCategory;

function formatEntryDisplayValue(entry: BrokerSysEntry): string {
  if (entry.numericValue !== null) {
    if (entry.unit === "bytes") {
      return `${formatSysBytes(entry.numericValue)} (${formatSysCount(entry.numericValue)} B)`;
    }
    if (entry.unit === "count" || entry.unit === "rate") {
      return formatSysCount(entry.numericValue);
    }
  }
  return entry.value || "-";
}

function formatLoadCell(value: number | null, unit: "rate" | "bytes"): string {
  if (value === null) return "-";
  return unit === "bytes" ? `${formatSysBytes(value)}/m` : formatSysCount(value);
}

export function BrokerSysPanel({
  entries,
  isConnected,
  isMonitoring,
  isTogglingMonitor,
  monitorError,
  isExpanded,
  onToggleMonitor,
  onClear,
  onDismissError,
  onToggleExpanded,
  onClose,
}: BrokerSysPanelProps) {
  const { t } = useI18n();
  const showToast = useAppToast();

  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [search, setSearch] = useState("");

  const overview = useMemo(
    () => parseBrokerSysOverview(entries.values(), selectedNode),
    [entries, selectedNode],
  );

  const nodeOptions = useMemo(
    () => overview.nodes.map((node) => ({ value: node, label: node })),
    [overview.nodes],
  );

  const loadLabelMap: Record<BrokerSysLoadRow["id"], string> = useMemo(
    () => ({
      messagesReceived: t("sys.load.messagesReceived"),
      messagesSent: t("sys.load.messagesSent"),
      publishReceived: t("sys.load.publishReceived"),
      publishSent: t("sys.load.publishSent"),
      bytesReceived: t("sys.load.bytesReceived"),
      bytesSent: t("sys.load.bytesSent"),
      connections: t("sys.load.connections"),
      sockets: t("sys.load.sockets"),
    }),
    [t],
  );

  const categoryOptions = useMemo<Array<{ id: CategoryFilter; label: string; count: number }>>(
    () => [
      { id: "all", label: t("sys.catAll"), count: overview.totalTopics },
      { id: "broker", label: t("sys.catBroker"), count: overview.categoryCounts.broker },
      { id: "clients", label: t("sys.catClients"), count: overview.categoryCounts.clients },
      { id: "messages", label: t("sys.catMessages"), count: overview.categoryCounts.messages },
      { id: "load", label: t("sys.catLoad"), count: overview.categoryCounts.load },
      { id: "memory", label: t("sys.catMemory"), count: overview.categoryCounts.memory },
      { id: "other", label: t("sys.catOther"), count: overview.categoryCounts.other },
    ],
    [overview.categoryCounts, overview.totalTopics, t],
  );

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return overview.entries.filter((entry) => {
      if (categoryFilter !== "all" && entry.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        entry.topic.toLowerCase().includes(q) ||
        entry.shortPath.toLowerCase().includes(q) ||
        entry.value.toLowerCase().includes(q)
      );
    });
  }, [categoryFilter, overview.entries, search]);

  async function handleCopyTopic(topic: string) {
    try {
      await navigator.clipboard.writeText(topic);
      showToast({
        body: t("sys.copiedToast", { topic }),
        type: "info",
        uniqueID: "sys-copy-topic",
      });
    } catch {
      // Ignore clipboard write failures outside secure focus contexts.
    }
  }

  const hasClientsCard =
    overview.clientsConnected !== null ||
    overview.clientsTotal !== null ||
    overview.clientsMax !== null;
  const hasSubsOrRetainedCard =
    overview.subscriptionsCount !== null || overview.retainedCount !== null;
  const hasMessagesCard =
    overview.messagesReceived !== null ||
    overview.messagesSent !== null ||
    overview.messagesStored !== null ||
    overview.messagesDropped !== null;
  const hasTrafficCard = overview.bytesReceived !== null || overview.bytesSent !== null;
  const hasMemoryCard = overview.heapCurrentBytes !== null || overview.heapMaxBytes !== null;

  const errorBanner = monitorError ? (
    <div className="sys-error-banner" role="alert">
      <div className="sys-error-banner-head">
        <div className="sys-error-banner-title">
          <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
          <span>{t("sys.errorBannerTitle")}</span>
        </div>
        <div className="sys-error-banner-actions">
          <Button
            label={t("sys.retry")}
            variant="secondary"
            size="sm"
            isDisabled={!isConnected}
            isLoading={isTogglingMonitor}
            onClick={() => onToggleMonitor(true)}
          />
          <Button
            label={t("sys.dismissError")}
            icon={<X size={13} strokeWidth={1.8} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isIconOnly
            onClick={onDismissError}
          />
        </div>
      </div>
      <div className="sys-error-detail">{monitorError}</div>
      <div className="sys-error-hints-title">{t("sys.errorHintsTitle")}</div>
      <ul className="sys-error-hints">
        <li>{t("sys.errorHintAcl")}</li>
        <li>{t("sys.errorHintDisabled")}</li>
        <li>{t("sys.errorHintAccount")}</li>
      </ul>
    </div>
  ) : null;

  return (
    <section className={`sys-panel${isExpanded ? " is-expanded" : ""}`} aria-label={t("sys.title")}>
      <div className="sys-panel-header">
        <div className="sys-panel-header-left">
          <Activity size={14} strokeWidth={1.9} className="sys-header-icon" aria-hidden="true" />
          <span className="sys-header-title">{t("sys.title")}</span>

          {overview.version ? (
            <Badge variant="info" label={overview.version} />
          ) : overview.sysDescr ? (
            <Badge variant="neutral" label={overview.sysDescr} />
          ) : null}

          {overview.uptimeFormatted ? (
            <span className="sys-uptime-pill" title={overview.uptimeRaw ?? undefined}>
              <Clock size={11} strokeWidth={1.8} aria-hidden="true" />
              <span>
                {t("sys.uptime")}: {overview.uptimeFormatted}
              </span>
            </span>
          ) : null}

          {overview.nodes.length > 1 && overview.activeNode ? (
            <Selector
              label={t("sys.nodeLabel")}
              isLabelHidden
              size="sm"
              width={176}
              options={nodeOptions}
              value={overview.activeNode}
              onChange={(value) => setSelectedNode(value)}
            />
          ) : null}

          {overview.totalTopics > 0 ? (
            <Badge
              variant="neutral"
              label={t("sys.metricCount", { count: overview.totalTopics })}
            />
          ) : null}

          {isMonitoring ? <Badge variant="success" label={t("sys.monitoringBadge")} /> : null}
        </div>

        <div className="sys-panel-header-right">
          <Button
            label={isMonitoring ? t("sys.monitorStop") : t("sys.monitorStart")}
            icon={
              isMonitoring ? (
                <Square size={11} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Play size={11} strokeWidth={2} aria-hidden="true" />
              )
            }
            variant={isMonitoring ? "secondary" : "primary"}
            size="sm"
            isDisabled={!isConnected}
            isLoading={isTogglingMonitor}
            onClick={() => onToggleMonitor(!isMonitoring)}
          />

          <Tooltip content={t("sys.clearSnapshot")} placement="below">
            <Button
              label={t("sys.clearSnapshot")}
              icon={<Trash2 size={13} strokeWidth={1.7} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              isDisabled={overview.totalTopics === 0}
              onClick={onClear}
            />
          </Tooltip>

          <Tooltip content={isExpanded ? t("sys.restore") : t("sys.expand")} placement="below">
            <Button
              label={isExpanded ? t("sys.restore") : t("sys.expand")}
              icon={
                isExpanded ? (
                  <Minimize2 size={13} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Maximize2 size={13} strokeWidth={1.75} aria-hidden="true" />
                )
              }
              variant="ghost"
              size="sm"
              isIconOnly
              onClick={onToggleExpanded}
            />
          </Tooltip>

          <Tooltip content={t("sys.close")} placement="below">
            <Button
              label={t("sys.close")}
              icon={<X size={14} strokeWidth={1.8} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              onClick={onClose}
            />
          </Tooltip>
        </div>
      </div>

      {overview.totalTopics === 0 && !monitorError ? (
        <div className="sys-empty">
          <EmptyState
            isCompact
            icon={<Activity size={20} strokeWidth={1.6} aria-hidden="true" />}
            title={
              !isConnected
                ? t("sys.emptyDisconnectedTitle")
                : isMonitoring
                  ? t("sys.emptyWaitingTitle")
                  : t("sys.emptyIdleTitle")
            }
            description={
              !isConnected
                ? t("sys.emptyDisconnectedDesc")
                : isMonitoring
                  ? t("sys.emptyWaitingDesc")
                  : t("sys.emptyIdleDesc")
            }
            actions={
              isConnected && !isMonitoring ? (
                <Button
                  label={t("sys.monitorStart")}
                  variant="primary"
                  size="sm"
                  isLoading={isTogglingMonitor}
                  onClick={() => onToggleMonitor(true)}
                />
              ) : undefined
            }
          />
        </div>
      ) : overview.totalTopics === 0 ? (
        <div className="sys-panel-body">{errorBanner}</div>
      ) : (
        <div className="sys-panel-body">
          {errorBanner}
          {/* Structured KPI Cards */}
          {(hasClientsCard ||
            hasSubsOrRetainedCard ||
            hasMessagesCard ||
            hasTrafficCard ||
            hasMemoryCard) && (
            <div className="sys-kpi-grid">
              {hasClientsCard ? (
                <div className="sys-kpi-card">
                  <div className="sys-kpi-label">{t("sys.kpiClients")}</div>
                  <div className="sys-kpi-value">
                    {overview.clientsConnected !== null
                      ? formatSysCount(overview.clientsConnected)
                      : "-"}
                  </div>
                  <div className="sys-kpi-sub">
                    {overview.clientsTotal !== null || overview.clientsDisconnected !== null
                      ? t("sys.kpiClientsSub", {
                          total:
                            overview.clientsTotal !== null
                              ? formatSysCount(overview.clientsTotal)
                              : "-",
                          disconnected:
                            overview.clientsDisconnected !== null
                              ? formatSysCount(overview.clientsDisconnected)
                              : "-",
                        })
                      : null}
                    {overview.clientsMax !== null ? (
                      <span>
                        {overview.clientsTotal !== null ? " · " : ""}
                        {t("sys.kpiClientsMax", { max: formatSysCount(overview.clientsMax) })}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {hasSubsOrRetainedCard ? (
                <div className="sys-kpi-card">
                  <div className="sys-kpi-label">{t("sys.kpiSubscriptions")}</div>
                  <div className="sys-kpi-value">
                    {overview.subscriptionsCount !== null
                      ? formatSysCount(overview.subscriptionsCount)
                      : "-"}
                  </div>
                  <div className="sys-kpi-sub">
                    {overview.retainedCount !== null
                      ? t("sys.kpiRetained", { count: formatSysCount(overview.retainedCount) })
                      : overview.timestampText ?? "-"}
                  </div>
                </div>
              ) : null}

              {hasMessagesCard ? (
                <div className="sys-kpi-card">
                  <div className="sys-kpi-label">{t("sys.kpiMessages")}</div>
                  <div className="sys-kpi-pair">
                    <span>
                      {t("sys.kpiMsgIn")}:{" "}
                      <strong>
                        {overview.messagesReceived !== null
                          ? formatSysCount(overview.messagesReceived)
                          : "-"}
                      </strong>
                    </span>
                    <span>
                      {t("sys.kpiMsgOut")}:{" "}
                      <strong>
                        {overview.messagesSent !== null ? formatSysCount(overview.messagesSent) : "-"}
                      </strong>
                    </span>
                  </div>
                  <div className="sys-kpi-sub">
                    {overview.messagesStored !== null
                      ? `${t("sys.kpiMsgStored")}: ${formatSysCount(overview.messagesStored)}`
                      : null}
                    {overview.messagesDropped !== null
                      ? `${overview.messagesStored !== null ? " · " : ""}${t("sys.kpiMsgDropped")}: ${formatSysCount(overview.messagesDropped)}`
                      : null}
                  </div>
                </div>
              ) : null}

              {hasTrafficCard ? (
                <div className="sys-kpi-card">
                  <div className="sys-kpi-label">{t("sys.kpiTraffic")}</div>
                  <div className="sys-kpi-pair">
                    <span>
                      {t("sys.kpiMsgIn")}:{" "}
                      <strong>
                        {overview.bytesReceived !== null
                          ? formatSysBytes(overview.bytesReceived)
                          : "-"}
                      </strong>
                    </span>
                    <span>
                      {t("sys.kpiMsgOut")}:{" "}
                      <strong>
                        {overview.bytesSent !== null ? formatSysBytes(overview.bytesSent) : "-"}
                      </strong>
                    </span>
                  </div>
                  <div className="sys-kpi-sub">
                    {overview.lastUpdatedMs
                      ? `${t("sys.lastUpdated")}: ${formatTimestamp(overview.lastUpdatedMs).slice(11)}`
                      : "-"}
                  </div>
                </div>
              ) : null}

              {hasMemoryCard ? (
                <div className="sys-kpi-card">
                  <div className="sys-kpi-label">{t("sys.kpiMemory")}</div>
                  <div className="sys-kpi-value">
                    {overview.heapCurrentBytes !== null
                      ? formatSysBytes(overview.heapCurrentBytes)
                      : "-"}
                  </div>
                  <div className="sys-kpi-sub">
                    {overview.heapMaxBytes !== null
                      ? t("sys.kpiHeapMax", { max: formatSysBytes(overview.heapMaxBytes) })
                      : "-"}
                  </div>
                </div>
              ) : null}
            </div>
          )}

          {/* 1m / 5m / 15m Throughput Load Matrix */}
          {overview.loadRates.length > 0 ? (
            <div className="sys-section">
              <div className="sys-section-title">{t("sys.loadTitle")}</div>
              <div className="sys-table-wrap">
                <table className="sys-load-table">
                  <thead>
                    <tr>
                      <th>{t("sys.loadMetric")}</th>
                      <th>{t("sys.load1m")}</th>
                      <th>{t("sys.load5m")}</th>
                      <th>{t("sys.load15m")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.loadRates.map((row) => (
                      <tr key={row.id}>
                        <td>{loadLabelMap[row.id]}</td>
                        <td>{formatLoadCell(row.m1, row.unit)}</td>
                        <td>{formatLoadCell(row.m5, row.unit)}</td>
                        <td>{formatLoadCell(row.m15, row.unit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* Full Structured $SYS Topics Explorer */}
          <div className="sys-section">
            <div className="sys-topics-toolbar">
              <div className="sys-cat-pills" role="tablist" aria-label={t("sys.title")}>
                {categoryOptions.map((cat) => {
                  if (cat.id !== "all" && cat.count === 0) return null;
                  const active = categoryFilter === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`sys-cat-pill${active ? " is-active" : ""}`}
                      onClick={() => setCategoryFilter(cat.id)}
                    >
                      <span>{cat.label}</span>
                      <span className="sys-cat-count">{cat.count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="sys-search-box">
                <TextInput
                  type="search"
                  size="sm"
                  label={t("sys.searchPlaceholder")}
                  isLabelHidden
                  hasClear
                  placeholder={t("sys.searchPlaceholder")}
                  startIcon={<Search size={13} strokeWidth={1.7} aria-hidden="true" />}
                  value={search}
                  onChange={(value) => setSearch(value)}
                />
              </div>
            </div>

            {filteredEntries.length === 0 ? (
              <div className="sys-no-matches">{t("sys.noMatchingEntries")}</div>
            ) : (
              <div className="sys-table-wrap sys-topics-table-wrap">
                <table className="sys-topics-table">
                  <thead>
                    <tr>
                      <th>{t("sys.colTopic")}</th>
                      <th>{t("sys.colValue")}</th>
                      <th>{t("sys.colUpdates")}</th>
                      <th>{t("sys.colUpdated")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEntries.map((entry) => (
                      <tr key={entry.topic}>
                        <td>
                          <button
                            type="button"
                            className="sys-topic-copy-btn"
                            title={`${entry.topic} — ${t("sys.copyTopicTooltip")}`}
                            onClick={() => void handleCopyTopic(entry.topic)}
                          >
                            <span className="sys-topic-name">{entry.topic}</span>
                            <Copy size={11} strokeWidth={1.7} className="sys-topic-copy-icon" aria-hidden="true" />
                          </button>
                        </td>
                        <td className="sys-value-cell">
                          <span className="sys-entry-value" title={entry.value}>
                            {formatEntryDisplayValue(entry)}
                          </span>
                          {entry.delta !== null && entry.delta !== 0 ? (
                            <span
                              className={`sys-delta ${entry.delta > 0 ? "is-pos" : "is-neg"}`}
                            >
                              {formatNumericDelta(entry.delta)}
                            </span>
                          ) : null}
                          {entry.retained ? (
                            <span className="sys-retained-tag">{t("sys.retained")}</span>
                          ) : null}
                        </td>
                        <td className="sys-num-cell">{entry.updateCount}</td>
                        <td className="sys-time-cell">
                          {formatTimestamp(entry.updatedAtMs).slice(11)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
