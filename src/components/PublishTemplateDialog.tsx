import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { ArrowDownToLine, Braces, Copy, Plus, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "../lib/i18n";
import { formatJsonPayload } from "../lib/mqttTopic";
import { formatPublishVariableTooltip } from "../lib/publishVariables";
import { useAppToast } from "../lib/toast";
import type { PublishPayloadFormat, PublishTemplateSaveInput } from "../lib/types";
import type { PublishTemplate } from "../mygo";
import { JsonPayloadEditor } from "./JsonPayloadEditor";

interface PublishTemplateDialogProps {
  templates: PublishTemplate[];
  activeTemplateId: number | null;
  onSaveTemplate: (input: PublishTemplateSaveInput) => Promise<PublishTemplate | undefined>;
  onDeleteTemplate: (tpl: PublishTemplate) => void | Promise<void>;
  onApplyTemplate: (tpl: PublishTemplate) => void;
  onClose: () => void;
}

interface TemplateDraft {
  name: string;
  topic: string;
  payload: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  format: PublishPayloadFormat;
}

const EMPTY_DRAFT: TemplateDraft = {
  name: "",
  topic: "",
  payload: "",
  qos: 0,
  retained: false,
  format: "json",
};

const qosOptions = [
  { value: "0", label: "QoS 0" },
  { value: "1", label: "QoS 1" },
  { value: "2", label: "QoS 2" },
];

function normalizeQos(qos: number): 0 | 1 | 2 {
  return qos === 1 || qos === 2 ? qos : 0;
}

function normalizeFormat(format: string): PublishPayloadFormat {
  return format === "plaintext" ? "plaintext" : "json";
}

function toTemplateDraft(tpl: PublishTemplate): TemplateDraft {
  return {
    name: tpl.name,
    topic: tpl.topic,
    payload: tpl.payload,
    qos: normalizeQos(tpl.qos),
    retained: tpl.retained,
    format: normalizeFormat(tpl.format),
  };
}

export function PublishTemplateDialog({
  templates,
  activeTemplateId,
  onSaveTemplate,
  onDeleteTemplate,
  onApplyTemplate,
  onClose,
}: PublishTemplateDialogProps) {
  const { t, locale } = useI18n();
  const showToast = useAppToast();

  const initialTemplate =
    (activeTemplateId !== null ? templates.find((item) => item.id === activeTemplateId) : undefined) ??
    templates[0];

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(initialTemplate?.id ?? null);
  const [draft, setDraft] = useState<TemplateDraft>(() =>
    initialTemplate ? toTemplateDraft(initialTemplate) : { ...EMPTY_DRAFT },
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const selectedTemplate = useMemo(
    () => (selectedId !== null ? templates.find((item) => item.id === selectedId) : undefined),
    [selectedId, templates],
  );

  const filteredTemplates = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    if (!keyword) return templates;
    return templates.filter(
      (item) =>
        item.name.toLowerCase().includes(keyword) || item.topic.toLowerCase().includes(keyword),
    );
  }, [searchQuery, templates]);

  const isDirty = useMemo(() => {
    if (!selectedTemplate) {
      return (
        draft.name.trim().length > 0 ||
        draft.topic.trim().length > 0 ||
        draft.payload.length > 0 ||
        draft.qos !== 0 ||
        draft.retained ||
        draft.format !== "json"
      );
    }
    return (
      draft.name !== selectedTemplate.name ||
      draft.topic !== selectedTemplate.topic ||
      draft.payload !== selectedTemplate.payload ||
      draft.qos !== normalizeQos(selectedTemplate.qos) ||
      draft.retained !== selectedTemplate.retained ||
      draft.format !== normalizeFormat(selectedTemplate.format)
    );
  }, [draft, selectedTemplate]);

  const variableTooltipText = useMemo(() => formatPublishVariableTooltip(locale), [locale]);

  function selectTemplate(tpl: PublishTemplate) {
    if (pending) return;
    setSelectedId(tpl.id);
    setDraft(toTemplateDraft(tpl));
    setError("");
  }

  function startNewTemplate() {
    if (pending) return;
    setSelectedId(null);
    setDraft({ ...EMPTY_DRAFT });
    setError("");
  }

  function updateDraft(patch: Partial<TemplateDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
    if (error) setError("");
  }

  async function saveDraft(targetId?: number): Promise<PublishTemplate | undefined> {
    const name = draft.name.trim();
    const topic = draft.topic.trim();
    if (!name) {
      setError(t("templates.errNeedName"));
      return undefined;
    }
    if (!topic) {
      setError(t("templates.errNeedTopic"));
      return undefined;
    }
    return onSaveTemplate({
      id: targetId,
      name,
      topic,
      payload: draft.payload,
      qos: draft.qos,
      retained: draft.retained,
      format: draft.format,
    });
  }

  async function handleSave() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const saved = await saveDraft(selectedTemplate?.id);
      if (saved) {
        setSelectedId(saved.id);
        setDraft(toTemplateDraft(saved));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("templates.saveFailed"));
    } finally {
      setPending(false);
    }
  }

  async function handleDuplicate() {
    if (pending) return;
    const baseName = draft.name.trim();
    const topic = draft.topic.trim();
    if (!baseName) {
      setError(t("templates.errCopyNeedName"));
      return;
    }
    if (!topic) {
      setError(t("templates.errCopyNeedTopic"));
      return;
    }

    setPending(true);
    setError("");
    try {
      const saved = await onSaveTemplate({
        name: `${baseName}${t("templates.copySuffix")}`,
        topic,
        payload: draft.payload,
        qos: draft.qos,
        retained: draft.retained,
        format: draft.format,
      });
      if (saved) {
        setSelectedId(saved.id);
        setDraft(toTemplateDraft(saved));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("templates.errCopyFailed"));
    } finally {
      setPending(false);
    }
  }

  async function handleDelete() {
    if (!selectedTemplate || pending) return;
    setPending(true);
    setError("");
    try {
      const remaining = templates.filter((item) => item.id !== selectedTemplate.id);
      await onDeleteTemplate(selectedTemplate);
      const next = remaining[0];
      if (next) {
        setSelectedId(next.id);
        setDraft(toTemplateDraft(next));
      } else {
        setSelectedId(null);
        setDraft({ ...EMPTY_DRAFT });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("templates.errDeleteFailed"));
    } finally {
      setPending(false);
    }
  }

  async function handleApply() {
    if (pending) return;
    if (selectedTemplate && !isDirty) {
      onApplyTemplate(selectedTemplate);
      onClose();
      return;
    }

    setPending(true);
    setError("");
    try {
      const saved = await saveDraft(selectedTemplate?.id);
      if (saved) {
        onApplyTemplate(saved);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("templates.errApplyFailed"));
    } finally {
      setPending(false);
    }
  }

  function handleFormatJson() {
    const result = formatJsonPayload(draft.payload);
    if (!result.valid) {
      showToast({
        body: t("publish.invalidJson"),
        type: "error",
        uniqueID: "tpl-dialog-json-invalid",
      });
      return;
    }
    updateDraft({ payload: result.formatted });
  }

  return (
    <Dialog
      isOpen
      aria-label={t("templates.managerAria")}
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      className="workspace-dialog template-manager-dialog"
      width={780}
      maxHeight="86dvh"
      padding={0}
    >
      <div className="template-manager-shell">
        <aside className="template-manager-sidebar" aria-label={t("templates.savedSidebarAria")}>
          <div className="template-manager-sidebar-header">
            <div className="template-manager-sidebar-title-row">
              <h2 className="template-manager-sidebar-title">{t("templates.managerTitle")}</h2>
              <span className="template-manager-count">{templates.length}</span>
            </div>
            <Button
              label={t("templates.newBtn")}
              icon={<Plus size={13} strokeWidth={1.8} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isDisabled={pending}
              onClick={startNewTemplate}
            />
          </div>

          <div className="template-manager-search">
            <TextInput
              label={t("templates.searchLabel")}
              isLabelHidden
              size="sm"
              hasClear
              autoComplete="off"
              placeholder={t("templates.searchPlaceholder")}
              value={searchQuery}
              isDisabled={pending}
              onChange={setSearchQuery}
            />
          </div>

          <div className="template-manager-list" role="listbox" aria-label={t("templates.listAria")}>
            {selectedId === null ? (
              <button
                type="button"
                role="option"
                aria-selected
                className="template-list-item is-selected"
                onClick={startNewTemplate}
              >
                <div className="template-list-top">
                  <span className="template-list-name">
                    {draft.name.trim() || t("templates.newTemplateTitle")}
                  </span>
                  <span className="template-list-draft-badge">{t("templates.newBadge")}</span>
                </div>
                <div className="template-list-topic">
                  {draft.topic.trim() || t("templates.noTopicYet")}
                </div>
              </button>
            ) : null}

            {filteredTemplates.map((tpl) => {
              const isSelected = tpl.id === selectedId;
              const isActiveInPanel = tpl.id === activeTemplateId;
              const fmtLabel = normalizeFormat(tpl.format) === "plaintext" ? "Text" : "JSON";
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`template-list-item${isSelected ? " is-selected" : ""}`}
                  onClick={() => selectTemplate(tpl)}
                  onDoubleClick={() => {
                    if (pending) return;
                    onApplyTemplate(tpl);
                    onClose();
                  }}
                >
                  <div className="template-list-top">
                    <span className="template-list-name" title={tpl.name}>
                      {tpl.name}
                    </span>
                    {isActiveInPanel ? (
                      <span className="template-list-active-badge">{t("templates.inUseBadge")}</span>
                    ) : null}
                  </div>
                  <div className="template-list-topic" title={tpl.topic}>
                    {tpl.topic}
                  </div>
                  <div className="template-list-meta">
                    <span className="template-meta-pill">QoS {normalizeQos(tpl.qos)}</span>
                    {tpl.retained ? <span className="template-meta-pill">Retain</span> : null}
                    <span className="template-meta-pill">{fmtLabel}</span>
                  </div>
                </button>
              );
            })}

            {filteredTemplates.length === 0 && selectedId !== null ? (
              <div className="template-list-empty">
                {templates.length === 0 ? t("templates.emptyNone") : t("templates.emptyNoMatch")}
              </div>
            ) : null}
          </div>
        </aside>

        <div className="template-manager-main">
          <div className="template-manager-editor-header">
            <div className="template-editor-heading-wrap">
              <span className="template-editor-heading">
                {selectedTemplate ? t("templates.editTemplateTitle") : t("templates.newTemplateTitle")}
              </span>
              {isDirty ? <span className="template-dirty-pill">{t("templates.unsavedBadge")}</span> : null}
            </div>
            <Button
              label={t("common.close")}
              icon={<X size={14} strokeWidth={1.8} aria-hidden="true" />}
              variant="ghost"
              size="sm"
              isIconOnly
              isDisabled={pending}
              onClick={onClose}
            />
          </div>

          <div className="template-manager-editor-body">
            <div className="template-editor-top-fields">
              <TextInput
                label={t("templates.nameLabel")}
                size="sm"
                isRequired
                autoComplete="off"
                placeholder={t("templates.namePlaceholder")}
                value={draft.name}
                isDisabled={pending}
                onChange={(name) => updateDraft({ name })}
              />

              <TextInput
                label={t("templates.topicField")}
                size="sm"
                isRequired
                hasClear
                autoComplete="off"
                placeholder={t("templates.topicFieldPlaceholder")}
                value={draft.topic}
                isDisabled={pending}
                onChange={(topic) => updateDraft({ topic })}
              />
            </div>

            <div className="template-editor-controls">
              <Selector
                label={t("publish.qosLabel")}
                isLabelHidden
                size="sm"
                width={90}
                placement="below"
                options={qosOptions}
                value={String(draft.qos)}
                isDisabled={pending}
                onChange={(value) => {
                  const numeric = Number(value);
                  if (numeric === 0 || numeric === 1 || numeric === 2) {
                    updateDraft({ qos: numeric });
                  }
                }}
              />

              <div className="publish-retain-switch">
                <Switch
                  label="Retain"
                  size="sm"
                  value={draft.retained}
                  isDisabled={pending}
                  onChange={(retained) => updateDraft({ retained })}
                />
              </div>

              <SegmentedControl
                label={t("templates.formatField")}
                size="sm"
                value={draft.format}
                isDisabled={pending}
                onChange={(value) => {
                  if (value === "json" || value === "plaintext") {
                    updateDraft({ format: value });
                  }
                }}
              >
                <SegmentedControlItem value="json" label="JSON" />
                <SegmentedControlItem value="plaintext" label="Plaintext" />
              </SegmentedControl>

              {draft.format === "json" ? (
                <Tooltip content={t("publish.formatJson")} placement="below">
                  <Button
                    label={t("publish.formatJson")}
                    icon={<Braces size={14} strokeWidth={1.7} aria-hidden="true" />}
                    variant="ghost"
                    size="sm"
                    isIconOnly
                    isDisabled={pending}
                    onClick={handleFormatJson}
                  />
                </Tooltip>
              ) : null}
            </div>

            <div className="template-editor-payload">
              {draft.format === "json" ? (
                <JsonPayloadEditor
                  key={selectedId ?? "new"}
                  value={draft.payload}
                  onChange={(payload) => updateDraft({ payload })}
                  readOnly={pending}
                />
              ) : (
                <textarea
                  className="plaintext-publish-editor"
                  aria-label={t("templates.plaintextAria")}
                  placeholder={t("templates.plaintextPlaceholder")}
                  value={draft.payload}
                  disabled={pending}
                  onChange={(event) => updateDraft({ payload: event.target.value })}
                />
              )}
            </div>

            <div className="template-editor-vars">
              <Tooltip content={variableTooltipText} placement="above">
                <span className="publish-var-chip" tabIndex={0}>
                  {t("publish.varsChip")}
                </span>
              </Tooltip>
              <span className="template-dblclick-hint">{t("templates.dblClickHint")}</span>
            </div>

            {error ? <p className="form-error">{error}</p> : null}
          </div>

          <div className="template-manager-footer">
            <div className="template-manager-footer-left">
              <Button
                label={t("common.delete")}
                icon={<Trash2 size={13} strokeWidth={1.7} aria-hidden="true" />}
                variant="destructive"
                size="sm"
                isDisabled={!selectedTemplate || pending}
                onClick={() => void handleDelete()}
              />
              <Button
                label={t("templates.duplicateBtn")}
                icon={<Copy size={13} strokeWidth={1.7} aria-hidden="true" />}
                variant="ghost"
                size="sm"
                isDisabled={pending || !draft.name.trim() || !draft.topic.trim()}
                onClick={() => void handleDuplicate()}
              />
            </div>

            <div className="template-manager-footer-right">
              <Button
                label={selectedTemplate ? t("templates.saveChangesBtn") : t("templates.saveNewBtn")}
                variant="secondary"
                size="sm"
                isLoading={pending}
                isDisabled={Boolean(selectedTemplate && !isDirty)}
                onClick={() => void handleSave()}
              />
              <Button
                label={t("templates.applyBtn")}
                icon={<ArrowDownToLine size={13} strokeWidth={1.8} aria-hidden="true" />}
                variant="primary"
                size="sm"
                isDisabled={pending}
                onClick={() => void handleApply()}
              />
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
