import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ToggleButton } from "@astryxdesign/core/ToggleButton";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  ArrowDownToLine,
  Braces,
  Check,
  CheckSquare,
  Copy,
  Download,
  FileCode2,
  FolderInput,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { countActiveMqtt5Properties, normalizeMqtt5Properties } from "../lib/mqtt5Props";
import { formatJsonPayload } from "../lib/mqttTopic";
import { formatPublishVariableTooltip } from "../lib/publishVariables";
import {
  buildTemplateFolderOptions,
  collectFolderTemplateIds,
} from "../lib/templateCatalog";
import { useAppToast } from "../lib/toast";
import type { TreeReorderPlan } from "../lib/treeOrder";
import type {
  MqttMessageProperties,
  PublishPayloadFormat,
  PublishTemplateSaveInput,
} from "../lib/types";
import type {
  PublishTemplate,
  TemplateCatalog,
  TemplateFolder,
} from "../mygo";
import { ExplorerDialog } from "./ExplorerDialog";
import {
  ExplorerAction,
  ExplorerSearch,
  ExplorerTree,
} from "./ExplorerTree";
import { JsonPayloadEditor } from "./JsonPayloadEditor";

interface PublishTemplateDialogProps {
  catalog: TemplateCatalog;
  activeTemplateId: number | null;
  collapsedFolderIds: readonly number[];
  onToggleFolderExpanded: (folderId: number, expanded: boolean) => void;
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
  onApplyTemplate: (tpl: PublishTemplate) => void;
  onClose: () => void;
}

interface TemplateDraft {
  folderId: number;
  name: string;
  topic: string;
  payload: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  format: PublishPayloadFormat;
  properties?: MqttMessageProperties;
}

const EMPTY_DRAFT: TemplateDraft = {
  folderId: 0,
  name: "",
  topic: "",
  payload: "",
  qos: 0,
  retained: false,
  format: "json",
  properties: undefined,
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
    folderId: tpl.folderId || 0,
    name: tpl.name,
    topic: tpl.topic,
    payload: tpl.payload,
    qos: normalizeQos(tpl.qos),
    retained: tpl.retained,
    format: normalizeFormat(tpl.format),
    properties: normalizeMqtt5Properties(tpl.properties as MqttMessageProperties | undefined),
  };
}

function arePropsEqual(
  a: MqttMessageProperties | undefined,
  b: MqttMessageProperties | undefined,
): boolean {
  const normA = normalizeMqtt5Properties(a);
  const normB = normalizeMqtt5Properties(b);
  return JSON.stringify(normA ?? null) === JSON.stringify(normB ?? null);
}

export function PublishTemplateDialog({
  catalog,
  activeTemplateId,
  collapsedFolderIds,
  onToggleFolderExpanded,
  onReorderTemplates,
  onSaveTemplate,
  onDeleteTemplate,
  onBatchDeleteTemplates,
  onSaveTemplateFolder,
  onDeleteTemplateFolder,
  onMoveTemplatesToFolder,
  onExportTemplates,
  onImportTemplates,
  onApplyTemplate,
  onClose,
}: PublishTemplateDialogProps) {
  const { t, locale } = useI18n();
  const showToast = useAppToast();
  const importFileInputRef = useRef<HTMLInputElement>(null);

  const templates = catalog.templates;
  const folders = catalog.folders;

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

  // Batch selection mode
  const [batchMode, setBatchMode] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(() => new Set());

  // Stacked sub-dialog states
  const [folderDialog, setFolderDialog] = useState<{
    id?: number;
    parentId: number;
    name: string;
  } | null>(null);
  const [folderDialogPending, setFolderDialogPending] = useState(false);
  const [folderDialogError, setFolderDialogError] = useState("");

  const [deleteFolderTarget, setDeleteFolderTarget] = useState<TemplateFolder | null>(null);
  const [deleteFolderPending, setDeleteFolderPending] = useState(false);
  const [deleteFolderError, setDeleteFolderError] = useState("");

  const [moveDialogIds, setMoveDialogIds] = useState<number[] | null>(null);
  const [moveTargetFolderId, setMoveTargetFolderId] = useState(0);
  const [movePending, setMovePending] = useState(false);
  const [moveError, setMoveError] = useState("");

  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false);
  const [batchDeletePending, setBatchDeletePending] = useState(false);
  const [batchDeleteError, setBatchDeleteError] = useState("");

  const [importTargetFolderId, setImportTargetFolderId] = useState(0);

  const hasSubDialogOpen = Boolean(
    folderDialog ||
      deleteFolderTarget ||
      moveDialogIds ||
      batchDeleteConfirmOpen,
  );

  const selectedTemplate = useMemo(
    () => (selectedId !== null ? templates.find((item) => item.id === selectedId) : undefined),
    [selectedId, templates],
  );

  const folderCounts = useMemo(() => {
    const childrenByParent = new Map<number, number[]>();
    for (const folder of folders) {
      const list = childrenByParent.get(folder.parentId);
      if (list) list.push(folder.id);
      else childrenByParent.set(folder.parentId, [folder.id]);
    }
    const directCount = new Map<number, number>();
    for (const tpl of templates) {
      directCount.set(tpl.folderId, (directCount.get(tpl.folderId) ?? 0) + 1);
    }

    const totals = new Map<number, number>();
    function countFolder(folderId: number, visiting: Set<number>): number {
      if (totals.has(folderId)) return totals.get(folderId)!;
      if (visiting.has(folderId)) return 0;
      visiting.add(folderId);
      let sum = directCount.get(folderId) ?? 0;
      for (const childId of childrenByParent.get(folderId) ?? []) {
        sum += countFolder(childId, visiting);
      }
      visiting.delete(folderId);
      totals.set(folderId, sum);
      return sum;
    }

    for (const folder of folders) {
      countFolder(folder.id, new Set());
    }
    return totals;
  }, [folders, templates]);

  const editorFolderOptions = useMemo(
    () => buildTemplateFolderOptions(folders, 0, t("templates.ungroupedFolder")),
    [folders, t],
  );

  const folderParentOptions = useMemo(
    () =>
      buildTemplateFolderOptions(
        folders,
        folderDialog?.id ?? 0,
        t("templates.ungroupedFolder"),
      ),
    [folderDialog?.id, folders, t],
  );

  const validCheckedIds = useMemo(() => {
    const existing = new Set(templates.map((item) => item.id));
    return Array.from(checkedIds).filter((id) => existing.has(id));
  }, [checkedIds, templates]);

  const draftPropsCount = countActiveMqtt5Properties(draft.properties);

  const isDirty = useMemo(() => {
    if (!selectedTemplate) {
      return (
        draft.folderId !== 0 ||
        draft.name.trim().length > 0 ||
        draft.topic.trim().length > 0 ||
        draft.payload.length > 0 ||
        draft.qos !== 0 ||
        draft.retained ||
        draft.format !== "json" ||
        draftPropsCount > 0
      );
    }
    return (
      draft.folderId !== (selectedTemplate.folderId || 0) ||
      draft.name !== selectedTemplate.name ||
      draft.topic !== selectedTemplate.topic ||
      draft.payload !== selectedTemplate.payload ||
      draft.qos !== normalizeQos(selectedTemplate.qos) ||
      draft.retained !== selectedTemplate.retained ||
      draft.format !== normalizeFormat(selectedTemplate.format) ||
      !arePropsEqual(
        draft.properties,
        selectedTemplate.properties as MqttMessageProperties | undefined,
      )
    );
  }, [draft, draftPropsCount, selectedTemplate]);

  const variableTooltipText = useMemo(() => formatPublishVariableTooltip(locale), [locale]);

  function selectTemplate(tpl: PublishTemplate) {
    if (pending) return;
    setSelectedId(tpl.id);
    setDraft(toTemplateDraft(tpl));
    setError("");
  }

  function startNewTemplate(folderId = 0) {
    if (pending) return;
    setSelectedId(null);
    setDraft({ ...EMPTY_DRAFT, folderId });
    setError("");
  }

  function updateDraft(patch: Partial<TemplateDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
    if (error) setError("");
  }

  function toggleTemplateChecked(templateId: number) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(templateId)) {
        next.delete(templateId);
      } else {
        next.add(templateId);
      }
      return next;
    });
  }

  function toggleSelectAllTemplates() {
    if (validCheckedIds.length === templates.length && templates.length > 0) {
      setCheckedIds(new Set());
      return;
    }
    setCheckedIds(new Set(templates.map((item) => item.id)));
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
      folderId: draft.folderId,
      name,
      topic,
      payload: draft.payload,
      qos: draft.qos,
      retained: draft.retained,
      format: draft.format,
      properties: draft.properties,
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

  async function duplicateTemplate(source: {
    folderId: number;
    name: string;
    topic: string;
    payload: string;
    qos: 0 | 1 | 2;
    retained: boolean;
    format: PublishPayloadFormat;
    properties?: MqttMessageProperties;
  }) {
    if (pending) return;
    const baseName = source.name.trim();
    const topic = source.topic.trim();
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
        folderId: source.folderId,
        name: `${baseName}${t("templates.copySuffix")}`,
        topic,
        payload: source.payload,
        qos: source.qos,
        retained: source.retained,
        format: source.format,
        properties: source.properties,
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

  async function deleteTemplateItem(target: PublishTemplate) {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const remaining = templates.filter((item) => item.id !== target.id);
      await onDeleteTemplate(target);
      if (selectedId === target.id) {
        const next = remaining[0];
        if (next) {
          setSelectedId(next.id);
          setDraft(toTemplateDraft(next));
        } else {
          setSelectedId(null);
          setDraft({ ...EMPTY_DRAFT });
        }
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

  function openMoveDialog(ids: number[], currentFolderId = 0) {
    if (ids.length === 0) return;
    setMoveDialogIds(ids);
    setMoveTargetFolderId(currentFolderId);
    setMoveError("");
  }

  async function submitFolderDialog() {
    if (!folderDialog || folderDialogPending) return;
    if (!folderDialog.name.trim()) {
      setFolderDialogError(t("templates.errNeedFolderName"));
      return;
    }
    setFolderDialogPending(true);
    setFolderDialogError("");
    try {
      await onSaveTemplateFolder(folderDialog);
      setFolderDialog(null);
    } catch (err) {
      setFolderDialogError(
        err instanceof Error ? err.message : t("templates.folderActionFailed"),
      );
    } finally {
      setFolderDialogPending(false);
    }
  }

  async function submitDeleteFolder() {
    if (!deleteFolderTarget || deleteFolderPending) return;
    setDeleteFolderPending(true);
    setDeleteFolderError("");
    try {
      await onDeleteTemplateFolder(deleteFolderTarget);
      if (draft.folderId === deleteFolderTarget.id) {
        setDraft((prev) => ({ ...prev, folderId: deleteFolderTarget.parentId || 0 }));
      }
      setDeleteFolderTarget(null);
    } catch (err) {
      setDeleteFolderError(
        err instanceof Error ? err.message : t("templates.folderActionFailed"),
      );
    } finally {
      setDeleteFolderPending(false);
    }
  }

  async function submitMoveToFolder() {
    if (!moveDialogIds || movePending) return;
    setMovePending(true);
    setMoveError("");
    try {
      await onMoveTemplatesToFolder(moveDialogIds, moveTargetFolderId);
      if (selectedId !== null && moveDialogIds.includes(selectedId)) {
        setDraft((prev) => ({ ...prev, folderId: moveTargetFolderId }));
      }
      setMoveDialogIds(null);
    } catch (err) {
      setMoveError(err instanceof Error ? err.message : t("templates.moveFailed"));
    } finally {
      setMovePending(false);
    }
  }

  async function submitBatchDelete() {
    if (validCheckedIds.length === 0 || batchDeletePending) return;
    setBatchDeletePending(true);
    setBatchDeleteError("");
    try {
      const deletedSet = new Set(validCheckedIds);
      await onBatchDeleteTemplates(validCheckedIds);
      setCheckedIds(new Set());
      setBatchDeleteConfirmOpen(false);
      if (selectedId !== null && deletedSet.has(selectedId)) {
        const remaining = templates.filter((item) => !deletedSet.has(item.id));
        const next = remaining[0];
        if (next) {
          setSelectedId(next.id);
          setDraft(toTemplateDraft(next));
        } else {
          setSelectedId(null);
          setDraft({ ...EMPTY_DRAFT });
        }
      }
    } catch (err) {
      setBatchDeleteError(
        err instanceof Error ? err.message : t("templates.batchDeleteFailed"),
      );
    } finally {
      setBatchDeletePending(false);
    }
  }

  async function handleExportIds(ids: number[]) {
    try {
      await onExportTemplates(ids);
    } catch (err) {
      showToast({
        body: err instanceof Error ? err.message : t("templates.exportFailed"),
        type: "error",
        uniqueID: "tpl-export-err",
      });
    }
  }

  async function handleImportFileSelected(file: File) {
    try {
      const rawJSON = await file.text();
      await onImportTemplates(importTargetFolderId, rawJSON);
    } catch (err) {
      showToast({
        body: err instanceof Error ? err.message : t("templates.importFailed"),
        type: "error",
        uniqueID: "tpl-import-err",
      });
    } finally {
      if (importFileInputRef.current) {
        importFileInputRef.current.value = "";
      }
    }
  }

  return (
    <Dialog
      isOpen
      aria-label={t("templates.managerAria")}
      onOpenChange={(open) => {
        if (!open && !pending && !hasSubDialogOpen) onClose();
      }}
      className="workspace-dialog template-manager-dialog"
      width={860}
      maxHeight="86dvh"
      padding={0}
    >
      <div className="template-manager-shell">
        <aside className="template-manager-sidebar" aria-label={t("templates.savedSidebarAria")}>
          <div className="sidebar-header template-sidebar-header">
            <div className="sidebar-title-group">
              <h2>{t("templates.managerTitle")}</h2>
              {templates.length > 0 ? (
                <span className="sidebar-count">{templates.length}</span>
              ) : null}
            </div>
            <div className="pane-actions">
              <ExplorerAction
                label={t("templates.newFolder")}
                icon={FolderPlus}
                disabled={pending}
                onClick={() => {
                  setFolderDialogError("");
                  setFolderDialog({ parentId: 0, name: "" });
                }}
              />
              <ExplorerAction
                label={t("templates.newBtn")}
                icon={Plus}
                disabled={pending}
                onClick={() => startNewTemplate(0)}
              />
              <Tooltip
                content={batchMode ? t("templates.exitBatchMode") : t("templates.batchMode")}
                placement="below"
              >
                <ToggleButton
                  label={t("templates.batchMode")}
                  icon={<CheckSquare size={13} strokeWidth={1.75} aria-hidden="true" />}
                  size="sm"
                  isIconOnly
                  isDisabled={pending || templates.length === 0}
                  isPressed={batchMode}
                  onPressedChange={(pressed) => {
                    setBatchMode(pressed);
                    if (!pressed) setCheckedIds(new Set());
                  }}
                />
              </Tooltip>
              <DropdownMenu
                menuWidth={172}
                placement="below"
                alignment="end"
                hasChevron={false}
                renderTrigger={(triggerProps) => (
                  <button
                    type="button"
                    className="explorer-action-btn"
                    aria-label={t("templates.moreActions")}
                    title={t("templates.moreActions")}
                    disabled={pending}
                    {...triggerProps}
                  >
                    <MoreHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
                items={[
                  {
                    id: "import-templates",
                    label: t("templates.importBtn"),
                    icon: <Upload size={13} aria-hidden="true" />,
                    onClick: () => {
                      setImportTargetFolderId(0);
                      importFileInputRef.current?.click();
                    },
                  },
                  {
                    id: "export-all-templates",
                    label: t("templates.exportAllBtn"),
                    icon: <Download size={13} aria-hidden="true" />,
                    isDisabled: templates.length === 0,
                    onClick: () => void handleExportIds([]),
                  },
                ]}
              />
            </div>
          </div>

          <input
            ref={importFileInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFileSelected(file);
            }}
          />

          <ExplorerSearch
            label={t("templates.searchPlaceholder")}
            value={searchQuery}
            disabled={pending}
            onChange={setSearchQuery}
          />

          {batchMode ? (
            <div className="template-batch-bar">
              <div className="template-batch-bar-top">
                <span className="template-batch-count">
                  {t("templates.selectedCount", { count: validCheckedIds.length })}
                </span>
                <button
                  type="button"
                  className="template-batch-link-btn"
                  onClick={toggleSelectAllTemplates}
                >
                  {validCheckedIds.length === templates.length && templates.length > 0
                    ? t("templates.clearSelection")
                    : t("templates.selectAll")}
                </button>
              </div>
              <div className="template-batch-actions">
                <Tooltip content={t("templates.batchMove")} placement="below">
                  <Button
                    label={t("templates.batchMove")}
                    icon={<FolderInput size={12} strokeWidth={1.8} aria-hidden="true" />}
                    variant="secondary"
                    size="sm"
                    isIconOnly
                    isDisabled={validCheckedIds.length === 0}
                    onClick={() => openMoveDialog(validCheckedIds)}
                  />
                </Tooltip>
                <Tooltip content={t("templates.batchExport")} placement="below">
                  <Button
                    label={t("templates.batchExport")}
                    icon={<Download size={12} strokeWidth={1.8} aria-hidden="true" />}
                    variant="secondary"
                    size="sm"
                    isIconOnly
                    isDisabled={validCheckedIds.length === 0}
                    onClick={() => void handleExportIds(validCheckedIds)}
                  />
                </Tooltip>
                <Tooltip content={t("templates.batchDelete")} placement="below">
                  <Button
                    label={t("templates.batchDelete")}
                    icon={<Trash2 size={12} strokeWidth={1.8} aria-hidden="true" />}
                    variant="destructive"
                    size="sm"
                    isIconOnly
                    isDisabled={validCheckedIds.length === 0}
                    onClick={() => {
                      setBatchDeleteError("");
                      setBatchDeleteConfirmOpen(true);
                    }}
                  />
                </Tooltip>
              </div>
            </div>
          ) : null}

          <div className="sidebar-scroll template-manager-tree-scroll">
            <ExplorerTree<TemplateFolder, PublishTemplate>
              label={t("templates.treeLabel")}
              treeKey="publish-templates"
              folders={folders}
              entries={templates}
              entryLabel={(tpl) => tpl.name}
              entrySearch={(tpl) => `${tpl.name} ${tpl.topic}`}
              entryIcon={FileCode2}
              entryTooltip={(tpl) => tpl.topic}
              entryStartContent={
                batchMode
                  ? (tpl) => {
                      const isChecked = checkedIds.has(tpl.id);
                      return (
                        <span
                          className={`template-checkbox${isChecked ? " is-checked" : ""}`}
                          aria-hidden="true"
                        >
                          {isChecked ? <Check size={10} strokeWidth={2.6} /> : null}
                        </span>
                      );
                    }
                  : undefined
              }
              folderEndContent={(folder) => {
                const count = folderCounts.get(folder.id) ?? 0;
                return count > 0 ? <span className="tree-count-pill">{count}</span> : null;
              }}
              search={searchQuery}
              selection={selectedId !== null ? { kind: "entry", id: selectedId } : null}
              collapsedFolderIds={collapsedFolderIds}
              folderClickMode="toggle"
              onToggleFolderExpanded={onToggleFolderExpanded}
              onReorder={batchMode ? undefined : onReorderTemplates}
              emptyLabel={t("templates.emptyTree")}
              isDisabled={pending}
              onSelect={(node) => {
                if (node.kind !== "entry") return;
                if (batchMode) {
                  toggleTemplateChecked(node.item.id);
                }
                selectTemplate(node.item);
              }}
              onDoubleClickEntry={(tpl) => {
                if (pending || batchMode) return;
                onApplyTemplate(tpl);
                onClose();
              }}
              emptyActions={() => [
                {
                  label: t("templates.newBtn"),
                  icon: <Plus size={14} aria-hidden="true" />,
                  onClick: () => startNewTemplate(0),
                },
                {
                  label: t("templates.newFolder"),
                  icon: <FolderPlus size={14} aria-hidden="true" />,
                  onClick: () => {
                    setFolderDialogError("");
                    setFolderDialog({ parentId: 0, name: "" });
                  },
                },
                { type: "divider" as const },
                {
                  label: t("templates.importBtn"),
                  icon: <Upload size={14} aria-hidden="true" />,
                  onClick: () => {
                    setImportTargetFolderId(0);
                    importFileInputRef.current?.click();
                  },
                },
                {
                  label: t("templates.exportAllBtn"),
                  icon: <Download size={14} aria-hidden="true" />,
                  isDisabled: templates.length === 0,
                  onClick: () => void handleExportIds([]),
                },
              ]}
              actions={(node) => {
                if (node.kind === "folder") {
                  const folderTplIds = collectFolderTemplateIds(folders, templates, node.item.id);
                  return [
                    {
                      label: t("templates.newTemplateInFolder"),
                      icon: <Plus size={14} aria-hidden="true" />,
                      onClick: () => startNewTemplate(node.item.id),
                    },
                    {
                      label: t("templates.newSubfolder"),
                      icon: <FolderPlus size={14} aria-hidden="true" />,
                      onClick: () => {
                        setFolderDialogError("");
                        setFolderDialog({ parentId: node.item.id, name: "" });
                      },
                    },
                    { type: "divider" as const },
                    {
                      label: t("templates.importBtn"),
                      icon: <Upload size={14} aria-hidden="true" />,
                      onClick: () => {
                        setImportTargetFolderId(node.item.id);
                        importFileInputRef.current?.click();
                      },
                    },
                    {
                      label: t("templates.exportFolderBtn"),
                      icon: <Download size={14} aria-hidden="true" />,
                      isDisabled: folderTplIds.length === 0,
                      onClick: () => void handleExportIds(folderTplIds),
                    },
                    { type: "divider" as const },
                    {
                      label: t("templates.editFolder"),
                      icon: <Pencil size={14} aria-hidden="true" />,
                      onClick: () => {
                        setFolderDialogError("");
                        setFolderDialog({
                          id: node.item.id,
                          parentId: node.item.parentId,
                          name: node.item.name,
                        });
                      },
                    },
                    {
                      label: t("templates.deleteFolder"),
                      icon: <Trash2 size={14} aria-hidden="true" />,
                      variant: "destructive",
                      onClick: () => {
                        setDeleteFolderError("");
                        setDeleteFolderTarget(node.item);
                      },
                    },
                  ];
                }

                const tpl = node.item;
                return [
                  {
                    label: t("templates.applyBtn"),
                    icon: <ArrowDownToLine size={14} aria-hidden="true" />,
                    onClick: () => {
                      onApplyTemplate(tpl);
                      onClose();
                    },
                  },
                  {
                    label: t("templates.duplicateBtn"),
                    icon: <Copy size={14} aria-hidden="true" />,
                    onClick: () =>
                      void duplicateTemplate({
                        folderId: tpl.folderId,
                        name: tpl.name,
                        topic: tpl.topic,
                        payload: tpl.payload,
                        qos: normalizeQos(tpl.qos),
                        retained: tpl.retained,
                        format: normalizeFormat(tpl.format),
                        properties: normalizeMqtt5Properties(
                          tpl.properties as MqttMessageProperties | undefined,
                        ),
                      }),
                  },
                  {
                    label: t("templates.moveToFolderAction"),
                    icon: <FolderInput size={14} aria-hidden="true" />,
                    onClick: () => openMoveDialog([tpl.id], tpl.folderId || 0),
                  },
                  {
                    label: t("templates.exportOneAction"),
                    icon: <Download size={14} aria-hidden="true" />,
                    onClick: () => void handleExportIds([tpl.id]),
                  },
                  { type: "divider" as const },
                  {
                    label: t("common.delete"),
                    icon: <Trash2 size={14} aria-hidden="true" />,
                    variant: "destructive",
                    onClick: () => void deleteTemplateItem(tpl),
                  },
                ];
              }}
            />
          </div>
        </aside>

        <div className="template-manager-main">
          <div className="template-manager-editor-header">
            <div className="template-editor-heading-wrap">
              <span className="template-editor-heading">
                {selectedTemplate ? t("templates.editTemplateTitle") : t("templates.newTemplateTitle")}
              </span>
              {selectedId === null ? (
                <span className="template-list-draft-badge">{t("templates.newBadge")}</span>
              ) : null}
              {selectedTemplate && selectedTemplate.id === activeTemplateId ? (
                <span className="template-list-active-badge">{t("templates.inUseBadge")}</span>
              ) : null}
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
            <div className="template-editor-name-folder-row">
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

              <Selector
                label={t("templates.folderField")}
                size="sm"
                options={editorFolderOptions}
                value={String(draft.folderId)}
                isDisabled={pending}
                onChange={(val) => {
                  const num = Number(val);
                  if (Number.isFinite(num) && num >= 0) {
                    updateDraft({ folderId: num });
                  }
                }}
              />
            </div>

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

              {draftPropsCount > 0 ? (
                <div className="template-editor-props-pill">
                  <span>{t("templates.mqtt5PropsAttached", { count: draftPropsCount })}</span>
                  <button
                    type="button"
                    className="template-editor-props-clear"
                    title={t("templates.clearMqtt5Props")}
                    aria-label={t("templates.clearMqtt5Props")}
                    disabled={pending}
                    onClick={() => updateDraft({ properties: undefined })}
                  >
                    <X size={11} strokeWidth={2} />
                  </button>
                </div>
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
                onClick={() => {
                  if (selectedTemplate) void deleteTemplateItem(selectedTemplate);
                }}
              />
              <Button
                label={t("templates.duplicateBtn")}
                icon={<Copy size={13} strokeWidth={1.7} aria-hidden="true" />}
                variant="ghost"
                size="sm"
                isDisabled={pending || !draft.name.trim() || !draft.topic.trim()}
                onClick={() => void duplicateTemplate(draft)}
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

      {folderDialog ? (
        <ExplorerDialog
          title={folderDialog.id ? t("templates.editFolder") : t("templates.newFolder")}
          deleting={false}
          pending={folderDialogPending}
          error={folderDialogError}
          width={400}
          action={() => void submitFolderDialog()}
          onClose={() => {
            if (!folderDialogPending) setFolderDialog(null);
          }}
        >
          <TextInput
            label={t("templates.folderNameLabel")}
            size="sm"
            isRequired
            hasAutoFocus
            autoComplete="off"
            placeholder={t("templates.folderNamePlaceholder")}
            value={folderDialog.name}
            isDisabled={folderDialogPending}
            onChange={(name) => setFolderDialog((prev) => (prev ? { ...prev, name } : prev))}
          />
          <Selector
            label={t("templates.parentFolderLabel")}
            size="sm"
            options={folderParentOptions}
            value={String(folderDialog.parentId)}
            isDisabled={folderDialogPending}
            onChange={(val) => {
              const num = Number(val);
              if (Number.isFinite(num) && num >= 0) {
                setFolderDialog((prev) => (prev ? { ...prev, parentId: num } : prev));
              }
            }}
          />
        </ExplorerDialog>
      ) : null}

      {deleteFolderTarget ? (
        <ExplorerDialog
          title={t("templates.deleteFolder")}
          deleting
          pending={deleteFolderPending}
          error={deleteFolderError}
          width={400}
          action={() => void submitDeleteFolder()}
          onClose={() => {
            if (!deleteFolderPending) setDeleteFolderTarget(null);
          }}
        >
          <p className="delete-description">
            {t("templates.deleteFolderConfirm", { name: deleteFolderTarget.name })}
            {t("templates.deleteFolderNote")}
          </p>
        </ExplorerDialog>
      ) : null}

      {moveDialogIds ? (
        <ExplorerDialog
          title={t("templates.moveDialogTitle")}
          deleting={false}
          pending={movePending}
          error={moveError}
          width={400}
          action={() => void submitMoveToFolder()}
          onClose={() => {
            if (!movePending) setMoveDialogIds(null);
          }}
        >
          <p className="template-subdialog-summary">
            {t("templates.moveSummary", { count: moveDialogIds.length })}
          </p>
          <Selector
            label={t("templates.targetFolderLabel")}
            size="sm"
            options={editorFolderOptions}
            value={String(moveTargetFolderId)}
            isDisabled={movePending}
            onChange={(val) => {
              const num = Number(val);
              if (Number.isFinite(num) && num >= 0) {
                setMoveTargetFolderId(num);
              }
            }}
          />
        </ExplorerDialog>
      ) : null}

      {batchDeleteConfirmOpen ? (
        <ExplorerDialog
          title={t("templates.batchDeleteTitle")}
          deleting
          pending={batchDeletePending}
          error={batchDeleteError}
          width={400}
          action={() => void submitBatchDelete()}
          onClose={() => {
            if (!batchDeletePending) setBatchDeleteConfirmOpen(false);
          }}
        >
          <p className="delete-description">
            {t("templates.batchDeleteConfirm", { count: validCheckedIds.length })}
          </p>
        </ExplorerDialog>
      ) : null}
    </Dialog>
  );
}
