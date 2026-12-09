import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Check, Slash } from "lucide-react";
import { useActionState, useState } from "react";
import { useI18n } from "../lib/i18n";
import { TOPIC_COLOR_OPTIONS } from "../lib/topicColors";
import type { Subscription, TopicFolder } from "../mygo";
import { ExplorerDialog } from "./ExplorerDialog";
import { folderOptions, type ExplorerNode } from "./ExplorerTree";

export type TopicNode = ExplorerNode<TopicFolder, Subscription>;
export type SubscriptionDialogRequest = { mode: "edit" | "delete"; node: TopicNode };

interface SubscriptionDialogProps {
  request: SubscriptionDialogRequest;
  folders: TopicFolder[];
  protocolVersion?: string;
  onSubmit: (request: SubscriptionDialogRequest) => Promise<void>;
  onClose: () => void;
}

const qosOptions = ["0", "1", "2"].map((value) => ({ value, label: `QoS ${value}` }));

export default function SubscriptionDialog({
  request,
  folders,
  protocolVersion = "5.0",
  onSubmit,
  onClose,
}: SubscriptionDialogProps) {
  const { t, locale } = useI18n();
  const isMqtt5 = protocolVersion === "5.0";
  const retainHandlingOptions = [
    { value: "0", label: t("subDialog.retainHandling0") },
    { value: "1", label: t("subDialog.retainHandling1") },
    { value: "2", label: t("subDialog.retainHandling2") },
  ];
  const [draft, setDraft] = useState(request.node);
  const deleting = request.mode === "delete";
  const title =
    draft.kind === "folder"
      ? deleting
        ? t("subDialog.deleteFolder")
        : draft.item.id
          ? t("subDialog.editFolder")
          : t("subDialog.newFolder")
      : deleting
        ? t("subDialog.deleteSub")
        : draft.item.id
          ? t("subDialog.editSub")
          : t("subDialog.newSub");
  const [error, submit, pending] = useActionState(async () => {
    try {
      await onSubmit({ ...request, node: draft });
      return "";
    } catch (cause) {
      return cause instanceof Error ? cause.message : t("common.operationFailed");
    }
  }, "");

  return (
    <ExplorerDialog
      title={title}
      deleting={deleting}
      pending={pending}
      error={error}
      action={submit}
      onClose={onClose}
    >
      {deleting ? (
        <p className="delete-description">
          {t("subDialog.deleteConfirm", {
            name: draft.kind === "folder" ? draft.item.name : draft.item.topicFilter,
          })}
          {draft.kind === "folder" ? t("subDialog.deleteFolderNote") : null}
        </p>
      ) : draft.kind === "folder" ? (
        <>
          <TextInput
            label={t("subDialog.folderName")}
            size="sm"
            isRequired
            hasAutoFocus
            autoComplete="off"
            value={draft.item.name}
            onChange={(name) => setDraft({ kind: "folder", item: { ...draft.item, name } })}
            isDisabled={pending}
          />
          <Selector
            label={t("subDialog.parentFolder")}
            size="sm"
            options={folderOptions(folders, draft.item.id, t("common.rootFolder"))}
            value={String(draft.item.parentId)}
            onChange={(value) =>
              setDraft({ kind: "folder", item: { ...draft.item, parentId: Number(value) } })
            }
            isDisabled={pending}
          />
        </>
      ) : (
        <>
          <Selector
            label={t("subDialog.folder")}
            size="sm"
            options={folderOptions(folders, 0, t("common.rootFolder"))}
            value={String(draft.item.folderId)}
            onChange={(value) =>
              setDraft({ kind: "entry", item: { ...draft.item, folderId: Number(value) } })
            }
            isDisabled={pending}
          />
          <TextInput
            label={t("subDialog.topic")}
            size="sm"
            isRequired
            hasAutoFocus
            autoComplete="off"
            placeholder={t("subDialog.topicPlaceholder")}
            value={draft.item.topicFilter}
            onChange={(topicFilter) =>
              setDraft({ kind: "entry", item: { ...draft.item, topicFilter } })
            }
            isDisabled={pending}
          />
          <Selector
            label="QoS"
            size="sm"
            options={qosOptions}
            value={String(draft.item.qos)}
            onChange={(value) =>
              setDraft({ kind: "entry", item: { ...draft.item, qos: Number(value) } })
            }
            isDisabled={pending}
          />
          <TextInput
            label={t("subDialog.alias")}
            size="sm"
            autoComplete="off"
            placeholder={t("subDialog.aliasPlaceholder")}
            value={draft.item.alias}
            onChange={(alias) => setDraft({ kind: "entry", item: { ...draft.item, alias } })}
            isDisabled={pending}
          />
          <div className="topic-color-field">
            <span className="topic-color-field-label">{t("subDialog.tagColor")}</span>
            <div className="topic-color-picker" role="radiogroup" aria-label={t("subDialog.tagColorAria")}>
              {TOPIC_COLOR_OPTIONS.map((opt) => {
                const selected = draft.item.color === opt.value;
                const colorLabel = locale === "en-US" ? opt.enLabel : opt.label;
                return (
                  <button
                    key={opt.value || "none"}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={colorLabel}
                    title={colorLabel}
                    disabled={pending}
                    className={`topic-color-option${opt.value ? ` is-${opt.value}` : " is-none"}${
                      selected ? " is-selected" : ""
                    }`}
                    onClick={() =>
                      setDraft({ kind: "entry", item: { ...draft.item, color: opt.value } })
                    }
                  >
                    {opt.value ? (
                      selected ? (
                        <Check size={11} strokeWidth={2.6} aria-hidden="true" />
                      ) : null
                    ) : (
                      <Slash size={11} strokeWidth={1.8} aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="sub-mqtt5-options">
            <div className="sub-mqtt5-options-title">{t("subDialog.mqtt5Options")}</div>
            {!isMqtt5 ? (
              <p className="sub-mqtt5-options-hint">{t("subDialog.mqtt311Hint")}</p>
            ) : null}
            <Switch
              label={t("subDialog.noLocal")}
              size="sm"
              labelSpacing="spread"
              labelPosition="start"
              width="100%"
              value={Boolean(draft.item.noLocal)}
              isDisabled={pending || !isMqtt5}
              onChange={(noLocal) =>
                setDraft({ kind: "entry", item: { ...draft.item, noLocal } })
              }
            />
            <Switch
              label={t("subDialog.retainAsPublished")}
              size="sm"
              labelSpacing="spread"
              labelPosition="start"
              width="100%"
              value={Boolean(draft.item.retainAsPublished)}
              isDisabled={pending || !isMqtt5}
              onChange={(retainAsPublished) =>
                setDraft({ kind: "entry", item: { ...draft.item, retainAsPublished } })
              }
            />
            <Selector
              label={t("subDialog.retainHandling")}
              size="sm"
              options={retainHandlingOptions}
              value={String(draft.item.retainHandling ?? 0)}
              isDisabled={pending || !isMqtt5}
              onChange={(value) => {
                const rh = Number(value);
                if (rh === 0 || rh === 1 || rh === 2) {
                  setDraft({ kind: "entry", item: { ...draft.item, retainHandling: rh } });
                }
              }}
            />
          </div>
        </>
      )}
    </ExplorerDialog>
  );
}
