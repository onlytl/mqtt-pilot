import { Button } from "@astryxdesign/core/Button";
import { Divider } from "@astryxdesign/core/Divider";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import {
  ArrowUpCircle,
  Columns2,
  Copy,
  FolderPlus,
  LocateFixed,
  PanelLeftClose,
  Pencil,
  Plug,
  PlugZap,
  Plus,
  Settings,
  Timer,
  Trash2,
  Unplug,
} from "lucide-react";
import { memo, useMemo, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import type { TreeReorderPlan } from "../lib/treeOrder";
import type { ConnectionStatus } from "../lib/types";
import type { Connection, ConnectionCatalog, ConnectionFolder, UpdateInfo } from "../mygo";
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
  collapsedFolderIds: readonly number[];
  status: "loading" | "ready" | "error";
  connectionStates: Record<number, ConnectionStatus>;
  scheduledConnIds?: ReadonlySet<number>;
  onSelect: (node: CatalogNode) => void;
  onToggleFolderExpanded: (folderId: number, expanded: boolean) => void;
  onExpandFolders: (folderIds: number[]) => void;
  onReorder: (plan: TreeReorderPlan) => void;
  onToggleConnect: (connection: Connection) => void;
  onOpenInSplit?: (connection: Connection) => void;
  onEdit: (node: CatalogNode) => void;
  onDelete: (node: CatalogNode) => void;
  onCreateFolder: (parentId?: number) => void;
  onCreateConnection: (folderId?: number) => void;
  onCopyBrokerUrl: (connection: Connection) => void;
  appVersion: string;
  updateInfo: UpdateInfo | null;
  checkingUpdate: boolean;
  onCheckUpdate: () => void;
  onOpenUpdateDialog: () => void;
  onSettings: () => void;
  onRetry: () => void;
  onCollapse: () => void;
}

export const ConnectionSidebar = memo(function ConnectionSidebar({
  catalog,
  selection,
  collapsedFolderIds,
  status,
  connectionStates,
  scheduledConnIds,
  onSelect,
  onToggleFolderExpanded,
  onExpandFolders,
  onReorder,
  onToggleConnect,
  onOpenInSplit,
  onEdit,
  onDelete,
  onCreateFolder,
  onCreateConnection,
  onCopyBrokerUrl,
  appVersion,
  updateInfo,
  checkingUpdate,
  onCheckUpdate,
  onOpenUpdateDialog,
  onSettings,
  onRetry,
  onCollapse,
}: ConnectionSidebarProps) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [treeResetNonce, setTreeResetNonce] = useState(0);
  const [revealTarget, setRevealTarget] = useState<{ treeId: string; nonce: number } | null>(null);
  const revealSeqRef = useRef(0);
  const ready = status === "ready";
  const hasActiveConnection =
    ready &&
    selection?.kind === "entry" &&
    catalog.connections.some((conn) => conn.id === selection.id);

  function handleLocateActive() {
    if (!ready || selection?.kind !== "entry") return;
    const activeConn = catalog.connections.find((conn) => conn.id === selection.id);
    if (!activeConn) return;

    const folderMap = new Map(catalog.folders.map((folder) => [folder.id, folder]));
    const ancestors: number[] = [];
    const visited = new Set<number>();
    let cursor = activeConn.folderId;
    while (cursor > 0 && !visited.has(cursor)) {
      visited.add(cursor);
      ancestors.push(cursor);
      cursor = folderMap.get(cursor)?.parentId ?? 0;
    }

    if (search !== "") {
      setSearch("");
    }
    const collapsedSet = new Set(collapsedFolderIds);
    const toExpand = ancestors.filter((id) => collapsedSet.has(id));
    if (toExpand.length > 0) {
      onExpandFolders(toExpand);
      setTreeResetNonce((v) => v + 1);
    }

    revealSeqRef.current += 1;
    setRevealTarget({ treeId: `entry-${activeConn.id}`, nonce: revealSeqRef.current });
  }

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
          <h2 id="connections-heading">{t("connections.title")}</h2>
          {ready && catalog.connections.length > 0 ? (
            <span className="sidebar-count">{catalog.connections.length}</span>
          ) : null}
        </div>
        <div className="pane-actions">
          <ExplorerAction label={t("connections.newFolder")} icon={FolderPlus} disabled={!ready} onClick={() => onCreateFolder()} />
          <ExplorerAction label={t("connections.newConnection")} icon={Plus} disabled={!ready} onClick={() => onCreateConnection()} />
          <span className="pane-actions-divider" aria-hidden="true" />
          <ExplorerAction label={t("connections.collapse")} icon={PanelLeftClose} onClick={onCollapse} />
        </div>
      </div>

      <ExplorerSearch
        label={t("connections.search")}
        value={search}
        onChange={setSearch}
        disabled={!ready}
        endAction={
          <ExplorerAction
            label={t("connections.locate")}
            icon={LocateFixed}
            disabled={!hasActiveConnection}
            onClick={handleLocateActive}
          />
        }
      />

      <div className="sidebar-scroll">
        {status === "loading" ? (
          <p className="pane-note" role="status">{t("connections.loading")}</p>
        ) : null}
        {status === "error" ? (
          <div className="sidebar-empty" role="alert">
            <p>{t("connections.error")}</p>
            <Button label={t("connections.retry")} size="sm" onClick={onRetry} />
          </div>
        ) : null}
        {ready ? (
          <ExplorerTree
            label={t("connections.treeLabel")}
            treeKey={`connections-${treeResetNonce}`}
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
                  ? t("connections.connected")
                  : statusValue === "connecting"
                    ? t("connections.connecting")
                    : t("connections.disconnected");
              return (
                <StatusDot
                  variant={variant}
                  label={dotLabel}
                  isPulsing={statusValue !== "disconnected"}
                />
              );
            }}
            entryEndContent={(connection) => (
              <span className="topic-row-badges">
                {scheduledConnIds?.has(connection.id) ? (
                  <span className="tree-meta-tag is-scheduling" title={t("connections.schedulingActive")}>
                    <Timer size={10} strokeWidth={2} aria-hidden="true" />
                  </span>
                ) : null}
                <span className="tree-meta-tag">
                  {connection.protocolVersion === "3.1.1" ? "3.1" : "5.0"}
                </span>
              </span>
            )}
            folderEndContent={(folder) => {
              const count = folderCounts.get(folder.id) ?? 0;
              return count > 0 ? <span className="tree-count-pill">{count}</span> : null;
            }}
            search={search}
            selection={selection}
            revealTarget={revealTarget}
            collapsedFolderIds={collapsedFolderIds}
            folderClickMode="toggle"
            onToggleFolderExpanded={onToggleFolderExpanded}
            onReorder={onReorder}
            emptyLabel={t("connections.empty")}
            onSelect={onSelect}
            emptyActions={() => [
              {
                label: t("connections.newConnection"),
                icon: <Plus size={14} aria-hidden="true" />,
                onClick: () => onCreateConnection(0),
              },
              {
                label: t("connections.newFolder"),
                icon: <FolderPlus size={14} aria-hidden="true" />,
                onClick: () => onCreateFolder(0),
              },
            ]}
            actions={(node) => {
              if (node.kind === "folder") {
                return [
                  {
                    label: t("connections.newConnection"),
                    icon: <Plus size={14} aria-hidden="true" />,
                    onClick: () => onCreateConnection(node.item.id),
                  },
                  {
                    label: t("connections.newSubfolder"),
                    icon: <FolderPlus size={14} aria-hidden="true" />,
                    onClick: () => onCreateFolder(node.item.id),
                  },
                  { type: "divider" as const },
                  {
                    label: t("connections.editFolder"),
                    icon: <Pencil size={14} aria-hidden="true" />,
                    onClick: () => onEdit(node),
                  },
                  {
                    label: t("connections.deleteFolder"),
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
                      ? t("connections.disconnect")
                      : connStatus === "connecting"
                        ? t("connections.cancelConnect")
                        : t("connections.connectBroker"),
                  icon: isActive ? <Unplug size={14} aria-hidden="true" /> : <PlugZap size={14} aria-hidden="true" />,
                  onClick: () => onToggleConnect(node.item),
                },
                {
                  label: t("connections.openInSplit"),
                  icon: <Columns2 size={14} aria-hidden="true" />,
                  onClick: () => onOpenInSplit?.(node.item),
                },
                {
                  label: t("connections.editConnection"),
                  icon: <Pencil size={14} aria-hidden="true" />,
                  onClick: () => onEdit(node),
                },
                {
                  label: t("connections.copyBrokerUrl"),
                  icon: <Copy size={14} aria-hidden="true" />,
                  onClick: () => onCopyBrokerUrl(node.item),
                },
                { type: "divider" as const },
                {
                  label: t("connections.deleteConnection"),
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
          <button type="button" className="sidebar-settings-item" onClick={onSettings}>
            <Settings size={14} strokeWidth={1.7} className="sidebar-settings-icon" aria-hidden="true" />
            <span>{t("settings.open")}</span>
          </button>

          {updateInfo?.available ? (
            <button
              type="button"
              className="sidebar-update-pill"
              title={t("update.availableTooltip", { version: updateInfo.latestVersion })}
              onClick={onOpenUpdateDialog}
            >
              <ArrowUpCircle size={12} strokeWidth={2} aria-hidden="true" />
              <span>{t("update.newVersionBtn")}</span>
            </button>
          ) : (
            <button
              type="button"
              className="sidebar-version-tag"
              title={t("update.versionTooltip", { version: appVersion })}
              disabled={checkingUpdate}
              onClick={onCheckUpdate}
            >
              <span>v{appVersion}</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
});
