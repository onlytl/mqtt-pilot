import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  AlertTriangle,
  Bell,
  Bot,
  Cpu,
  History,
  Maximize2,
  Minimize2,
  Pencil,
  Play,
  Plus,
  Reply,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  createAckPresetRule,
  createErrorKeywordAlertPresetRule,
  createThresholdAlertPresetRule,
  type AutomationAlertSeverity,
  type AutomationLogEntry,
  type AutomationMatchMode,
  type AutomationRule,
  type AutomationRuleKind,
  type SimulatorDraftConfig,
} from "../lib/automationRules";
import { useI18n } from "../lib/i18n";
import { formatTimestamp } from "../lib/mqttTopic";
import type { SimulatorStatus, TemplateCatalog } from "../mygo";

export type AutomationPanelTab = "rules" | "simulator" | "logs";

interface AutomationPanelProps {
  connectionId: number;
  connectionName: string;
  isExpanded: boolean;
  onToggleExpanded: () => void;
  onClose: () => void;
  // Automation Rules
  rules: readonly AutomationRule[];
  ruleHitCountById: Record<string, number>;
  onSaveRule: (rule: Omit<AutomationRule, "id"> & { id?: string }) => void;
  onToggleRuleEnabled: (ruleId: string, enabled: boolean) => void;
  onDeleteRule: (ruleId: string) => void;
  // Logs
  logs: readonly AutomationLogEntry[];
  onClearLogs: () => void;
  // Multi-Device Simulator
  templateCatalog: TemplateCatalog;
  simConfig: SimulatorDraftConfig;
  onSimConfigChange: (patch: Partial<SimulatorDraftConfig>) => void;
  simStatus: SimulatorStatus | null;
  onStartSimulator: () => void | Promise<void>;
  onStopSimulator: () => void | Promise<void>;
}

type RuleFormState = Omit<AutomationRule, "id"> & { id?: string };

function formatDurationCompact(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

export function AutomationPanel({
  connectionId,
  connectionName,
  isExpanded,
  onToggleExpanded,
  onClose,
  rules,
  ruleHitCountById,
  onSaveRule,
  onToggleRuleEnabled,
  onDeleteRule,
  logs,
  onClearLogs,
  templateCatalog,
  simConfig,
  onSimConfigChange,
  simStatus,
  onStartSimulator,
  onStopSimulator,
}: AutomationPanelProps) {
  const { t, locale } = useI18n();
  const [activeTab, setActiveTab] = useState<AutomationPanelTab>("rules");
  const [editingForm, setEditingForm] = useState<RuleFormState | null>(null);
  const [simBusy, setSimBusy] = useState(false);

  const visibleRules = useMemo(
    () => rules.filter((r) => r.connectionId === null || r.connectionId === connectionId),
    [rules, connectionId],
  );

  const templateOptions = useMemo(
    () =>
      templateCatalog.templates.map((tpl) => ({
        value: String(tpl.id),
        label: `${tpl.name} (${tpl.topic})`,
      })),
    [templateCatalog.templates],
  );

  const simRunning = Boolean(simStatus?.running);
  const avgRate = useMemo(() => {
    if (!simStatus || simStatus.elapsedMs <= 0 || simStatus.publishedCount <= 0) return "0.0";
    return ((simStatus.publishedCount * 1000) / simStatus.elapsedMs).toFixed(1);
  }, [simStatus]);

  const handleOpenNewRule = () => {
    setEditingForm(createAckPresetRule(connectionId, locale));
  };

  const handleSubmitForm = () => {
    if (!editingForm) return;
    if (!editingForm.name.trim()) return;
    onSaveRule(editingForm);
    setEditingForm(null);
  };

  const handleLoadSimTemplate = (val: string) => {
    const id = Number(val);
    const tpl = templateCatalog.templates.find((item) => item.id === id);
    if (!tpl) return;
    onSimConfigChange({
      topicTemplate: tpl.topic,
      payloadTemplate: tpl.payload,
      qos: (tpl.qos === 0 || tpl.qos === 2 ? tpl.qos : 1) as 0 | 1 | 2,
      retained: tpl.retained,
    });
  };

  const handleSimAction = async () => {
    if (simBusy) return;
    setSimBusy(true);
    try {
      if (simRunning) {
        await onStopSimulator();
      } else {
        await onStartSimulator();
      }
    } finally {
      setSimBusy(false);
    }
  };

  return (
    <section
      className={`automation-panel${isExpanded ? " is-expanded" : ""}`}
      aria-label={t("automation.title")}
    >
      <div className="sys-panel-header">
        <div className="sys-panel-header-left">
          <Bot size={14} strokeWidth={1.8} className="sys-header-icon" aria-hidden="true" />
          <span className="sys-panel-title">{t("automation.title")}</span>

          <SegmentedControl
            label={t("automation.title")}
            size="sm"
            value={activeTab}
            onChange={(value) => {
              if (value === "rules" || value === "simulator" || value === "logs") {
                setActiveTab(value);
              }
            }}
          >
            <SegmentedControlItem
              value="rules"
              label={t("automation.tabRules", { count: visibleRules.length })}
            />
            <SegmentedControlItem
              value="simulator"
              label={t("automation.tabSimulator")}
            />
            <SegmentedControlItem
              value="logs"
              label={t("automation.tabLogs", { count: logs.length })}
            />
          </SegmentedControl>
        </div>

        <div className="sys-panel-header-right">
          {simRunning && simStatus ? (
            <Badge
              variant="info"
              label={t("automation.pillSimRunning", {
                connected: simStatus.connectedDevices,
                target: simStatus.targetDevices,
              })}
            />
          ) : null}

          <Tooltip
            content={isExpanded ? t("automation.collapseTooltip") : t("automation.expandTooltip")}
            placement="below"
          >
            <Button
              label={isExpanded ? t("automation.collapseTooltip") : t("automation.expandTooltip")}
              icon={
                isExpanded ? (
                  <Minimize2 size={13} strokeWidth={1.7} aria-hidden="true" />
                ) : (
                  <Maximize2 size={13} strokeWidth={1.7} aria-hidden="true" />
                )
              }
              variant="ghost"
              size="sm"
              isIconOnly
              onClick={onToggleExpanded}
            />
          </Tooltip>

          <Tooltip content={t("automation.closeTooltip")} placement="below">
            <Button
              label={t("automation.closeTooltip")}
              icon={<X size={13} strokeWidth={1.8} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              onClick={onClose}
            />
          </Tooltip>
        </div>
      </div>

      <div className="automation-panel-body">
        {activeTab === "rules" ? (
          <div className="automation-tab-content">
            {editingForm ? (
              <div className="automation-form-card">
                <div className="automation-form-header">
                  <strong>
                    {editingForm.id ? t("automation.ruleFormEdit") : t("automation.ruleFormNew")}
                  </strong>
                  <div className="automation-form-actions">
                    <Button
                      label={t("automation.cancelBtn")}
                      variant="secondary"
                      size="sm"
                      onClick={() => setEditingForm(null)}
                    />
                    <Button
                      label={t("automation.saveRuleBtn")}
                      variant="primary"
                      size="sm"
                      isDisabled={!editingForm.name.trim()}
                      onClick={handleSubmitForm}
                    />
                  </div>
                </div>

                <div className="automation-form-grid">
                  <div className="automation-field">
                    <label className="automation-field-label">{t("automation.ruleNameLabel")}</label>
                    <TextInput
                      label={t("automation.ruleNameLabel")}
                      isLabelHidden
                      size="sm"
                      placeholder={t("automation.ruleNamePlaceholder")}
                      value={editingForm.name}
                      onChange={(name) => setEditingForm((prev) => (prev ? { ...prev, name } : prev))}
                    />
                  </div>

                  <div className="automation-field">
                    <label className="automation-field-label">{t("automation.ruleKindLabel")}</label>
                    <Selector
                      label={t("automation.ruleKindLabel")}
                      isLabelHidden
                      size="sm"
                      options={[
                        { value: "auto-reply", label: t("automation.kindAutoReply") },
                        { value: "alert", label: t("automation.kindAlert") },
                      ]}
                      value={editingForm.kind}
                      onChange={(val) => {
                        if (val === "auto-reply" || val === "alert") {
                          setEditingForm((prev) =>
                            prev ? { ...prev, kind: val as AutomationRuleKind } : prev,
                          );
                        }
                      }}
                    />
                  </div>

                  <div className="automation-field">
                    <label className="automation-field-label">{t("automation.scopeLabel")}</label>
                    <Selector
                      label={t("automation.scopeLabel")}
                      isLabelHidden
                      size="sm"
                      options={[
                        { value: "current", label: `${t("automation.scopeCurrent")} (${connectionName})` },
                        { value: "global", label: t("automation.scopeGlobal") },
                      ]}
                      value={editingForm.connectionId === null ? "global" : "current"}
                      onChange={(val) =>
                        setEditingForm((prev) =>
                          prev ? { ...prev, connectionId: val === "global" ? null : connectionId } : prev,
                        )
                      }
                    />
                  </div>

                  <div className="automation-field">
                    <label className="automation-field-label">{t("automation.topicFilterLabel")}</label>
                    <TextInput
                      label={t("automation.topicFilterLabel")}
                      isLabelHidden
                      size="sm"
                      placeholder={t("automation.topicFilterPlaceholder")}
                      value={editingForm.topicFilter}
                      onChange={(topicFilter) =>
                        setEditingForm((prev) => (prev ? { ...prev, topicFilter } : prev))
                      }
                    />
                  </div>

                  <div className="automation-field">
                    <label className="automation-field-label">{t("automation.matchModeLabel")}</label>
                    <Selector
                      label={t("automation.matchModeLabel")}
                      isLabelHidden
                      size="sm"
                      options={[
                        { value: "any", label: t("automation.matchAny") },
                        { value: "text", label: t("automation.matchText") },
                        { value: "regex", label: t("automation.matchRegex") },
                        { value: "jsonpath", label: t("automation.matchJsonPath") },
                      ]}
                      value={editingForm.matchMode}
                      onChange={(val) => {
                        if (val === "any" || val === "text" || val === "regex" || val === "jsonpath") {
                          setEditingForm((prev) =>
                            prev ? { ...prev, matchMode: val as AutomationMatchMode } : prev,
                          );
                        }
                      }}
                    />
                  </div>

                  <div className="automation-field">
                    <label className="automation-field-label">{t("automation.cooldownLabel")}</label>
                    <NumberInput
                      label={t("automation.cooldownLabel")}
                      isLabelHidden
                      size="sm"
                      min={0}
                      max={3600000}
                      step={500}
                      isIntegerOnly
                      value={editingForm.cooldownMs}
                      onChange={(val) => {
                        if (typeof val === "number" && Number.isFinite(val)) {
                          setEditingForm((prev) => (prev ? { ...prev, cooldownMs: val } : prev));
                        }
                      }}
                    />
                  </div>
                </div>

                {editingForm.matchMode !== "any" ? (
                  <div className="automation-field">
                    <label className="automation-field-label">{t("automation.matchPatternLabel")}</label>
                    <TextInput
                      label={t("automation.matchPatternLabel")}
                      isLabelHidden
                      size="sm"
                      placeholder={t("automation.matchPatternPlaceholder")}
                      value={editingForm.matchPattern}
                      onChange={(matchPattern) =>
                        setEditingForm((prev) => (prev ? { ...prev, matchPattern } : prev))
                      }
                    />
                  </div>
                ) : null}

                {editingForm.kind === "auto-reply" ? (
                  <>
                    <div className="automation-switch-row">
                      <Switch
                        label={t("automation.useResponseTopic")}
                        size="sm"
                        value={editingForm.useResponseTopic}
                        onChange={(useResponseTopic) =>
                          setEditingForm((prev) => (prev ? { ...prev, useResponseTopic } : prev))
                        }
                      />
                    </div>

                    <div className="automation-form-grid">
                      <div className="automation-field is-span-2">
                        <label className="automation-field-label">{t("automation.replyTopicLabel")}</label>
                        <TextInput
                          label={t("automation.replyTopicLabel")}
                          isLabelHidden
                          size="sm"
                          placeholder={t("automation.replyTopicPlaceholder")}
                          value={editingForm.replyTopic}
                          onChange={(replyTopic) =>
                            setEditingForm((prev) => (prev ? { ...prev, replyTopic } : prev))
                          }
                        />
                      </div>

                      <div className="automation-field">
                        <label className="automation-field-label">{t("automation.replyQosLabel")}</label>
                        <Selector
                          label={t("automation.replyQosLabel")}
                          isLabelHidden
                          size="sm"
                          options={[
                            { value: "0", label: "QoS 0" },
                            { value: "1", label: "QoS 1" },
                            { value: "2", label: "QoS 2" },
                          ]}
                          value={String(editingForm.replyQos)}
                          onChange={(val) => {
                            const qos = val === "0" ? 0 : val === "2" ? 2 : 1;
                            setEditingForm((prev) => (prev ? { ...prev, replyQos: qos } : prev));
                          }}
                        />
                      </div>

                      <div className="automation-field">
                        <label className="automation-field-label">{t("automation.delayLabel")}</label>
                        <NumberInput
                          label={t("automation.delayLabel")}
                          isLabelHidden
                          size="sm"
                          min={0}
                          max={60000}
                          step={50}
                          isIntegerOnly
                          value={editingForm.delayMs}
                          onChange={(val) => {
                            if (typeof val === "number" && Number.isFinite(val)) {
                              setEditingForm((prev) => (prev ? { ...prev, delayMs: val } : prev));
                            }
                          }}
                        />
                      </div>
                    </div>

                    <div className="automation-field">
                      <div className="automation-field-row-between">
                        <label className="automation-field-label">{t("automation.replyPayloadLabel")}</label>
                        <Switch
                          label={t("automation.replyRetained")}
                          size="sm"
                          value={editingForm.replyRetained}
                          onChange={(replyRetained) =>
                            setEditingForm((prev) => (prev ? { ...prev, replyRetained } : prev))
                          }
                        />
                      </div>
                      <textarea
                        className="automation-textarea"
                        rows={4}
                        value={editingForm.replyPayload}
                        onChange={(e) => {
                          const replyPayload = e.target.value;
                          setEditingForm((prev) => (prev ? { ...prev, replyPayload } : prev));
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <div className="automation-form-grid">
                    <div className="automation-field">
                      <label className="automation-field-label">{t("automation.alertSeverityLabel")}</label>
                      <Selector
                        label={t("automation.alertSeverityLabel")}
                        isLabelHidden
                        size="sm"
                        options={[
                          { value: "info", label: t("automation.severityInfo") },
                          { value: "warning", label: t("automation.severityWarning") },
                          { value: "error", label: t("automation.severityError") },
                        ]}
                        value={editingForm.alertSeverity}
                        onChange={(val) => {
                          if (val === "info" || val === "warning" || val === "error") {
                            setEditingForm((prev) =>
                              prev ? { ...prev, alertSeverity: val as AutomationAlertSeverity } : prev,
                            );
                          }
                        }}
                      />
                    </div>

                    <div className="automation-field is-span-2">
                      <label className="automation-field-label">{t("automation.alertMessageLabel")}</label>
                      <TextInput
                        label={t("automation.alertMessageLabel")}
                        isLabelHidden
                        size="sm"
                        placeholder={t("automation.alertMessagePlaceholder")}
                        value={editingForm.alertMessage}
                        onChange={(alertMessage) =>
                          setEditingForm((prev) => (prev ? { ...prev, alertMessage } : prev))
                        }
                      />
                    </div>

                    <div className="automation-switch-row is-span-3">
                      <Switch
                        label={t("automation.desktopNotifyLabel")}
                        size="sm"
                        value={editingForm.desktopNotify}
                        onChange={(desktopNotify) =>
                          setEditingForm((prev) => (prev ? { ...prev, desktopNotify } : prev))
                        }
                      />
                    </div>
                  </div>
                )}

                <div className="automation-hints-line">{t("automation.varHintsLabel")}</div>
              </div>
            ) : (
              <>
                <div className="automation-rules-bar">
                  <div className="automation-preset-strip">
                    <span className="automation-preset-label">{t("automation.presetLabel")}</span>
                    <Button
                      label={t("automation.presetAck")}
                      variant="ghost"
                      size="sm"
                      onClick={() => onSaveRule(createAckPresetRule(connectionId, locale))}
                    />
                    <Button
                      label={t("automation.presetTempAlert")}
                      variant="ghost"
                      size="sm"
                      onClick={() => onSaveRule(createThresholdAlertPresetRule(connectionId, locale))}
                    />
                    <Button
                      label={t("automation.presetErrorAlert")}
                      variant="ghost"
                      size="sm"
                      onClick={() => onSaveRule(createErrorKeywordAlertPresetRule(connectionId, locale))}
                    />
                  </div>

                  <Button
                    label={t("automation.newRuleBtn")}
                    icon={<Plus size={13} strokeWidth={1.9} aria-hidden="true" />}
                    variant="primary"
                    size="sm"
                    onClick={handleOpenNewRule}
                  />
                </div>

                {visibleRules.length === 0 ? (
                  <div className="automation-empty-box">
                    <EmptyState
                      isCompact
                      icon={<Bot size={20} strokeWidth={1.5} aria-hidden="true" />}
                      title={t("automation.rulesEmptyTitle")}
                      description={t("automation.rulesEmptyDesc")}
                    />
                  </div>
                ) : (
                  <div className="automation-rules-list">
                {visibleRules.map((rule) => {
                  const hits = ruleHitCountById[rule.id] ?? 0;
                  return (
                    <div
                      key={rule.id}
                      className={`automation-rule-card${rule.enabled ? "" : " is-disabled"}`}
                    >
                      <div className="automation-rule-main">
                        <Switch
                          label={rule.name}
                          isLabelHidden
                          size="sm"
                          value={rule.enabled}
                          onChange={(enabled) => onToggleRuleEnabled(rule.id, enabled)}
                        />
                        <div className="automation-rule-meta">
                          <div className="automation-rule-title-row">
                            <strong className="automation-rule-name">{rule.name}</strong>
                            <Badge
                              variant={
                                rule.kind === "auto-reply"
                                  ? "info"
                                  : rule.alertSeverity === "error"
                                    ? "error"
                                    : rule.alertSeverity === "warning"
                                      ? "warning"
                                      : "neutral"
                              }
                              icon={
                                rule.kind === "auto-reply" ? (
                                  <Reply size={10} strokeWidth={2} aria-hidden="true" />
                                ) : (
                                  <Bell size={10} strokeWidth={2} aria-hidden="true" />
                                )
                              }
                              label={
                                rule.kind === "auto-reply"
                                  ? t("automation.kindAutoReply")
                                  : t("automation.kindAlert")
                              }
                            />
                            <Badge
                              variant="neutral"
                              label={
                                rule.connectionId === null
                                  ? t("automation.scopeTagGlobal")
                                  : t("automation.scopeTagCurrent")
                              }
                            />
                            {hits > 0 ? (
                              <Badge
                                variant="success"
                                label={t("automation.hitsBadge", { count: hits })}
                              />
                            ) : null}
                          </div>

                          <div className="automation-rule-sub">
                            <code>{rule.topicFilter || "#"}</code>
                            {rule.matchMode !== "any" && rule.matchPattern ? (
                              <span className="automation-rule-cond">
                                [{rule.matchMode}] <code>{rule.matchPattern}</code>
                              </span>
                            ) : null}
                            {rule.kind === "auto-reply" ? (
                              <span className="automation-rule-target">
                                → <code>{rule.replyTopic || "ResponseTopic"}</code>
                              </span>
                            ) : null}
                            {rule.cooldownMs > 0 ? (
                              <span>{t("automation.cooldownBadge", { ms: rule.cooldownMs })}</span>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      <div className="automation-rule-actions">
                        <Tooltip content={t("automation.editRuleTooltip")} placement="below">
                          <Button
                            label={t("automation.editRuleTooltip")}
                            icon={<Pencil size={12} strokeWidth={1.7} aria-hidden="true" />}
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            onClick={() => setEditingForm({ ...rule })}
                          />
                        </Tooltip>
                        <Tooltip content={t("automation.deleteRuleTooltip")} placement="below">
                          <Button
                            label={t("automation.deleteRuleTooltip")}
                            icon={<Trash2 size={12} strokeWidth={1.7} aria-hidden="true" />}
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            onClick={() => onDeleteRule(rule.id)}
                          />
                        </Tooltip>
                      </div>
                    </div>
                  );
                })}
                  </div>
                )}
              </>
            )}
          </div>
        ) : activeTab === "simulator" ? (
          <div className="automation-tab-content">
            <div className="automation-sim-top-bar">
              {templateOptions.length > 0 ? (
                <div className="automation-sim-tpl-picker">
                  <Selector
                    label={t("automation.simTemplateSelect")}
                    isLabelHidden
                    size="sm"
                    placeholder={t("automation.simTemplatePlaceholder")}
                    options={templateOptions}
                    onChange={handleLoadSimTemplate}
                  />
                </div>
              ) : null}

              <div className="automation-sim-controls">
                <Tooltip content={t("automation.simStopAllTooltip")} placement="below">
                  <Button
                    label={simRunning ? t("automation.simStopBtn") : t("automation.simStartBtn")}
                    icon={
                      simRunning ? (
                        <Square size={12} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Play size={12} strokeWidth={2} aria-hidden="true" />
                      )
                    }
                    variant={simRunning ? "secondary" : "primary"}
                    size="sm"
                    isLoading={simBusy}
                    onClick={() => void handleSimAction()}
                  />
                </Tooltip>
              </div>
            </div>

            {simStatus ? (
              <div className="automation-sim-kpi-row">
                <div className="automation-sim-kpi">
                  <span className="automation-sim-kpi-label">{t("automation.simStatConnected")}</span>
                  <strong className="automation-sim-kpi-val">
                    {simStatus.connectedDevices} / {simStatus.targetDevices}
                  </strong>
                </div>
                <div className="automation-sim-kpi">
                  <span className="automation-sim-kpi-label">{t("automation.simStatPublished")}</span>
                  <strong className="automation-sim-kpi-val">{simStatus.publishedCount}</strong>
                </div>
                <div className="automation-sim-kpi">
                  <span className="automation-sim-kpi-label">{t("automation.simStatRate")}</span>
                  <strong className="automation-sim-kpi-val">{avgRate} msg/s</strong>
                </div>
                <div className="automation-sim-kpi">
                  <span className="automation-sim-kpi-label">{t("automation.simStatErrors")}</span>
                  <strong className="automation-sim-kpi-val">
                    {simStatus.errorCount} / {simStatus.failedDevices}
                  </strong>
                </div>
                <div className="automation-sim-kpi">
                  <span className="automation-sim-kpi-label">{t("automation.simStatElapsed")}</span>
                  <strong className="automation-sim-kpi-val">
                    {formatDurationCompact(simStatus.elapsedMs)}
                  </strong>
                </div>
              </div>
            ) : null}

            {simStatus?.lastError ? (
              <div className="automation-sim-error" role="status">
                <AlertTriangle size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>{t("automation.simLastError", { error: simStatus.lastError })}</span>
              </div>
            ) : null}

            <div className="automation-form-grid is-sim">
              <div className="automation-field">
                <label className="automation-field-label">{t("automation.simDeviceCount")}</label>
                <NumberInput
                  label={t("automation.simDeviceCount")}
                  isLabelHidden
                  size="sm"
                  min={1}
                  max={100}
                  step={1}
                  isIntegerOnly
                  isDisabled={simRunning}
                  value={simConfig.deviceCount}
                  onChange={(val) => {
                    if (typeof val === "number" && Number.isFinite(val)) {
                      onSimConfigChange({ deviceCount: val });
                    }
                  }}
                />
              </div>

              <div className="automation-field">
                <label className="automation-field-label">{t("automation.simClientPrefix")}</label>
                <TextInput
                  label={t("automation.simClientPrefix")}
                  isLabelHidden
                  size="sm"
                  isDisabled={simRunning}
                  value={simConfig.clientIdPrefix}
                  onChange={(clientIdPrefix) => onSimConfigChange({ clientIdPrefix })}
                />
              </div>

              <div className="automation-field">
                <label className="automation-field-label">{t("automation.simIntervalMs")}</label>
                <NumberInput
                  label={t("automation.simIntervalMs")}
                  isLabelHidden
                  size="sm"
                  min={100}
                  max={60000}
                  step={100}
                  isIntegerOnly
                  isDisabled={simRunning}
                  value={simConfig.intervalMs}
                  onChange={(val) => {
                    if (typeof val === "number" && Number.isFinite(val)) {
                      onSimConfigChange({ intervalMs: val });
                    }
                  }}
                />
              </div>

              <div className="automation-field">
                <label className="automation-field-label">{t("automation.simMsgPerDevice")}</label>
                <NumberInput
                  label={t("automation.simMsgPerDevice")}
                  isLabelHidden
                  size="sm"
                  min={0}
                  max={100000}
                  step={1}
                  isIntegerOnly
                  isDisabled={simRunning}
                  value={simConfig.messagesPerDevice}
                  onChange={(val) => {
                    if (typeof val === "number" && Number.isFinite(val)) {
                      onSimConfigChange({ messagesPerDevice: val });
                    }
                  }}
                />
              </div>

              <div className="automation-field">
                <label className="automation-field-label">{t("automation.simRampUpMs")}</label>
                <NumberInput
                  label={t("automation.simRampUpMs")}
                  isLabelHidden
                  size="sm"
                  min={0}
                  max={30000}
                  step={100}
                  isIntegerOnly
                  isDisabled={simRunning}
                  value={simConfig.rampUpMs}
                  onChange={(val) => {
                    if (typeof val === "number" && Number.isFinite(val)) {
                      onSimConfigChange({ rampUpMs: val });
                    }
                  }}
                />
              </div>

              <div className="automation-field">
                <label className="automation-field-label">{t("automation.simQos")}</label>
                <Selector
                  label={t("automation.simQos")}
                  isLabelHidden
                  size="sm"
                  isDisabled={simRunning}
                  options={[
                    { value: "0", label: "QoS 0" },
                    { value: "1", label: "QoS 1" },
                    { value: "2", label: "QoS 2" },
                  ]}
                  value={String(simConfig.qos)}
                  onChange={(val) => {
                    const qos = val === "1" ? 1 : val === "2" ? 2 : 0;
                    onSimConfigChange({ qos });
                  }}
                />
              </div>
            </div>

            <div className="automation-field">
              <div className="automation-field-row-between">
                <label className="automation-field-label">{t("automation.simTopicTemplate")}</label>
                <Switch
                  label={t("automation.simRetained")}
                  size="sm"
                  isDisabled={simRunning}
                  value={simConfig.retained}
                  onChange={(retained) => onSimConfigChange({ retained })}
                />
              </div>
              <TextInput
                label={t("automation.simTopicTemplate")}
                isLabelHidden
                size="sm"
                isDisabled={simRunning}
                value={simConfig.topicTemplate}
                onChange={(topicTemplate) => onSimConfigChange({ topicTemplate })}
              />
            </div>

            <div className="automation-field">
              <label className="automation-field-label">{t("automation.simPayloadTemplate")}</label>
              <textarea
                className="automation-textarea"
                rows={4}
                disabled={simRunning}
                value={simConfig.payloadTemplate}
                onChange={(e) => onSimConfigChange({ payloadTemplate: e.target.value })}
              />
            </div>

            <div className="automation-hints-line">
              <Cpu size={11} strokeWidth={1.8} aria-hidden="true" />
              <span>{t("automation.simVarHints")}</span>
            </div>
          </div>
        ) : (
          <div className="automation-tab-content">
            {logs.length > 0 ? (
              <>
                <div className="automation-logs-toolbar">
                  <Button
                    label={t("automation.logsClearBtn")}
                    icon={<Trash2 size={12} strokeWidth={1.7} aria-hidden="true" />}
                    variant="ghost"
                    size="sm"
                    onClick={onClearLogs}
                  />
                </div>
                <div className="automation-logs-list">
                  {logs.map((item) => (
                    <div key={item.id} className="automation-log-row">
                      <span className="automation-log-time">
                        {formatTimestamp(item.timestampMs)}
                      </span>
                      <Badge
                        variant={
                          item.status === "error"
                            ? "error"
                            : item.kind === "auto-reply"
                              ? "info"
                              : item.severity === "error"
                                ? "error"
                                : item.severity === "warning"
                                  ? "warning"
                                  : "neutral"
                        }
                        label={item.ruleName}
                      />
                      <code className="automation-log-topic">{item.sourceTopic}</code>
                      <span className="automation-log-summary">{item.summary}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="automation-empty-box">
                <EmptyState
                  isCompact
                  icon={<History size={20} strokeWidth={1.5} aria-hidden="true" />}
                  title={t("automation.logsEmptyTitle")}
                  description={t("automation.logsEmptyDesc")}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
