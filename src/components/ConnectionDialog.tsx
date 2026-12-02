import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useActionState, useState } from "react";
import type { Connection, ConnectionFolder } from "../mygo";
import type { CatalogNode } from "./ConnectionSidebar";
import { ExplorerDialog } from "./ExplorerDialog";
import { folderOptions } from "./ExplorerTree";

export type ConnectionDialogRequest = { mode: "edit" | "delete"; node: CatalogNode };

interface ConnectionDialogProps {
  request: ConnectionDialogRequest;
  folders: ConnectionFolder[];
  onSubmit: (request: ConnectionDialogRequest) => Promise<void>;
  onClose: () => void;
}

const protocols = [
  { value: "5.0", label: "MQTT 5.0" },
  { value: "3.1.1", label: "MQTT 3.1.1" },
];

export default function ConnectionDialog({ request, folders, onSubmit, onClose }: ConnectionDialogProps) {
  const [draft, setDraft] = useState(request.node);
  const deleting = request.mode === "delete";
  const objectLabel = draft.kind === "folder" ? "目录" : "连接";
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
    <ExplorerDialog title={title} deleting={deleting} pending={pending} error={error} action={submit} onClose={onClose}>
      {deleting ? (
        <p className="delete-description">
          确定删除「{draft.item.name}」？
          {draft.kind === "folder" ? "其子目录和连接将移到上一级。" : "此连接的本地订阅和消息记录也将删除。"}
        </p>
      ) : draft.kind === "folder" ? (
        <>
          <TextInput label="目录名称" size="sm" isRequired hasAutoFocus autoComplete="off" value={draft.item.name}
            onChange={(name) => setDraft({ kind: "folder", item: { ...draft.item, name } })} isDisabled={pending} />
          <Selector label="上级目录" size="sm" options={folderOptions(folders, draft.item.id)} value={String(draft.item.parentId)}
            onChange={(value) => setDraft({ kind: "folder", item: { ...draft.item, parentId: Number(value) } })} isDisabled={pending} />
        </>
      ) : (
        <ConnectionFields connection={draft.item} folders={folders} isDisabled={pending}
          onChange={(item) => setDraft({ kind: "entry", item })} />
      )}
    </ExplorerDialog>
  );
}

function ConnectionFields({ connection, folders, isDisabled, onChange }: {
  connection: Connection;
  folders: ConnectionFolder[];
  isDisabled: boolean;
  onChange: (value: Connection) => void;
}) {
  return (
    <>
      <TextInput
        label="连接名称"
        size="sm"
        placeholder="例如，本地开发"
        isRequired
        hasAutoFocus
        autoComplete="off"
        isDisabled={isDisabled}
        value={connection.name}
        onChange={(name) => onChange({ ...connection, name })}
      />
      <TextInput
        label="Broker 地址"
        size="sm"
        placeholder="mqtt://localhost:1883"
        isRequired
        autoComplete="off"
        isDisabled={isDisabled}
        value={connection.brokerUrl}
        onChange={(brokerUrl) => onChange({ ...connection, brokerUrl })}
      />
      <div className="connection-fields-row">
        <Selector
          label="协议版本"
          size="sm"
          options={protocols}
          value={connection.protocolVersion}
          onChange={(protocolVersion) => onChange({ ...connection, protocolVersion })}
          isDisabled={isDisabled}
        />
        <Selector
          label="所属目录"
          size="sm"
          options={folderOptions(folders)}
          value={String(connection.folderId)}
          onChange={(value) => onChange({ ...connection, folderId: Number(value) })}
          isDisabled={isDisabled}
        />
      </div>
      <TextInput
        label="客户端 ID"
        size="sm"
        placeholder="留空时自动生成"
        autoComplete="off"
        isDisabled={isDisabled}
        value={connection.clientId}
        onChange={(clientId) => onChange({ ...connection, clientId })}
      />
      <TextInput
        label="用户名"
        size="sm"
        placeholder="选填"
        autoComplete="off"
        isDisabled={isDisabled}
        value={connection.username}
        onChange={(username) => onChange({ ...connection, username })}
      />
    </>
  );
}
