import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import {
  Copy,
  FolderPlus,
  PanelLeftClose,
  Pencil,
  Plug,
  PlugZap,
  Plus,
  Settings,
  Trash2,
  Unplug,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { ConnectionStatus } from "../lib/types";
import type { Connection, ConnectionCatalog, ConnectionFolder } from "../mygo";
import {
  ExplorerAction,
  ExplorerSearch,
  ExplorerTree,
  type ExplorerNode,
  type ExplorerSelection,
} from "./ExplorerTree";

export type CatalogNode = ExplorerNode<ConnectionFolder, Connection>;

interface ConnectionSidebarProps {
  catalog: ConnectionCatalog;
  selection: ExplorerSelection | null;
  status: "loading" | "ready" | "error";
  connectionStates: Record<number, ConnectionStatus>;
  appearanceLabel: string;
  onSelect: (node: CatalogNode) => void;
  onToggleConnect: (connection: Connection) => void;
  onEdit: (node: CatalogNode) => void;
  onDelete: (node: CatalogNode) => void;
  onCreateFolder: (parentId?: number) => void;
  onCreateConnection: (folderId?: number) => void;
  onCopyBrokerUrl: (connection: Connection) => void;
  onSettings: () => void;
  onRetry: () => void;
  onCollapse: () => void;
}

export function ConnectionSidebar({
  catalog,
  selection,
  status,
  connectionStates,
  appearanceLabel,
  onSelect,
  onToggleConnect,
  onEdit,
  onDelete,
  onCreateFolder,
  onCreateConnection,
  onCopyBrokerUrl,
  onSettings,
  onRetry,
  onCollapse,
}: ConnectionSidebarProps) {
  const [search, setSearch] = useState("");
  const ready = status === "ready";

  const folderCounts = useMemo(() => {
    const childrenByParent = new Map<number, number[]>();
    for (const folder of catalog.folders) {
      const list = childrenByParent.get(folder.parentId);
      if (list) list.push(folder.id);
      else childrenByParent.set(folder.parentId, [folder.id]);
    }
    const directCount = new Map<number, number>();
    for (const conn of catalog.connections) {
      directCount.set(conn.folderId, (directCount.get(conn.folderId) ?? 0) + 1);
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

    for (const folder of catalog.folders) {
      countFolder(folder.id, new Set());
    }
    return totals;
  }, [catalog]);

  return (
    <aside className="sidebar-pane sidebar-connections" aria-labelledby="connections-heading">
      <div className="sidebar-header">
        <div className="sidebar-title-group">
          <h2 id="connections-heading">连接</h2>
          {ready && catalog.connections.length > 0 ? (
            <span className="sidebar-count">{catalog.connections.length}</span>
          ) : null}
        </div>
        <div className="pane-actions">
          <ExplorerAction label="新建目录" icon={FolderPlus} disabled={!ready} onClick={() => onCreateFolder()} />
          <ExplorerAction label="新建连接" icon={Plus} disabled={!ready} onClick={() => onCreateConnection()} />
          <ExplorerAction label="折叠连接栏" icon={PanelLeftClose} onClick={onCollapse} />
        </div>
      </div>

      <ExplorerSearch label="搜索连接或目录" value={search} onChange={setSearch} disabled={!ready} />

      <div className="sidebar-scroll">
        {status === "loading" ? <p className="pane-note" role="status">正在读取连接…</p> : null}
        {status === "error" ? (
          <div className="sidebar-empty" role="alert">
            <p>无法读取本地连接</p>
            <Button label="重试" size="sm" onClick={onRetry} />
          </div>
        ) : null}
        {ready ? (
          <ExplorerTree
            label="连接目录"
            folders={catalog.folders}
            entries={catalog.connections}
            entryLabel={(connection) => connection.name}
            entrySearch={(connection) => `${connection.name} ${connection.brokerUrl} ${connection.clientId}`}
            entryIcon={Plug}
            entryStartContent={(connection) => {
              const statusValue = connectionStates[connection.id] ?? "disconnected";
              const variant =
                statusValue === "connected"
                  ? "success"
                  : statusValue === "connecting"
                    ? "warning"
                    : "neutral";
              const dotLabel =
                statusValue === "connected"
                  ? "已连接"
                  : statusValue === "connecting"
                    ? "连接中"
                    : "未连接";
              return (
                <StatusDot
                  variant={variant}
                  label={dotLabel}
                  isPulsing={statusValue !== "disconnected"}
                />
              );
            }}
            entryEndContent={(connection) => (
              <span className="tree-meta-tag">{connection.protocolVersion === "3.1.1" ? "3.1" : "5.0"}</span>
            )}
            folderEndContent={(folder) => {
              const count = folderCounts.get(folder.id) ?? 0;
              return count > 0 ? <span className="tree-count-pill">{count}</span> : null;
            }}
            search={search}
            selection={selection}
            emptyLabel="右键或点击 + 新建连接"
            onSelect={onSelect}
            emptyActions={() => [
              {
                label: "新建连接",
                icon: <Plus size={14} aria-hidden="true" />,
                onClick: () => onCreateConnection(0),
              },
              {
                label: "新建目录",
                icon: <FolderPlus size={14} aria-hidden="true" />,
                onClick: () => onCreateFolder(0),
              },
            ]}
            actions={(node) => {
              if (node.kind === "folder") {
                return [
                  {
                    label: "新建连接",
                    icon: <Plus size={14} aria-hidden="true" />,
                    onClick: () => onCreateConnection(node.item.id),
                  },
                  {
                    label: "新建子目录",
                    icon: <FolderPlus size={14} aria-hidden="true" />,
                    onClick: () => onCreateFolder(node.item.id),
                  },
                  { type: "divider" as const },
                  {
                    label: "编辑目录",
                    icon: <Pencil size={14} aria-hidden="true" />,
                    onClick: () => onEdit(node),
                  },
                  {
                    label: "删除目录",
                    icon: <Trash2 size={14} aria-hidden="true" />,
                    variant: "destructive",
                    onClick: () => onDelete(node),
                  },
                ];
              }
              const connStatus = connectionStates[node.item.id] ?? "disconnected";
              const isActive = connStatus === "connected" || connStatus === "connecting";
              return [
                {
                  label:
                    connStatus === "connected"
                      ? "断开连接"
                      : connStatus === "connecting"
                        ? "取消连接"
                        : "连接 Broker",
                  icon: isActive ? <Unplug size={14} aria-hidden="true" /> : <PlugZap size={14} aria-hidden="true" />,
                  onClick: () => onToggleConnect(node.item),
                },
                {
                  label: "编辑连接",
                  icon: <Pencil size={14} aria-hidden="true" />,
                  onClick: () => onEdit(node),
                },
                {
                  label: "复制 Broker 地址",
                  icon: <Copy size={14} aria-hidden="true" />,
                  onClick: () => onCopyBrokerUrl(node.item),
                },
                { type: "divider" as const },
                {
                  label: "删除连接",
                  icon: <Trash2 size={14} aria-hidden="true" />,
                  variant: "destructive",
                  onClick: () => onDelete(node),
                },
              ];
            }}
          />
        ) : null}
      </div>

      <div className="sidebar-footer">
        <Divider />
        <div className="sidebar-footer-inner">
          <Button
            className="sidebar-settings-btn"
            label="设置"
            icon={<Settings size={14} strokeWidth={1.6} aria-hidden="true" />}
            endContent={<span className="settings-mode-hint">{appearanceLabel}</span>}
            variant="ghost"
            size="sm"
            width="100%"
            onClick={onSettings}
          />
        </div>
      </div>
    </aside>
  );
}
