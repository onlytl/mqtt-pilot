import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Popover } from "@astryxdesign/core/Popover";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  Check,
  LineChart,
  Maximize2,
  Minimize2,
  Percent,
  Pin,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import {
  buildTopicTimeSeries,
  CHART_SERIES_COLORS,
  computeNiceYBounds,
  computeShortFieldNames,
  formatChartNumber,
  formatChartTimeLabel,
  summarizeChartTopics,
  type ChartFieldSeries,
} from "../lib/messageChart";
import { formatNumericDelta } from "../lib/messageDiff";
import { formatTimestamp } from "../lib/mqttTopic";
import type { MqttMessage } from "../lib/types";

interface MessageChartPanelProps {
  messages: readonly MqttMessage[];
  selectedTopic: string | null;
  onSelectTopic: (topic: string) => void;
  isExpanded: boolean;
  onToggleExpanded: () => void;
  onClose: () => void;
}

type PointWindow = 50 | 100 | 200 | 500;

const PAD_LEFT = 54;
const PAD_RIGHT = 16;
const PAD_TOP = 12;
const PAD_BOTTOM = 24;

export function MessageChartPanel({
  messages,
  selectedTopic,
  onSelectTopic,
  isExpanded,
  onToggleExpanded,
  onClose,
}: MessageChartPanelProps) {
  const { t } = useI18n();
  const gradientId = useId();
  const svgWrapRef = useRef<HTMLDivElement>(null);
  const tooltipBodyRef = useRef<HTMLDivElement>(null);

  const [maxPoints, setMaxPoints] = useState<PointWindow>(200);
  const [normalizeScale, setNormalizeScale] = useState(false);
  const [selectedFieldsByTopic, setSelectedFieldsByTopic] = useState<Record<string, string[]>>({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const [fieldSearch, setFieldSearch] = useState("");
  const [hoverTs, setHoverTs] = useState<number | null>(null);
  const [pinnedTs, setPinnedTs] = useState<number | null>(null);
  const [plotSize, setPlotSize] = useState({ width: 640, height: 168 });

  useEffect(() => {
    const el = svgWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPlotSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const topicSummaries = useMemo(() => summarizeChartTopics(messages), [messages]);

  const activeTopic = useMemo(() => {
    if (selectedTopic && topicSummaries.some((s) => s.topic === selectedTopic)) {
      return selectedTopic;
    }
    return topicSummaries[0]?.topic ?? null;
  }, [selectedTopic, topicSummaries]);

  const timeSeries = useMemo(() => {
    if (!activeTopic) return null;
    return buildTopicTimeSeries(messages, activeTopic, maxPoints);
  }, [activeTopic, maxPoints, messages]);

  useEffect(() => {
    setFieldSearch("");
    setPickerOpen(false);
    setPinnedTs(null);
    setHoverTs(null);
  }, [activeTopic]);

  const { commonPrefix, shortNames } = useMemo(
    () => computeShortFieldNames(timeSeries?.fields ?? []),
    [timeSeries],
  );

  const changedFields = useMemo(() => {
    if (!timeSeries) return [];
    return timeSeries.fields.filter((f) => {
      const s = timeSeries.seriesMap.get(f);
      return Boolean(s && (s.min !== s.max || (s.delta !== null && s.delta !== 0)));
    });
  }, [timeSeries]);

  const filteredPickerFields = useMemo(() => {
    if (!timeSeries) return [];
    const q = fieldSearch.trim().toLowerCase();
    if (!q) return timeSeries.fields;
    return timeSeries.fields.filter((f) => {
      const short = shortNames.get(f) ?? f;
      return f.toLowerCase().includes(q) || short.toLowerCase().includes(q);
    });
  }, [fieldSearch, shortNames, timeSeries]);

  const fieldColorMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!timeSeries) return map;
    timeSeries.fields.forEach((field, idx) => {
      map.set(field, CHART_SERIES_COLORS[idx % CHART_SERIES_COLORS.length]!);
    });
    return map;
  }, [timeSeries]);

  const activeFields = useMemo(() => {
    if (!timeSeries || !activeTopic) return [];
    const saved = selectedFieldsByTopic[activeTopic];
    if (saved !== undefined) {
      const validSet = new Set(timeSeries.fields);
      return saved.filter((f) => validSet.has(f));
    }
    return timeSeries.fields.slice(0, 3);
  }, [activeTopic, selectedFieldsByTopic, timeSeries]);

  const activeSeriesList = useMemo<ChartFieldSeries[]>(() => {
    if (!timeSeries) return [];
    const out: ChartFieldSeries[] = [];
    for (const field of activeFields) {
      const s = timeSeries.seriesMap.get(field);
      if (s && s.points.length > 0) out.push(s);
    }
    return out;
  }, [activeFields, timeSeries]);

  const topicOptions = useMemo(
    () =>
      topicSummaries.map((item) => ({
        value: item.topic,
        label: `${item.topic} (${item.sampleCount})`,
      })),
    [topicSummaries],
  );

  const windowOptions = useMemo(
    () =>
      ([50, 100, 200, 500] as const).map((n) => ({
        value: String(n),
        label: t("chart.pointsOption", { count: n }),
      })),
    [t],
  );

  const allSelected = Boolean(
    timeSeries && timeSeries.fields.length > 0 && activeFields.length === timeSeries.fields.length,
  );

  function toggleField(field: string) {
    if (!activeTopic || !timeSeries) return;
    setSelectedFieldsByTopic((prev) => {
      const base = prev[activeTopic] ?? timeSeries.fields.slice(0, 3);
      const exists = base.includes(field);
      const next = exists ? base.filter((f) => f !== field) : [...base, field];
      return { ...prev, [activeTopic]: next };
    });
  }

  function handleSelectAll(subset?: readonly string[]) {
    if (!activeTopic || !timeSeries) return;
    if (subset) {
      setSelectedFieldsByTopic((prev) => {
        const base = prev[activeTopic] ?? timeSeries.fields.slice(0, 3);
        const set = new Set([...base, ...subset]);
        return {
          ...prev,
          [activeTopic]: timeSeries.fields.filter((f) => set.has(f)),
        };
      });
      return;
    }
    setSelectedFieldsByTopic((prev) => ({
      ...prev,
      [activeTopic]: [...timeSeries.fields],
    }));
  }

  function handleClearSelection() {
    if (!activeTopic) return;
    setSelectedFieldsByTopic((prev) => ({
      ...prev,
      [activeTopic]: [],
    }));
  }

  function handleSelectChanged() {
    if (!activeTopic || changedFields.length === 0) return;
    setSelectedFieldsByTopic((prev) => ({
      ...prev,
      [activeTopic]: [...changedFields],
    }));
  }

  function handleSelectOnly(field: string) {
    if (!activeTopic) return;
    setSelectedFieldsByTopic((prev) => ({
      ...prev,
      [activeTopic]: [field],
    }));
  }

  const plotW = Math.max(40, plotSize.width - PAD_LEFT - PAD_RIGHT);
  const plotH = Math.max(40, plotSize.height - PAD_TOP - PAD_BOTTOM);

  const minTs = timeSeries?.minTimestampMs ?? 0;
  const maxTs = timeSeries?.maxTimestampMs ?? 0;
  const tsSpan = maxTs - minTs;
  const spansMultipleDays =
    minTs > 0 &&
    maxTs > 0 &&
    new Date(minTs).toDateString() !== new Date(maxTs).toDateString();

  function xFor(tsMs: number): number {
    if (tsSpan <= 0) {
      return PAD_LEFT + plotW * 0.5;
    }
    return PAD_LEFT + ((tsMs - minTs) / tsSpan) * plotW;
  }

  const yBounds = useMemo(() => {
    if (normalizeScale || activeSeriesList.length === 0) {
      return { min: 0, max: 100, ticks: [0, 25, 50, 75, 100] };
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of activeSeriesList) {
      if (s.min < lo) lo = s.min;
      if (s.max > hi) hi = s.max;
    }
    return computeNiceYBounds(lo, hi, 5);
  }, [activeSeriesList, normalizeScale]);

  function yForSeriesValue(val: number, series: ChartFieldSeries): number {
    if (normalizeScale) {
      const span = series.max - series.min;
      const ratio = span <= 0 ? 0.5 : (val - series.min) / span;
      return PAD_TOP + (1 - ratio) * plotH;
    }
    const span = yBounds.max - yBounds.min;
    const ratio = span <= 0 ? 0.5 : (val - yBounds.min) / span;
    return PAD_TOP + (1 - ratio) * plotH;
  }

  const allTimestamps = useMemo(() => {
    const set = new Set<number>();
    for (const s of activeSeriesList) {
      for (const pt of s.points) {
        set.add(pt.timestampMs);
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [activeSeriesList]);

  const xTicks = useMemo(() => {
    if (allTimestamps.length === 0 || tsSpan <= 0) {
      return minTs > 0 ? [{ ts: minTs, x: PAD_LEFT + plotW * 0.5 }] : [];
    }
    const tickCount = plotW >= 520 ? 5 : plotW >= 320 ? 3 : 2;
    const out: { ts: number; x: number }[] = [];
    for (let i = 0; i < tickCount; i += 1) {
      const ratio = i / (tickCount - 1);
      const ts = minTs + tsSpan * ratio;
      out.push({ ts, x: PAD_LEFT + ratio * plotW });
    }
    return out;
  }, [allTimestamps.length, minTs, plotW, tsSpan]);

  const renderedSeries = useMemo(() => {
    return activeSeriesList.map((series) => {
      const color = fieldColorMap.get(series.field) ?? CHART_SERIES_COLORS[0];
      const coords = series.points.map((pt) => ({
        x: xFor(pt.timestampMs),
        y: yForSeriesValue(pt.value, series),
        pt,
      }));
      const pathD = coords
        .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
        .join(" ");
      let areaD = "";
      if (activeSeriesList.length === 1 && coords.length >= 2) {
        const first = coords[0]!;
        const last = coords[coords.length - 1]!;
        const baselineY = (PAD_TOP + plotH).toFixed(1);
        areaD = `${pathD} L${last.x.toFixed(1)},${baselineY} L${first.x.toFixed(1)},${baselineY} Z`;
      }
      return { series, color, coords, pathD, areaD };
    });
  }, [activeSeriesList, fieldColorMap, normalizeScale, plotH, plotW, minTs, tsSpan, yBounds]);

  const activeTooltipTs = pinnedTs ?? hoverTs;
  const isTooltipPinned = pinnedTs !== null;
  const hasChartPlot = Boolean(timeSeries && topicSummaries.length > 0);

  useEffect(() => {
    if (activeSeriesList.length === 0) {
      setPinnedTs(null);
      setHoverTs(null);
    }
  }, [activeSeriesList.length]);

  useEffect(() => {
    if (pinnedTs === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinnedTs(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pinnedTs]);

  useEffect(() => {
    const wrap = svgWrapRef.current;
    if (!wrap) return;
    const handleWheel = (event: WheelEvent) => {
      const body = tooltipBodyRef.current;
      if (!body || body.scrollHeight <= body.clientHeight + 1) return;
      if (event.target instanceof Node && body.contains(event.target)) {
        return;
      }
      body.scrollTop += event.deltaY;
      event.preventDefault();
    };
    wrap.addEventListener("wheel", handleWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", handleWheel);
  }, [hasChartPlot]);

  const hoverEntry = useMemo(() => {
    if (activeTooltipTs === null || allTimestamps.length === 0) return null;
    const x = xFor(activeTooltipTs);
    const items = activeSeriesList
      .map((series) => {
        let matched = series.points.find((pt) => pt.timestampMs === activeTooltipTs);
        if (!matched && series.points.length > 0) {
          // Find nearest sample within series if timestamps differ slightly.
          let bestDist = Infinity;
          for (const pt of series.points) {
            const d = Math.abs(pt.timestampMs - activeTooltipTs);
            if (d < bestDist) {
              bestDist = d;
              matched = pt;
            }
          }
        }
        if (!matched) return null;
        return {
          field: series.field,
          color: fieldColorMap.get(series.field) ?? CHART_SERIES_COLORS[0],
          value: matched.value,
          y: yForSeriesValue(matched.value, series),
          x: xFor(matched.timestampMs),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    if (items.length === 0) return null;
    return { ts: activeTooltipTs, x, items };
  }, [activeSeriesList, activeTooltipTs, allTimestamps.length, fieldColorMap, minTs, normalizeScale, plotH, plotW, tsSpan, yBounds]);

  function resolveNearestTimestamp(clientX: number, rect: DOMRect): number | null {
    if (allTimestamps.length === 0) return null;
    const localX = clientX - rect.left;
    if (localX < PAD_LEFT - 12 || localX > plotSize.width - PAD_RIGHT + 12) {
      return null;
    }

    let nearest = allTimestamps[0]!;
    let bestDx = Math.abs(xFor(nearest) - localX);
    for (let i = 1; i < allTimestamps.length; i += 1) {
      const ts = allTimestamps[i]!;
      const dx = Math.abs(xFor(ts) - localX);
      if (dx < bestDx) {
        bestDx = dx;
        nearest = ts;
      }
    }
    return nearest;
  }

  function handleSvgPointerMove(event: React.MouseEvent<SVGSVGElement>) {
    if (pinnedTs !== null) return;
    setHoverTs(resolveNearestTimestamp(event.clientX, event.currentTarget.getBoundingClientRect()));
  }

  function handleSvgClick(event: React.MouseEvent<SVGSVGElement>) {
    const nearest = resolveNearestTimestamp(
      event.clientX,
      event.currentTarget.getBoundingClientRect(),
    );
    if (pinnedTs !== null) {
      setPinnedTs(null);
      setHoverTs(nearest);
      return;
    }
    const ts = nearest ?? hoverTs;
    if (ts !== null) {
      setPinnedTs(ts);
      setHoverTs(ts);
    }
  }

  function handleWrapMouseLeave() {
    if (pinnedTs === null) {
      setHoverTs(null);
    }
  }

  const singleSelectedSeries =
    activeSeriesList.length === 1 ? activeSeriesList[0] : undefined;

  return (
    <section
      className={`chart-panel${isExpanded ? " is-expanded" : ""}`}
      aria-label={t("chart.title")}
    >
      <div className="chart-panel-header">
        <div className="chart-panel-header-left">
          <LineChart size={14} strokeWidth={1.9} className="chart-header-icon" aria-hidden="true" />
          <span className="chart-header-title">{t("chart.title")}</span>

          {topicSummaries.length > 1 && activeTopic ? (
            <Selector
              label={t("chart.topicLabel")}
              isLabelHidden
              size="sm"
              width={240}
              options={topicOptions}
              value={activeTopic}
              onChange={(val) => {
                setHoverTs(null);
                onSelectTopic(val);
              }}
            />
          ) : activeTopic ? (
            <span className="chart-topic-pill" title={activeTopic}>
              {activeTopic}
            </span>
          ) : null}

          {timeSeries ? (
            <span className="chart-frames-badge">
              {t("chart.framesCount", { count: timeSeries.totalFrames })}
            </span>
          ) : null}
        </div>

        <div className="chart-panel-header-right">
          <Selector
            label={t("chart.pointsLabel")}
            isLabelHidden
            size="sm"
            width={102}
            options={windowOptions}
            value={String(maxPoints)}
            onChange={(val) => {
              const num = Number(val);
              if (num === 50 || num === 100 || num === 200 || num === 500) {
                setMaxPoints(num);
              }
            }}
          />

          <ToggleButton
            label={t("chart.normalize")}
            icon={<Percent size={12} strokeWidth={1.9} aria-hidden="true" />}
            size="sm"
            isPressed={normalizeScale}
            onPressedChange={setNormalizeScale}
            tooltip={t("chart.normalizeTooltip")}
          />

          <Tooltip content={isExpanded ? t("chart.restore") : t("chart.expand")} placement="below">
            <Button
              label={isExpanded ? t("chart.restore") : t("chart.expand")}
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

          <Tooltip content={t("chart.close")} placement="below">
            <Button
              label={t("chart.close")}
              icon={<X size={14} strokeWidth={1.8} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              onClick={onClose}
            />
          </Tooltip>
        </div>
      </div>

      {!timeSeries || topicSummaries.length === 0 ? (
        <div className="chart-empty">
          <EmptyState
            isCompact
            icon={<LineChart size={20} strokeWidth={1.6} aria-hidden="true" />}
            title={t("chart.emptyNoNumericTitle")}
            description={t("chart.emptyNoNumericDesc")}
          />
        </div>
      ) : (
        <>
          <div className="chart-field-bar">
            <div className="chart-field-controls">
              <Popover
                isOpen={pickerOpen}
                onOpenChange={setPickerOpen}
                placement="below"
                alignment="start"
                width={360}
                padding={0}
                label={t("chart.selectMetrics")}
                content={
                  <div className="chart-metric-popover">
                    <div className="chart-metric-popover-search">
                      <TextInput
                        type="search"
                        size="sm"
                        label={t("chart.selectMetrics")}
                        isLabelHidden
                        placeholder={t("chart.searchMetricsPlaceholder")}
                        startIcon={<Search size={13} strokeWidth={1.8} aria-hidden="true" />}
                        value={fieldSearch}
                        onChange={(val) => setFieldSearch(val)}
                      />
                    </div>

                    <div className="chart-metric-popover-actions">
                      <button
                        type="button"
                        className="chart-quick-btn"
                        onClick={() =>
                          handleSelectAll(fieldSearch.trim() ? filteredPickerFields : undefined)
                        }
                      >
                        {t("chart.selectAll")}
                      </button>
                      <button
                        type="button"
                        className="chart-quick-btn"
                        disabled={changedFields.length === 0}
                        onClick={handleSelectChanged}
                      >
                        {t("chart.selectChanged")}
                      </button>
                      <button
                        type="button"
                        className="chart-quick-btn"
                        disabled={activeFields.length === 0}
                        onClick={handleClearSelection}
                      >
                        {t("chart.clearAll")}
                      </button>
                    </div>

                    <div className="chart-metric-list">
                      {filteredPickerFields.length === 0 ? (
                        <div className="chart-metric-empty">{t("chart.noMatchingMetrics")}</div>
                      ) : (
                        filteredPickerFields.map((field) => {
                          const series = timeSeries.seriesMap.get(field);
                          if (!series) return null;
                          const selected = activeFields.includes(field);
                          const color = fieldColorMap.get(field) ?? CHART_SERIES_COLORS[0];
                          const shortName = shortNames.get(field) ?? field;
                          return (
                            <div
                              key={field}
                              className={`chart-metric-row${selected ? " is-selected" : ""}`}
                            >
                              <button
                                type="button"
                                className="chart-metric-toggle"
                                aria-pressed={selected}
                                title={field}
                                onClick={() => toggleField(field)}
                              >
                                <span
                                  className={`chart-metric-checkbox${selected ? " is-checked" : ""}`}
                                  aria-hidden="true"
                                >
                                  {selected ? <Check size={10} strokeWidth={2.5} /> : null}
                                </span>
                                <span
                                  className="chart-field-dot"
                                  style={{ backgroundColor: color }}
                                  aria-hidden="true"
                                />
                                <span className="chart-metric-name">{shortName}</span>
                                <span className="chart-metric-val-group">
                                  <span className="chart-field-val">
                                    {formatChartNumber(series.latest)}
                                  </span>
                                  {series.delta !== null && series.delta !== 0 ? (
                                    <span
                                      className={`chart-field-delta ${series.delta > 0 ? "is-pos" : "is-neg"}`}
                                    >
                                      {formatNumericDelta(series.delta)}
                                    </span>
                                  ) : null}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="chart-metric-only-btn"
                                onClick={() => handleSelectOnly(field)}
                              >
                                {t("chart.onlyThis")}
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                }
              >
                <Button
                  label={t("chart.metricsBtn", {
                    selected: activeFields.length,
                    total: timeSeries.fields.length,
                  })}
                  icon={<SlidersHorizontal size={12} strokeWidth={1.8} aria-hidden="true" />}
                  variant="secondary"
                  size="sm"
                />
              </Popover>

              {!allSelected ? (
                <button
                  type="button"
                  className="chart-quick-btn"
                  onClick={() => handleSelectAll()}
                >
                  {t("chart.selectAll")}
                </button>
              ) : (
                <button
                  type="button"
                  className="chart-quick-btn"
                  onClick={handleClearSelection}
                >
                  {t("chart.clearAll")}
                </button>
              )}

              {commonPrefix ? (
                <span className="chart-prefix-tag" title={commonPrefix}>
                  {commonPrefix}
                </span>
              ) : null}
            </div>

            <div className="chart-selected-chips">
              {activeFields.map((field) => {
                const series = timeSeries.seriesMap.get(field);
                if (!series) return null;
                const color = fieldColorMap.get(field) ?? CHART_SERIES_COLORS[0];
                const shortName = shortNames.get(field) ?? field;
                return (
                  <button
                    key={field}
                    type="button"
                    aria-pressed
                    aria-label={t("chart.removeMetric", { field })}
                    title={field}
                    className="chart-field-chip is-selected"
                    onClick={() => toggleField(field)}
                  >
                    <span
                      className="chart-field-dot"
                      style={{ backgroundColor: color }}
                      aria-hidden="true"
                    />
                    <span className="chart-field-name">{shortName}</span>
                    <span className="chart-field-val">{formatChartNumber(series.latest)}</span>
                    {series.delta !== null && series.delta !== 0 ? (
                      <span
                        className={`chart-field-delta ${series.delta > 0 ? "is-pos" : "is-neg"}`}
                      >
                        {formatNumericDelta(series.delta)}
                      </span>
                    ) : null}
                    <X className="chart-chip-remove" size={11} strokeWidth={2} aria-hidden="true" />
                  </button>
                );
              })}
            </div>

            {singleSelectedSeries ? (
              <div className="chart-stats-strip">
                <span>
                  {t("chart.statMin")}: <strong>{formatChartNumber(singleSelectedSeries.min)}</strong>
                </span>
                <span>
                  {t("chart.statAvg")}: <strong>{formatChartNumber(singleSelectedSeries.avg)}</strong>
                </span>
                <span>
                  {t("chart.statMax")}: <strong>{formatChartNumber(singleSelectedSeries.max)}</strong>
                </span>
              </div>
            ) : null}
          </div>

          <div ref={svgWrapRef} className="chart-svg-wrap" onMouseLeave={handleWrapMouseLeave}>
            {activeSeriesList.length === 0 ? (
              <div className="chart-empty-inline">{t("chart.emptyNoFields")}</div>
            ) : (
              <>
                <svg
                  className="chart-svg"
                  width={plotSize.width}
                  height={plotSize.height}
                  viewBox={`0 0 ${plotSize.width} ${plotSize.height}`}
                  onMouseMove={handleSvgPointerMove}
                  onClick={handleSvgClick}
                >
                  {renderedSeries.length === 1 && renderedSeries[0]!.areaD ? (
                    <defs>
                      <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={renderedSeries[0]!.color} stopOpacity="0.22" />
                        <stop offset="100%" stopColor={renderedSeries[0]!.color} stopOpacity="0.01" />
                      </linearGradient>
                    </defs>
                  ) : null}

                  {/* Horizontal Y-axis grid & labels */}
                  {yBounds.ticks.map((tick) => {
                    const span = yBounds.max - yBounds.min;
                    const ratio = span <= 0 ? 0.5 : (tick - yBounds.min) / span;
                    const y = PAD_TOP + (1 - ratio) * plotH;
                    const label = normalizeScale ? `${tick}%` : formatChartNumber(tick);
                    return (
                      <g key={tick}>
                        <line
                          className="chart-grid-line"
                          x1={PAD_LEFT}
                          x2={plotSize.width - PAD_RIGHT}
                          y1={y}
                          y2={y}
                        />
                        <text
                          className="chart-axis-text"
                          x={PAD_LEFT - 7}
                          y={y + 3.5}
                          textAnchor="end"
                        >
                          {label}
                        </text>
                      </g>
                    );
                  })}

                  {/* Vertical X-axis timestamps */}
                  {xTicks.map((tick, idx) => (
                    <g key={`${idx}:${tick.ts}`}>
                      <line
                        className="chart-grid-line is-vertical"
                        x1={tick.x}
                        x2={tick.x}
                        y1={PAD_TOP}
                        y2={PAD_TOP + plotH}
                      />
                      <text
                        className="chart-axis-text"
                        x={tick.x}
                        y={plotSize.height - 6}
                        textAnchor={
                          xTicks.length === 1
                            ? "middle"
                            : idx === 0
                              ? "start"
                              : idx === xTicks.length - 1
                                ? "end"
                                : "middle"
                        }
                      >
                        {formatChartTimeLabel(tick.ts, spansMultipleDays)}
                      </text>
                    </g>
                  ))}

                  {/* Area fill for single-series focus */}
                  {renderedSeries.length === 1 && renderedSeries[0]!.areaD ? (
                    <path d={renderedSeries[0]!.areaD} fill={`url(#${gradientId})`} />
                  ) : null}

                  {/* Polylines & small data markers */}
                  {renderedSeries.map(({ series, color, coords, pathD }) => (
                    <g key={series.field}>
                      {coords.length >= 2 ? (
                        <path
                          d={pathD}
                          fill="none"
                          stroke={color}
                          strokeWidth={1.9}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ) : null}
                      {coords.length <= 60
                        ? coords.map((c) => (
                            <circle
                              key={`${series.field}:${c.pt.messageId}`}
                              cx={c.x}
                              cy={c.y}
                              r={coords.length === 1 ? 4 : 2.3}
                              fill={color}
                            />
                          ))
                        : null}
                    </g>
                  ))}

                  {/* Interactive hover crosshair & active points */}
                  {hoverEntry ? (
                    <g className="chart-crosshair-group">
                      <line
                        className={`chart-crosshair${isTooltipPinned ? " is-pinned" : ""}`}
                        x1={hoverEntry.x}
                        x2={hoverEntry.x}
                        y1={PAD_TOP}
                        y2={PAD_TOP + plotH}
                      />
                      {hoverEntry.items.map((item) => (
                        <circle
                          key={`hover:${item.field}`}
                          cx={item.x}
                          cy={item.y}
                          r={4}
                          fill={item.color}
                          stroke="var(--color-background-surface)"
                          strokeWidth={1.6}
                        />
                      ))}
                    </g>
                  ) : null}
                </svg>

                {timeSeries.totalFrames === 1 ? (
                  <div className="chart-single-hint">{t("chart.singlePointHint")}</div>
                ) : null}

                {hoverEntry ? (
                  <div
                    className={`chart-tooltip${isTooltipPinned ? " is-pinned" : ""}`}
                    style={
                      hoverEntry.x > plotSize.width * 0.5
                        ? {
                            right: Math.max(8, plotSize.width - hoverEntry.x + 8),
                            maxWidth: Math.max(200, hoverEntry.x - 16),
                          }
                        : {
                            left: Math.max(8, hoverEntry.x + 8),
                            maxWidth: Math.max(200, plotSize.width - hoverEntry.x - 16),
                          }
                    }
                  >
                    <div className="chart-tooltip-header">
                      <span className="chart-tooltip-time">{formatTimestamp(hoverEntry.ts)}</span>
                      {isTooltipPinned ? (
                        <button
                          type="button"
                          className="chart-tooltip-unpin"
                          title={t("chart.tooltipUnpin")}
                          aria-label={t("chart.tooltipUnpin")}
                          onClick={() => setPinnedTs(null)}
                        >
                          <Pin size={10} strokeWidth={2} aria-hidden="true" />
                          <X size={11} strokeWidth={2} aria-hidden="true" />
                        </button>
                      ) : hoverEntry.items.length > 6 ? (
                        <span className="chart-tooltip-hint">{t("chart.tooltipPinHint")}</span>
                      ) : null}
                    </div>
                    <div ref={tooltipBodyRef} className="chart-tooltip-body">
                      <div
                        className={`chart-tooltip-rows${hoverEntry.items.length > 8 ? " is-multi-col" : ""}`}
                      >
                        {hoverEntry.items.map((item) => (
                          <div key={item.field} className="chart-tooltip-row">
                            <span
                              className="chart-field-dot"
                              style={{ backgroundColor: item.color }}
                              aria-hidden="true"
                            />
                            <span className="chart-tooltip-name">{item.field}</span>
                            <span className="chart-tooltip-val">{formatChartNumber(item.value)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
