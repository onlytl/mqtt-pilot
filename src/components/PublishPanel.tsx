import { Button } from "@astryxdesign/core/Button";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  Bookmark,
  BookmarkPlus,
  Braces,
  Eraser,
  Play,
  Send,
  Square,
  Timer,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "../lib/i18n";
import { formatJsonPayload } from "../lib/mqttTopic";
import { formatPublishVariableTooltip } from "../lib/publishVariables";
import { useAppToast } from "../lib/toast";
import type {
  PublishPayloadFormat,
  PublishTemplateSaveInput,
  ScheduledPublishConfig,
  ScheduledPublishStatus,
} from "../lib/types";
import type { PublishTemplate } from "../mygo";
import { ExplorerDialog } from "./ExplorerDialog";
import { JsonPayloadEditor } from "./JsonPayloadEditor";
import { PublishTemplateDialog } from "./PublishTemplateDialog";

interface PublishPanelProps {
  topic: string;
  payload: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  format: PublishPayloadFormat;
  disabled?: boolean;
  isConnected: boolean;
  templates: PublishTemplate[];
  onSaveTemplate: (input: PublishTemplateSaveInput) => Promise<PublishTemplate | undefined>;
  onDeleteTemplate: (tpl: PublishTemplate) => void | Promise<void>;
  scheduleConfig: ScheduledPublishConfig;
  onScheduleConfigChange: (patch: Partial<ScheduledPublishConfig>) => void;
  scheduleStatus: ScheduledPublishStatus;
  onStartSchedule: () => void;
  onStopSchedule: () => void;
  onTopicChange: (topic: string) => void;
  onPayloadChange: (payload: string) => void;
  onQosChange: (qos: 0 | 1 | 2) => void;
  onRetainedChange: (retained: boolean) => void;
  onFormatChange: (format: PublishPayloadFormat) => void;
  onClear: () => void;
  onPublish: () => void;
}

const qosOptions = [
  { value: "0", label: "QoS 0" },
  { value: "1", label: "QoS 1" },
  { value: "2", label: "QoS 2" },
];

const intervalPresets = [
  { label: "0.5s", ms: 500 },
  { label: "1s", ms: 1000 },
  { label: "5s", ms: 5000 },
  { label: "10s", ms: 10000 },
];

export function PublishPanel({
  topic,
  payload,
  qos,
  retained,
  format,
  disabled = false,
  isConnected,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  scheduleConfig,
  onScheduleConfigChange,
  scheduleStatus,
  onStartSchedule,
  onStopSchedule,
  onTopicChange,
  onPayloadChange,
  onQosChange,
  onRetainedChange,
  onFormatChange,
  onClear,
  onPublish,
}: PublishPanelProps) {
  const { t, locale } = useI18n();
  const showToast = useAppToast();
  const [scheduleExpanded, setScheduleExpanded] = useState(false);
  const [activeTemplateId, setActiveTemplateId] = useState<number | null>(null);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [saveMode, setSaveMode] = useState<"update" | "new">("new");
  const [savePending, setSavePending] = useState(false);
  const [saveError, setSaveError] = useState("");

  const canPublish = !disabled && topic.trim().length > 0;
  const canClear = !disabled && (topic.trim().length > 0 || payload.length > 0);
  const showScheduleBar = scheduleExpanded || scheduleStatus.running;

  const activeTemplate = useMemo(
    () => (activeTemplateId ? templates.find((item) => item.id === activeTemplateId) : undefined),
    [activeTemplateId, templates],
  );

  function applyTemplate(tpl: PublishTemplate) {
    onTopicChange(tpl.topic);
    onPayloadChange(tpl.payload);
    if (tpl.qos === 0 || tpl.qos === 1 || tpl.qos === 2) {
      onQosChange(tpl.qos);
    }
    onRetainedChange(tpl.retained);
    onFormatChange(tpl.format === "plaintext" ? "plaintext" : "json");
    setActiveTemplateId(tpl.id);
    showToast({
      body: t("templates.appliedToast", { name: tpl.name }),
      uniqueID: `tpl-load-${tpl.id}`,
    });
  }

  function openSaveTemplateDialog() {
    if (!topic.trim()) {
      showToast({ body: t("templates.needTopicToast"), type: "error", uniqueID: "tpl-need-topic" });
      return;
    }
    const defaultName =
      activeTemplate?.name ??
      (topic
        .trim()
        .split("/")
        .filter(Boolean)
        .pop() || t("templates.untitled"));
    setTemplateName(defaultName);
    setSaveMode(activeTemplate ? "update" : "new");
    setSaveError("");
    setSaveDialogOpen(true);
  }

  async function submitSaveTemplate() {
    if (savePending) return;
    setSavePending(true);
    setSaveError("");
    try {
      const saved = await onSaveTemplate({
        id: saveMode === "update" && activeTemplate ? activeTemplate.id : undefined,
        name: templateName,
        topic,
        payload,
        qos,
        retained,
        format,
      });
      if (saved) {
        setActiveTemplateId(saved.id);
      }
      setSaveDialogOpen(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t("templates.saveFailed"));
    } finally {
      setSavePending(false);
    }
  }

  async function handleDeleteTemplateFromDialog(tpl: PublishTemplate) {
    await onDeleteTemplate(tpl);
    if (activeTemplateId === tpl.id) {
      setActiveTemplateId(null);
    }
  }

  const variableTooltipText = useMemo(() => formatPublishVariableTooltip(locale), [locale]);

  function handleFormatJson() {
    const result = formatJsonPayload(payload);
    if (!result.valid) {
      showToast({
        body: t("publish.invalidJson"),
        type: "error",
        uniqueID: "publish-json-invalid",
      });
      return;
    }
    onPayloadChange(result.formatted);
  }

  return (
    <section className="publish-panel" aria-label={t("publish.panelAria")}>
      <div className="publish-header">
        <div className="publish-title-wrap">
          <span className="publish-title">{t("publish.title")}</span>
          {activeTemplate ? (
            <span className="publish-active-tpl" title={activeTemplate.name}>
              {activeTemplate.name}
            </span>
          ) : null}
        </div>

        <div className="publish-header-actions">
          <Button
            label={
              templates.length > 0
                ? t("publish.templatesBtnCount", { count: templates.length })
                : t("publish.templatesBtn")
            }
            icon={<Bookmark size={13} strokeWidth={1.7} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isDisabled={disabled}
            onClick={() => setTemplateDialogOpen(true)}
          />

          <Button
            label={t("publish.saveAsTemplate")}
            icon={<BookmarkPlus size={13} strokeWidth={1.7} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isDisabled={!canPublish}
            onClick={openSaveTemplateDialog}
          />

          <Button
            label={t("publish.clear")}
            icon={<Eraser size={13} strokeWidth={1.7} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isDisabled={!canClear}
            onClick={() => {
              setActiveTemplateId(null);
              onClear();
            }}
          />
        </div>
      </div>

      <div className="publish-fields">
        <div className="publish-field-row">
          <span className="publish-row-label">{t("publish.topicRowLabel")}</span>
          <div className="publish-topic-field">
            <TextInput
              label={t("publish.topicLabel")}
              isLabelHidden
              size="sm"
              hasClear
              placeholder={t("publish.topicPlaceholder")}
              autoComplete="off"
              value={topic}
              isDisabled={disabled}
              onChange={onTopicChange}
              onEnter={() => {
                if (canPublish) onPublish();
              }}
            />
          </div>
        </div>

        <div className="publish-field-row">
          <span className="publish-row-label">{t("publish.optionsRowLabel")}</span>
          <div className="publish-controls">
            <Selector
              label={t("publish.qosLabel")}
              isLabelHidden
              size="sm"
              width={90}
              placement="above"
              options={qosOptions}
              value={String(qos)}
              isDisabled={disabled}
              onChange={(value) => {
                const numeric = Number(value);
                if (numeric === 0 || numeric === 1 || numeric === 2) {
                  onQosChange(numeric);
                }
              }}
            />

            <div className="publish-retain-switch">
              <Switch
                label="Retain"
                size="sm"
                value={retained}
                isDisabled={disabled}
                onChange={onRetainedChange}
              />
            </div>

            <SegmentedControl
              label={t("publish.formatLabel")}
              size="sm"
              value={format}
              isDisabled={disabled}
              onChange={(value) => {
                if (value === "json" || value === "plaintext") {
                  onFormatChange(value);
                }
              }}
            >
              <SegmentedControlItem value="json" label="JSON" />
              <SegmentedControlItem value="plaintext" label="Plaintext" />
            </SegmentedControl>

            {format === "json" ? (
              <Tooltip content={t("publish.formatJson")} placement="above">
                <Button
                  label={t("publish.formatJson")}
                  icon={<Braces size={14} strokeWidth={1.7} aria-hidden="true" />}
                  variant="ghost"
                  size="sm"
                  isIconOnly
                  isDisabled={disabled}
                  onClick={handleFormatJson}
                />
              </Tooltip>
            ) : null}
          </div>
        </div>
      </div>

      <div className="publish-editor-area">
        {format === "json" ? (
          <JsonPayloadEditor
            value={payload}
            onChange={onPayloadChange}
            onSubmit={canPublish ? onPublish : undefined}
            readOnly={disabled}
          />
        ) : (
          <textarea
            className="plaintext-publish-editor"
            aria-label="Plaintext payload"
            placeholder={t("publish.plaintextPlaceholder")}
            value={payload}
            disabled={disabled}
            onChange={(event) => onPayloadChange(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && canPublish) {
                event.preventDefault();
                onPublish();
              }
            }}
          />
        )}
      </div>

      {showScheduleBar ? (
        <div className="publish-schedule-bar">
          <div className="schedule-config-group">
            <span className="schedule-label">{t("schedule.intervalLabel")}</span>
            <NumberInput
              label={t("schedule.intervalAria")}
              isLabelHidden
              size="sm"
              width={86}
              min={100}
              max={3600000}
              step={100}
              isIntegerOnly
              isDisabled={disabled || scheduleStatus.running}
              value={scheduleConfig.intervalMs}
              onChange={(val) => {
                if (typeof val === "number" && Number.isFinite(val)) {
                  onScheduleConfigChange({ intervalMs: Math.max(100, Math.round(val)) });
                }
              }}
            />
            <div className="schedule-presets">
              {intervalPresets.map((preset) => (
                <button
                  key={preset.ms}
                  type="button"
                  disabled={disabled || scheduleStatus.running}
                  className={`schedule-preset-chip${
                    scheduleConfig.intervalMs === preset.ms ? " is-selected" : ""
                  }`}
                  onClick={() => onScheduleConfigChange({ intervalMs: preset.ms })}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="schedule-config-group">
            <span className="schedule-label">{t("schedule.countLabel")}</span>
            <NumberInput
              label={t("schedule.countAria")}
              isLabelHidden
              size="sm"
              width={78}
              min={0}
              max={100000}
              step={1}
              isIntegerOnly
              isDisabled={disabled || scheduleStatus.running}
              value={scheduleConfig.totalCount}
              onChange={(val) => {
                if (typeof val === "number" && Number.isFinite(val)) {
                  onScheduleConfigChange({ totalCount: Math.max(0, Math.round(val)) });
                }
              }}
            />
            <span className="schedule-hint">{t("schedule.loopHint")}</span>
          </div>

          <div className="schedule-actions-group">
            {scheduleStatus.running ? (
              <>
                <span className="schedule-live-pill">
                  {scheduleStatus.totalCount > 0
                    ? t("schedule.sentProgress", {
                        sent: scheduleStatus.sentCount,
                        total: scheduleStatus.totalCount,
                      })
                    : t("schedule.sentLoopProgress", { sent: scheduleStatus.sentCount })}
                </span>
                <Button
                  label={t("schedule.stop")}
                  icon={<Square size={11} strokeWidth={2.2} aria-hidden="true" />}
                  variant="destructive"
                  size="sm"
                  onClick={onStopSchedule}
                />
              </>
            ) : (
              <Tooltip
                content={
                  isConnected
                    ? t("schedule.startTooltipConnected")
                    : t("schedule.startTooltipDisconnected")
                }
                placement="above"
              >
                <Button
                  label={t("schedule.start")}
                  icon={<Play size={12} strokeWidth={2} aria-hidden="true" />}
                  variant="secondary"
                  size="sm"
                  isDisabled={!canPublish || !isConnected}
                  onClick={onStartSchedule}
                />
              </Tooltip>
            )}
          </div>
        </div>
      ) : null}

      <div className="publish-footer">
        <div className="publish-footer-left">
          <span className="publish-shortcut-hint">{t("publish.shortcutHint")}</span>
          <Tooltip content={variableTooltipText} placement="above">
            <span className="publish-var-chip" tabIndex={0}>
              {t("publish.varsChip")}
            </span>
          </Tooltip>
        </div>

        <div className="publish-footer-right">
          <ToggleButton
            label={t("schedule.btn")}
            icon={<Timer size={13} strokeWidth={1.75} aria-hidden="true" />}
            size="sm"
            isPressed={showScheduleBar}
            onPressedChange={setScheduleExpanded}
            tooltip={scheduleStatus.running ? t("schedule.runningTooltip") : t("schedule.toggleTooltip")}
          />

          <Button
            label={t("publish.publishBtn")}
            icon={<Send size={13} strokeWidth={1.75} aria-hidden="true" />}
            variant="primary"
            size="sm"
            isDisabled={!canPublish}
            onClick={onPublish}
          />
        </div>
      </div>

      {saveDialogOpen ? (
        <ExplorerDialog
          title={t("templates.saveDialogTitle")}
          deleting={false}
          pending={savePending}
          error={saveError}
          width={400}
          action={() => void submitSaveTemplate()}
          onClose={() => {
            if (!savePending) setSaveDialogOpen(false);
          }}
        >
          {activeTemplate ? (
            <div className="template-save-mode-row">
              <span className="template-save-mode-label">{t("templates.saveModeLabel")}</span>
              <SegmentedControl
                label={t("templates.saveModeAria")}
                size="sm"
                value={saveMode}
                isDisabled={savePending}
                onChange={(v) => {
                  if (v === "update" || v === "new") setSaveMode(v);
                }}
              >
                <SegmentedControlItem value="update" label={t("templates.saveModeUpdate")} />
                <SegmentedControlItem value="new" label={t("templates.saveModeNew")} />
              </SegmentedControl>
            </div>
          ) : null}

          <TextInput
            label={t("templates.nameLabel")}
            size="sm"
            isRequired
            hasAutoFocus
            autoComplete="off"
            placeholder={t("templates.namePlaceholder")}
            value={templateName}
            onChange={setTemplateName}
            isDisabled={savePending}
          />

          <div className="template-save-preview">
            <span>{t("templates.topicPreview")}</span>
            <code>{topic.trim()}</code>
          </div>
        </ExplorerDialog>
      ) : null}

      {templateDialogOpen ? (
        <PublishTemplateDialog
          templates={templates}
          activeTemplateId={activeTemplate?.id ?? null}
          onSaveTemplate={onSaveTemplate}
          onDeleteTemplate={handleDeleteTemplateFromDialog}
          onApplyTemplate={applyTemplate}
          onClose={() => setTemplateDialogOpen(false)}
        />
      ) : null}
    </section>
  );
}
