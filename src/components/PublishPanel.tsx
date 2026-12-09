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
  Plus,
  Send,
  SlidersHorizontal,
  Square,
  Timer,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  findMatchingCodecBinding,
  getParsedProtoSchema,
  type PayloadCodecConfig,
} from "../lib/codecs/codecRegistry";
import { useI18n } from "../lib/i18n";
import { countActiveMqtt5Properties, normalizeMqtt5Properties } from "../lib/mqtt5Props";
import { formatJsonPayload } from "../lib/mqttTopic";
import { formatPublishVariableTooltip } from "../lib/publishVariables";
import type { PublishShortcutMode } from "../lib/settings";
import { buildTemplateFolderOptions } from "../lib/templateCatalog";
import { useAppToast } from "../lib/toast";
import type { TreeReorderPlan } from "../lib/treeOrder";
import type {
  MqttMessageProperties,
  PublishBinaryEncoding,
  PublishPayloadFormat,
  PublishTemplateSaveInput,
  ScheduledPublishConfig,
  ScheduledPublishStatus,
} from "../lib/types";
import type {
  PublishTemplate,
  TemplateCatalog,
  TemplateFolder,
} from "../mygo";
import type { CodecDialogTab } from "./CodecManagerDialog";
import { ExplorerDialog } from "./ExplorerDialog";
import { JsonPayloadEditor } from "./JsonPayloadEditor";
import { PublishTemplateDialog } from "./PublishTemplateDialog";

interface PublishPanelProps {
  connectionId?: number;
  protocolVersion: string;
  topic: string;
  payload: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  format: PublishPayloadFormat;
  binaryEncoding?: PublishBinaryEncoding;
  protoSchemaId?: string;
  protoMessageType?: string;
  codecConfig?: PayloadCodecConfig;
  properties?: MqttMessageProperties;
  disabled?: boolean;
  isConnected: boolean;
  templateCatalog: TemplateCatalog;
  collapsedTemplateFolderIds: readonly number[];
  onToggleTemplateFolderExpanded: (folderId: number, expanded: boolean) => void;
  onReorderTemplates: (plan: TreeReorderPlan) => void;
  onSaveTemplate: (input: PublishTemplateSaveInput) => Promise<PublishTemplate | undefined>;
  onDeleteTemplate: (tpl: PublishTemplate) => void | Promise<void>;
  onBatchDeleteTemplates: (templateIds: number[]) => Promise<void>;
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
  onTopicChange: (topic: string) => void;
  onPayloadChange: (payload: string) => void;
  onQosChange: (qos: 0 | 1 | 2) => void;
  onRetainedChange: (retained: boolean) => void;
  onFormatChange: (format: PublishPayloadFormat) => void;
  onBinaryEncodingChange?: (encoding: PublishBinaryEncoding) => void;
  onProtoSelectionChange?: (patch: { protoSchemaId?: string; protoMessageType?: string }) => void;
  onOpenCodecManager?: (tab?: CodecDialogTab) => void;
  onPropertiesChange: (properties: MqttMessageProperties | undefined) => void;
  publishShortcutMode?: PublishShortcutMode;
  jsonIndent?: 2 | 4;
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
  connectionId,
  protocolVersion,
  topic,
  payload,
  qos,
  retained,
  format,
  binaryEncoding = "none",
  protoSchemaId,
  protoMessageType,
  codecConfig,
  properties,
  disabled = false,
  isConnected,
  templateCatalog,
  collapsedTemplateFolderIds,
  onToggleTemplateFolderExpanded,
  onReorderTemplates,
  onSaveTemplate,
  onDeleteTemplate,
  onBatchDeleteTemplates,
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
  onTopicChange,
  onPayloadChange,
  onQosChange,
  onRetainedChange,
  onFormatChange,
  onBinaryEncodingChange,
  onProtoSelectionChange,
  onOpenCodecManager,
  onPropertiesChange,
  publishShortcutMode = "ctrlEnter",
  jsonIndent = 2,
  onClear,
  onPublish,
}: PublishPanelProps) {
  const { t, locale } = useI18n();
  const showToast = useAppToast();
  const [scheduleExpanded, setScheduleExpanded] = useState(false);
  const [propsExpanded, setPropsExpanded] = useState(false);
  const [activeTemplateId, setActiveTemplateId] = useState<number | null>(null);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [templateFolderId, setTemplateFolderId] = useState(0);
  const [saveMode, setSaveMode] = useState<"update" | "new">("new");
  const [savePending, setSavePending] = useState(false);
  const [saveError, setSaveError] = useState("");

  const templates = templateCatalog.templates;
  const folderSelectOptions = useMemo(
    () => buildTemplateFolderOptions(templateCatalog.folders, 0, t("templates.ungroupedFolder")),
    [templateCatalog.folders, t],
  );

  const isMqtt5 = protocolVersion === "5.0";
  const activePropsCount = countActiveMqtt5Properties(properties);
  const userPropRows = properties?.userProperties ?? [];
  const showPropsBar = isMqtt5 && propsExpanded;

  const encodeOptions = useMemo<{ value: PublishBinaryEncoding; label: string }[]>(
    () => [
      { value: "none", label: t("publish.encodeNone") },
      { value: "msgpack", label: "MessagePack" },
      { value: "cbor", label: "CBOR" },
      { value: "protobuf", label: "Protobuf" },
      { value: "sparkplug_b", label: "Sparkplug B" },
      { value: "hex", label: t("publish.encodeHex") },
      { value: "base64", label: t("publish.encodeBase64") },
    ],
    [t],
  );

  const matchedProtoBinding = useMemo(() => {
    if (binaryEncoding !== "protobuf") return undefined;
    const matched = findMatchingCodecBinding(codecConfig, connectionId, topic.trim());
    return matched?.codec === "protobuf" ? matched : undefined;
  }, [binaryEncoding, codecConfig, connectionId, topic]);

  const effectiveSchemaId =
    protoSchemaId || matchedProtoBinding?.protoSchemaId || codecConfig?.schemas[0]?.id || "";
  const effectiveSchema = useMemo(
    () => codecConfig?.schemas.find((s) => s.id === effectiveSchemaId),
    [codecConfig?.schemas, effectiveSchemaId],
  );
  const parsedSchemaMessages = useMemo(
    () => (effectiveSchema ? getParsedProtoSchema(effectiveSchema).messageNames : []),
    [effectiveSchema],
  );
  const effectiveMessageType =
    protoMessageType || matchedProtoBinding?.protoMessageType || parsedSchemaMessages[0] || "";
  const schemaSelectOptions = useMemo(
    () => (codecConfig?.schemas ?? []).map((s) => ({ value: s.id, label: s.name })),
    [codecConfig?.schemas],
  );
  const messageTypeOptions = useMemo(
    () => parsedSchemaMessages.map((name) => ({ value: name, label: name })),
    [parsedSchemaMessages],
  );

  const canPublish = !disabled && topic.trim().length > 0;
  const canClear =
    !disabled && (topic.trim().length > 0 || payload.length > 0 || activePropsCount > 0);
  const showScheduleBar = scheduleExpanded || scheduleStatus.running;

  function patchProperties(patch: Partial<MqttMessageProperties>) {
    onPropertiesChange({
      ...(properties ?? {}),
      ...patch,
    });
  }

  function addUserProperty() {
    patchProperties({
      userProperties: [...userPropRows, { key: "", value: "" }],
    });
  }

  function updateUserProperty(index: number, patch: { key?: string; value?: string }) {
    const next = userPropRows.map((item, idx) => (idx === index ? { ...item, ...patch } : item));
    patchProperties({ userProperties: next });
  }

  function removeUserProperty(index: number) {
    const next = userPropRows.filter((_, idx) => idx !== index);
    patchProperties({ userProperties: next.length > 0 ? next : undefined });
  }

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
    if (isMqtt5) {
      const nextProps = normalizeMqtt5Properties(tpl.properties as MqttMessageProperties | undefined);
      onPropertiesChange(nextProps);
      setPropsExpanded(countActiveMqtt5Properties(nextProps) > 0);
    }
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
    setTemplateFolderId(activeTemplate?.folderId ?? 0);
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
        folderId: templateFolderId,
        name: templateName,
        topic,
        payload,
        qos,
        retained,
        format,
        properties: isMqtt5 ? normalizeMqtt5Properties(properties) : undefined,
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
    const result = formatJsonPayload(payload, jsonIndent);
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

            {onBinaryEncodingChange ? (
              <Selector
                label={t("publish.encodeLabel")}
                isLabelHidden
                size="sm"
                width={126}
                placement="above"
                options={encodeOptions}
                value={binaryEncoding}
                isDisabled={disabled}
                onChange={(value) => {
                  if (
                    value === "none" ||
                    value === "hex" ||
                    value === "base64" ||
                    value === "protobuf" ||
                    value === "msgpack" ||
                    value === "cbor" ||
                    value === "sparkplug_b"
                  ) {
                    onBinaryEncodingChange(value);
                  }
                }}
              />
            ) : null}

            {isMqtt5 ? (
              <ToggleButton
                label={
                  activePropsCount > 0
                    ? t("props.btnCount", { count: activePropsCount })
                    : t("props.btnLabel")
                }
                icon={<SlidersHorizontal size={12} strokeWidth={1.75} aria-hidden="true" />}
                size="sm"
                isDisabled={disabled}
                isPressed={propsExpanded}
                onPressedChange={setPropsExpanded}
                tooltip={t("props.btnTooltip")}
              />
            ) : null}

            {format === "json" && binaryEncoding !== "hex" && binaryEncoding !== "base64" ? (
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

      {showPropsBar ? (
        <div className="publish-props-bar">
          <div className="publish-props-header">
            <span className="publish-props-title">{t("props.panelTitle")}</span>
            <div className="publish-props-header-actions">
              <button
                type="button"
                className="publish-props-link-btn"
                disabled={disabled || (activePropsCount === 0 && userPropRows.length === 0)}
                onClick={() => onPropertiesChange(undefined)}
              >
                {t("props.clearAll")}
              </button>
              <button
                type="button"
                className="publish-props-link-btn"
                onClick={addUserProperty}
              >
                <Plus size={11} strokeWidth={2} aria-hidden="true" />
                <span>{t("props.addUserProp")}</span>
              </button>
            </div>
          </div>

          <div className="publish-props-grid">
            <TextInput
              label={t("props.contentType")}
              size="sm"
              placeholder={t("props.contentTypePlaceholder")}
              autoComplete="off"
              isDisabled={disabled}
              value={properties?.contentType ?? ""}
              onChange={(contentType) => patchProperties({ contentType })}
            />
            <Selector
              label={t("props.payloadFormat")}
              size="sm"
              isDisabled={disabled}
              options={[
                { value: "", label: t("props.payloadFormatUnset") },
                { value: "0", label: t("props.payloadFormat0") },
                { value: "1", label: t("props.payloadFormat1") },
              ]}
              value={
                properties?.payloadFormatIndicator === 0 ||
                properties?.payloadFormatIndicator === 1
                  ? String(properties.payloadFormatIndicator)
                  : ""
              }
              onChange={(raw) =>
                patchProperties({
                  payloadFormatIndicator:
                    raw === "0" ? 0 : raw === "1" ? 1 : undefined,
                })
              }
            />
            <TextInput
              label={t("props.responseTopic")}
              size="sm"
              placeholder={t("props.responseTopicPlaceholder")}
              autoComplete="off"
              isDisabled={disabled}
              value={properties?.responseTopic ?? ""}
              onChange={(responseTopic) => patchProperties({ responseTopic })}
            />
            <TextInput
              label={t("props.correlationData")}
              size="sm"
              placeholder={t("props.correlationDataPlaceholder")}
              autoComplete="off"
              isDisabled={disabled}
              value={properties?.correlationData ?? ""}
              onChange={(correlationData) => patchProperties({ correlationData })}
            />
            <TextInput
              label={`${t("props.messageExpiry")} (${t("props.messageExpiryUnit")})`}
              size="sm"
              placeholder="0"
              autoComplete="off"
              isDisabled={disabled}
              value={
                properties?.messageExpiryInterval !== undefined
                  ? String(properties.messageExpiryInterval)
                  : ""
              }
              onChange={(raw) => {
                const digits = raw.replace(/\D/g, "");
                patchProperties({
                  messageExpiryInterval: digits === "" ? undefined : Number(digits),
                });
              }}
            />
            <TextInput
              label={t("props.topicAlias")}
              size="sm"
              placeholder={t("props.topicAliasPlaceholder")}
              autoComplete="off"
              isDisabled={disabled}
              value={properties?.topicAlias !== undefined ? String(properties.topicAlias) : ""}
              onChange={(raw) => {
                const digits = raw.replace(/\D/g, "");
                if (digits === "") {
                  patchProperties({ topicAlias: undefined });
                  return;
                }
                const parsed = Math.min(65535, Math.max(1, Number(digits)));
                patchProperties({ topicAlias: parsed });
              }}
            />
          </div>

          {userPropRows.length > 0 ? (
            <div className="publish-user-props">
              <div className="publish-user-props-label">{t("props.userProperties")}</div>
              <div className="publish-user-props-list">
                {userPropRows.map((row, idx) => (
                  <div key={idx} className="publish-user-prop-row">
                    <TextInput
                      label={t("props.keyPlaceholder")}
                      isLabelHidden
                      size="sm"
                      placeholder={t("props.keyPlaceholder")}
                      autoComplete="off"
                      isDisabled={disabled}
                      value={row.key}
                      onChange={(key) => updateUserProperty(idx, { key })}
                    />
                    <TextInput
                      label={t("props.valuePlaceholder")}
                      isLabelHidden
                      size="sm"
                      placeholder={t("props.valuePlaceholder")}
                      autoComplete="off"
                      isDisabled={disabled}
                      value={row.value}
                      onChange={(value) => updateUserProperty(idx, { value })}
                    />
                    <button
                      type="button"
                      className="publish-user-prop-remove"
                      aria-label={t("props.removeProp")}
                      title={t("props.removeProp")}
                      onClick={() => removeUserProperty(idx)}
                    >
                      <X size={12} strokeWidth={2} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {binaryEncoding === "protobuf" ? (
        <div className="publish-codec-bar">
          <Selector
            label={t("publish.encodeProtoSchema")}
            isLabelHidden
            size="sm"
            width={160}
            placement="above"
            options={schemaSelectOptions}
            value={effectiveSchemaId}
            isDisabled={disabled || schemaSelectOptions.length === 0}
            onChange={(nextId) => {
              const id = String(nextId);
              const nextSchema = codecConfig?.schemas.find((s) => s.id === id);
              const firstMsg = nextSchema ? getParsedProtoSchema(nextSchema).messageNames[0] : "";
              onProtoSelectionChange?.({ protoSchemaId: id, protoMessageType: firstMsg });
            }}
          />
          <Selector
            label={t("publish.encodeProtoMessage")}
            isLabelHidden
            size="sm"
            width={185}
            placement="above"
            options={messageTypeOptions}
            value={effectiveMessageType}
            isDisabled={disabled || messageTypeOptions.length === 0}
            onChange={(nextType) =>
              onProtoSelectionChange?.({
                protoSchemaId: effectiveSchemaId,
                protoMessageType: String(nextType),
              })
            }
          />
          {!protoSchemaId && matchedProtoBinding && effectiveSchema ? (
            <span className="publish-codec-hint">
              {t("publish.encodeProtoAutoMatched", {
                schema: effectiveSchema.name,
                messageType: effectiveMessageType,
              })}
            </span>
          ) : null}
          {onOpenCodecManager ? (
            <button
              type="button"
              className="publish-props-link-btn"
              onClick={() => onOpenCodecManager("schemas")}
            >
              {t("publish.encodeProtoManage")}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="publish-editor-area">
        {format === "json" && binaryEncoding !== "hex" && binaryEncoding !== "base64" ? (
          <JsonPayloadEditor
            value={payload}
            onChange={onPayloadChange}
            onSubmit={canPublish ? onPublish : undefined}
            shortcutMode={publishShortcutMode}
            readOnly={disabled}
          />
        ) : (
          <textarea
            className="plaintext-publish-editor"
            aria-label="Plaintext payload"
            placeholder={
              binaryEncoding === "hex"
                ? t("publish.encodeHexPlaceholder")
                : binaryEncoding === "base64"
                  ? t("publish.encodeBase64Placeholder")
                  : t("publish.plaintextPlaceholder")
            }
            value={payload}
            disabled={disabled}
            onChange={(event) => onPayloadChange(event.target.value)}
            onKeyDown={(event) => {
              if (!canPublish || event.key !== "Enter") return;
              const matchEnter =
                publishShortcutMode === "enter" &&
                !event.shiftKey &&
                !event.altKey &&
                !event.ctrlKey &&
                !event.metaKey;
              if (matchEnter || event.ctrlKey || event.metaKey) {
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

          <Selector
            label={t("templates.folderField")}
            size="sm"
            options={folderSelectOptions}
            value={String(templateFolderId)}
            isDisabled={savePending}
            onChange={(val) => {
              const num = Number(val);
              if (Number.isFinite(num) && num >= 0) {
                setTemplateFolderId(num);
              }
            }}
          />

          <div className="template-save-preview">
            <span>{t("templates.topicPreview")}</span>
            <code>{topic.trim()}</code>
          </div>
        </ExplorerDialog>
      ) : null}

      {templateDialogOpen ? (
        <PublishTemplateDialog
          catalog={templateCatalog}
          activeTemplateId={activeTemplate?.id ?? null}
          collapsedFolderIds={collapsedTemplateFolderIds}
          onToggleFolderExpanded={onToggleTemplateFolderExpanded}
          onReorderTemplates={onReorderTemplates}
          onSaveTemplate={onSaveTemplate}
          onDeleteTemplate={handleDeleteTemplateFromDialog}
          onBatchDeleteTemplates={onBatchDeleteTemplates}
          onSaveTemplateFolder={onSaveTemplateFolder}
          onDeleteTemplateFolder={onDeleteTemplateFolder}
          onMoveTemplatesToFolder={onMoveTemplatesToFolder}
          onExportTemplates={onExportTemplates}
          onImportTemplates={onImportTemplates}
          onApplyTemplate={applyTemplate}
          onClose={() => setTemplateDialogOpen(false)}
        />
      ) : null}
    </section>
  );
}
