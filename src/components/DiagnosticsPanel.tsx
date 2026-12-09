import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  Info,
  Maximize2,
  Minimize2,
  Stethoscope,
  Trash2,
  X,
} from "lucide-react";
import { isMyGo } from "mygo-runtime";
import { useMemo, useState } from "react";
import {
  type DiagnosticConnectionSummary,
  type DiagnosticFilterMode,
  filterDiagnostics,
  formatDiagnosticsReportJson,
  formatDiagnosticsReportMarkdown,
  formatDiagTimestamp,
  formatReasonCodeHex,
} from "../lib/diagnostics";
import { type I18nKey, useI18n } from "../lib/i18n";
import { useAppToast } from "../lib/toast";
import type { ConnectionDiagnosticEvent } from "../lib/types";
import { System } from "../mygo";

interface DiagnosticsPanelProps {
  connection: DiagnosticConnectionSummary;
  events: ConnectionDiagnosticEvent[];
  isExpanded: boolean;
  onClear: () => void;
  onToggleExpanded: () => void;
  onClose: () => void;
}

const STAGE_LABEL_KEYS: Record<string, I18nKey> = {
  dial: "diag.stage.dial",
  connack: "diag.stage.connack",
  subscribe: "diag.stage.subscribe",
  unsubscribe: "diag.stage.unsubscribe",
  reconnect: "diag.stage.reconnect",
  disconnect: "diag.stage.disconnect",
  error: "diag.stage.error",
};

function levelIcon(level: string) {
  if (level === "error") {
    return <AlertCircle size={13} strokeWidth={2} className="diag-icon is-error" aria-hidden="true" />;
  }
  if (level === "warn") {
    return <AlertCircle size={13} strokeWidth={2} className="diag-icon is-warn" aria-hidden="true" />;
  }
  if (level === "success") {
    return <CheckCircle2 size={13} strokeWidth={2} className="diag-icon is-success" aria-hidden="true" />;
  }
  return <Info size={13} strokeWidth={1.9} className="diag-icon is-info" aria-hidden="true" />;
}

function triggerWebDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function DiagnosticsPanel({
  connection,
  events,
  isExpanded,
  onClear,
  onToggleExpanded,
  onClose,
}: DiagnosticsPanelProps) {
  const { locale, t } = useI18n();
  const showToast = useAppToast();
  const [filterMode, setFilterMode] = useState<DiagnosticFilterMode>("all");

  const errorEvents = useMemo(() => filterDiagnostics(events, "errors"), [events]);
  const visibleEvents = useMemo(
    () => filterDiagnostics(events, filterMode),
    [events, filterMode],
  );

  async function handleExport(format: "md" | "json") {
    const safeName =
      connection.name
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "") || `connection-${connection.id}`;
    const ext = format === "md" ? "md" : "json";
    const defaultName = `${safeName}-diagnostics.${ext}`;
    const content =
      format === "md"
        ? formatDiagnosticsReportMarkdown(connection, events, locale)
        : formatDiagnosticsReportJson(connection, events);

    try {
      if (!isMyGo()) {
        triggerWebDownload(
          defaultName,
          content,
          format === "md" ? "text/markdown;charset=utf-8" : "application/json;charset=utf-8",
        );
        showToast({ type: "info", body: t("diag.exportSuccess", { path: defaultName }) });
        return;
      }
      const res = await System.saveTextFile({
        title: format === "md" ? t("diag.exportMdTitle") : t("diag.exportJsonTitle"),
        defaultName,
        extension: ext,
        content,
      });
      if (res.saved) {
        showToast({ type: "info", body: t("diag.exportSuccess", { path: res.path }) });
      }
    } catch (err) {
      showToast({
        type: "error",
        body: t("diag.exportFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
      });
    }
  }

  return (
    <section className={`sys-panel diag-panel${isExpanded ? " is-expanded" : ""}`}>
      <div className="sys-panel-header">
        <div className="sys-panel-header-left">
          <Stethoscope size={14} strokeWidth={1.85} className="sys-panel-icon" aria-hidden="true" />
          <span className="sys-panel-title">{t("diag.title")}</span>

          <SegmentedControl
            label={t("diag.title")}
            size="sm"
            value={filterMode}
            onChange={(val) => {
              if (val === "all" || val === "errors") {
                setFilterMode(val);
              }
            }}
          >
            <SegmentedControlItem
              value="all"
              label={t("diag.filterAll", { count: events.length })}
            />
            <SegmentedControlItem
              value="errors"
              label={t("diag.filterErrors", { count: errorEvents.length })}
            />
          </SegmentedControl>
        </div>

        <div className="sys-panel-header-right">
          <Button
            label={t("diag.exportMd")}
            icon={<FileText size={12} strokeWidth={1.8} aria-hidden="true" />}
            variant="secondary"
            size="sm"
            isDisabled={events.length === 0}
            onClick={() => void handleExport("md")}
          />

          <Button
            label={t("diag.exportJson")}
            icon={<FileCode2 size={12} strokeWidth={1.8} aria-hidden="true" />}
            variant="secondary"
            size="sm"
            isDisabled={events.length === 0}
            onClick={() => void handleExport("json")}
          />

          <Tooltip content={t("diag.clear")} placement="below">
            <Button
              label={t("diag.clear")}
              icon={<Trash2 size={13} strokeWidth={1.7} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              isDisabled={events.length === 0}
              onClick={onClear}
            />
          </Tooltip>

          <Tooltip content={isExpanded ? t("diag.restore") : t("diag.expand")} placement="below">
            <Button
              label={isExpanded ? t("diag.restore") : t("diag.expand")}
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

          <Tooltip content={t("diag.close")} placement="below">
            <Button
              label={t("diag.close")}
              icon={<X size={14} strokeWidth={1.8} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              onClick={onClose}
            />
          </Tooltip>
        </div>
      </div>

      {visibleEvents.length === 0 ? (
        <div className="sys-empty">
          <EmptyState
            isCompact
            icon={<Download size={18} strokeWidth={1.6} aria-hidden="true" />}
            title={events.length === 0 ? t("diag.emptyTitle") : t("diag.emptyFilteredTitle")}
            description={events.length === 0 ? t("diag.emptyDesc") : t("diag.emptyFilteredDesc")}
          />
        </div>
      ) : (
        <div className="diag-timeline">
          {visibleEvents.map((ev) => {
            const stageKey = STAGE_LABEL_KEYS[ev.stage];
            const stageLabel = stageKey ? t(stageKey) : ev.stage.toUpperCase();
            const isBadReason = ev.reasonCode !== undefined && ev.reasonCode >= 0x80;
            return (
              <div key={ev.id} className={`diag-event is-${ev.level || "info"}`}>
                <div className="diag-event-top">
                  <span className="diag-event-dot">{levelIcon(ev.level)}</span>
                  <time className="diag-event-time">{formatDiagTimestamp(ev.timestampMs)}</time>
                  <span className={`diag-stage-pill is-${ev.stage}`}>{stageLabel}</span>
                  <span className="diag-event-summary">{ev.summary}</span>

                  <div className="diag-event-badges">
                    {ev.reasonCode !== undefined ? (
                      <Badge
                        variant={isBadReason ? "error" : "neutral"}
                        label={`${formatReasonCodeHex(ev.reasonCode)}${
                          ev.reasonName ? ` · ${ev.reasonName}` : ""
                        }`}
                      />
                    ) : null}
                    {ev.durationMs !== undefined ? (
                      <span className="diag-latency-pill">{ev.durationMs}ms</span>
                    ) : null}
                  </div>
                </div>

                {ev.reasonString || ev.detail ? (
                  <div className="diag-event-detail">
                    {ev.reasonString ? (
                      <span className="diag-reason-str">{ev.reasonString}</span>
                    ) : null}
                    {ev.detail ? <span className="diag-detail-text">{ev.detail}</span> : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
