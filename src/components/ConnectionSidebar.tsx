import { Button } from "@astryxdesign/core/Button";
import { FolderPlus, Pencil, Plug, Plus, Settings, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Connection, ConnectionCatalog, ConnectionFolder } from "../mygo";
import { ExplorerAction, ExplorerSearch, ExplorerTree, type ExplorerNode, type ExplorerSelection } from "./ExplorerTree";

export type CatalogNode = ExplorerNode<ConnectionFolder, Connection>;

interface ConnectionSidebarProps {
  catalog: ConnectionCatalog;
  selection: ExplorerSelection | null;
  status: "loading" | "ready" | "error" | "preview";
  onSelect: (node: CatalogNode) => void;
  onEdit: (node: CatalogNode) => void;
  onDelete: (node: CatalogNode) => void;
  onCreateFolder: (parentId?: number) => void;
  onCreateConnection: (folderId?: number) => void;
  onSettings: () => void;
  onRetry: () => void;
}

export function ConnectionSidebar({
  catalog, selection, status, onSelect, onEdit, onDelete, onCreateFolder, onCreateConnection, onSettings, onRetry,
}: ConnectionSidebarProps) {
  const [search, setSearch] = useState("");
  const ready = status === "ready";

  return (
    <aside className="workspace-pane connection-pane explorer-pane" aria-labelledby="connections-heading">
      <div className="pane-heading">
        <h2 id="connections-heading">连接</h2>
        <div className="pane-actions">
          <ExplorerAction label="新建目录" icon={FolderPlus} disabled={!ready} onClick={() => onCreateFolder()} />
          <ExplorerAction label="新建连接" icon={Plus} disabled={!ready} onClick={() => onCreateConnection()} />
        </div>
      </div>
      <ExplorerSearch label="搜索连接或目录" value={search} onChange={setSearch} disabled={!ready} />
      <div className="explorer-scroll">
        {status === "loading" ? <p className="pane-note" role="status">正在读取连接…</p> : null}
        {status === "error" ? (
          <div className="sidebar-empty" role="alert">
            <p>无法读取本地连接</p>
            <Button label="重试" size="sm" onClick={onRetry} />
          </div>
        ) : null}
        {status === "preview" ? <p className="pane-note">请在桌面应用中管理本地连接。</p> : null}
        {ready ? (
          <ExplorerTree label="连接目录" folders={catalog.folders} entries={catalog.connections}
            entryLabel={(connection) => connection.name} entrySearch={(connection) => `${connection.name} ${connection.brokerUrl}`}
            entryIcon={Plug} search={search} selection={selection} emptyLabel="暂无连接" onSelect={onSelect}
            actions={(node) => [
              ...(node.kind === "folder" ? [
                { label: "新建子目录", icon: <FolderPlus size={14} aria-hidden="true" />, onClick: () => onCreateFolder(node.item.id) },
                { label: "新建连接", icon: <Plus size={14} aria-hidden="true" />, onClick: () => onCreateConnection(node.item.id) },
                { type: "divider" as const },
              ] : []),
              { label: "编辑", icon: <Pencil size={14} aria-hidden="true" />, onClick: () => onEdit(node) },
              { label: "删除", icon: <Trash2 size={14} aria-hidden="true" />, variant: "destructive", onClick: () => onDelete(node) },
            ]}
          />
        ) : null}
      </div>
      <div className="explorer-footer">
        <Button className="sidebar-settings" label="设置" icon={<Settings size={15} strokeWidth={1.5} aria-hidden="true" />}
          variant="ghost" size="sm" onClick={onSettings} />
      </div>
    </aside>
  );
}
