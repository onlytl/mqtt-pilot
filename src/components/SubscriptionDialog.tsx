import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Check, Slash } from "lucide-react";
import { useActionState, useState } from "react";
import { TOPIC_COLOR_OPTIONS } from "../lib/topicColors";
import type { Subscription, TopicFolder } from "../mygo";
import { ExplorerDialog } from "./ExplorerDialog";
import { folderOptions, type ExplorerNode } from "./ExplorerTree";

export type TopicNode = ExplorerNode<TopicFolder, Subscription>;
export type SubscriptionDialogRequest = { mode: "edit" | "delete"; node: TopicNode };

interface SubscriptionDialogProps {
  request: SubscriptionDialogRequest;
  folders: TopicFolder[];
  onSubmit: (request: SubscriptionDialogRequest) => Promise<void>;
  onClose: () => void;
}

const qosOptions = ["0", "1", "2"].map((value) => ({ value, label: `QoS ${value}` }));

export default function SubscriptionDialog({
  request,
  folders,
  onSubmit,
  onClose,
}: SubscriptionDialogProps) {
  const [draft, setDraft] = useState(request.node);
  const deleting = request.mode === "delete";
  const objectLabel = draft.kind === "folder" ? "目录" : "订阅";
  const title = `${deleting ? "删除" : draft.item.id ? "编辑" : "新建"}${objectLabel}`;
  const [error, submit, pending] = useActionState(async () => {
    try {
      await onSubmit({ ...request, node: draft });
      return "";
    } catch (cause) {
      return cause instanceof Error ? cause.message : "操作失败，请重试。";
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
          确定删除「{draft.kind === "folder" ? draft.item.name : draft.item.topicFilter}」？
          {draft.kind === "folder" ? "其子目录和订阅将移到上一级。" : null}
        </p>
      ) : draft.kind === "folder" ? (
        <>
          <TextInput
            label="目录名称"
            size="sm"
            isRequired
            hasAutoFocus
            autoComplete="off"
            value={draft.item.name}
            onChange={(name) => setDraft({ kind: "folder", item: { ...draft.item, name } })}
            isDisabled={pending}
          />
          <Selector
            label="上级目录"
            size="sm"
            options={folderOptions(folders, draft.item.id)}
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
            label="所属目录"
            size="sm"
            options={folderOptions(folders)}
            value={String(draft.item.folderId)}
            onChange={(value) =>
              setDraft({ kind: "entry", item: { ...draft.item, folderId: Number(value) } })
            }
            isDisabled={pending}
          />
          <TextInput
            label="主题"
            size="sm"
            isRequired
            hasAutoFocus
            autoComplete="off"
            placeholder="例如：devices/+/status"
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
            label="别名"
            size="sm"
            autoComplete="off"
            placeholder="选填：悬浮主题时展示的备注名称"
            value={draft.item.alias}
            onChange={(alias) => setDraft({ kind: "entry", item: { ...draft.item, alias } })}
            isDisabled={pending}
          />
          <div className="topic-color-field">
            <span className="topic-color-field-label">标签颜色</span>
            <div className="topic-color-picker" role="radiogroup" aria-label="订阅标签颜色">
              {TOPIC_COLOR_OPTIONS.map((opt) => {
                const selected = draft.item.color === opt.value;
                return (
                  <button
                    key={opt.value || "none"}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={opt.label}
                    title={opt.label}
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
        </>
      )}
    </ExplorerDialog>
  );
}
