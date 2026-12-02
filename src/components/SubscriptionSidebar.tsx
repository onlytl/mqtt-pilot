import { Button } from "@astryxdesign/core/Button";
import { Copy, FolderPlus, Hash, Layers, PanelLeftClose, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { collectFolderSubscriptions, isConcretePublishTopic, matchesTopicFilter } from "../lib/mqttTopic";
import type { MqttMessage } from "../lib/types";
import type { Connection, SubscriptionCatalog } from "../mygo";
import {
  ExplorerAction,
  ExplorerSearch,
  ExplorerTree,
  type ExplorerSelection,
} from "./ExplorerTree";
import type { TopicNode } from "./SubscriptionDialog";

interface SubscriptionSidebarProps {
  connection?: Connection;
  catalog: SubscriptionCatalog;
  status: "idle" | "loading" | "ready" | "error";
  selection: ExplorerSelection | null;
  messages: MqttMessage[];
  onSelectScope: (selection: ExplorerSelection | null) => void;
  onCreateFolder: (parentId?: number) => void;
  onCreateSubscription: (folderId?: number) => void;
  onEdit: (node: TopicNode) => void;
  onDelete: (node: TopicNode) => void;
  onFillPublishTopic: (topic: string) => void;
  onCopyTopic: (topic: string) => void;
  onRetry: () => void;
  onCollapse: () => void;
}

export function SubscriptionSidebar({
  connection,
  catalog,
  status,
  selection,
  messages,
  onSelectScope,
  onCreateFolder,
  onCreateSubscription,
  onEdit,
  onDelete,
  onFillPublishTopic,
  onCopyTopic,
  onRetry,
  onCollapse,
}: SubscriptionSidebarProps) {
  const [search, setSearch] = useState("");
  const ready = connection !== undefined && status === "ready";

  const { subMatchCounts, folderMatchCounts } = useMemo(() => {
    const subCounts = new Map<number, number>();
    for (const sub of catalog.subscriptions) {
      let count = 0;
      for (const msg of messages) {
        if (matchesTopicFilter(msg.topic, sub.topicFilter)) {
          count += 1;
        }
      }
      subCounts.set(sub.id, count);
    }

    const folderCounts = new Map<number, number>();
    for (const folder of catalog.folders) {
      const subs = collectFolderSubscriptions(folder.id, catalog.folders, catalog.subscriptions);
      if (subs.length === 0) {
        folderCounts.set(folder.id, 0);
        continue;
      }
      let count = 0;
      for (const msg of messages) {
        if (subs.some((sub) => matchesTopicFilter(msg.topic, sub.topicFilter))) {
          count += 1;
        }
      }
      folderCounts.set(folder.id, count);
    }

    return { subMatchCounts: subCounts, folderMatchCounts: folderCounts };
  }, [catalog, messages]);

  return (
    <aside className="sidebar-pane sidebar-topics" aria-labelledby="topics-heading">
      <div className="sidebar-header">
        <div className="sidebar-title-group">
          <h2 id="topics-heading">主题</h2>
          {ready && catalog.subscriptions.length > 0 ? (
            <span className="sidebar-count">{catalog.subscriptions.length}</span>
          ) : null}
        </div>
        <div className="pane-actions">
          <ExplorerAction label="新建主题目录" icon={FolderPlus} disabled={!ready} onClick={() => onCreateFolder()} />
          <ExplorerAction label="新建订阅" icon={Plus} disabled={!ready} onClick={() => onCreateSubscription()} />
          <ExplorerAction label="折叠主题栏" icon={PanelLeftClose} onClick={onCollapse} />
        </div>
      </div>

      <ExplorerSearch label="搜索主题或目录" value={search} onChange={setSearch} disabled={!ready} />

      {ready ? (
        <div className="topic-all-wrapper">
          <button
            type="button"
            className={`topic-all-row${selection === null ? " is-selected" : ""}`}
            onClick={() => onSelectScope(null)}
          >
            <Layers size={14} strokeWidth={1.6} className="explorer-row-icon" aria-hidden="true" />
            <span className="topic-all-label">全部主题</span>
            <span className="tree-count-pill">{messages.length}</span>
          </button>
        </div>
      ) : null}

      <div className="sidebar-scroll">
        {!connection ? <p className="pane-note">请先从左侧选择一个连接。</p> : null}
        {connection && status === "loading" ? <p className="pane-note" role="status">正在读取订阅…</p> : null}
        {connection && status === "error" ? (
          <div className="sidebar-empty" role="alert">
            <p>无法读取订阅</p>
            <Button label="重试" size="sm" onClick={onRetry} />
          </div>
        ) : null}
        {ready ? (
          <ExplorerTree
            label="订阅主题目录"
            folders={catalog.folders}
            entries={catalog.subscriptions}
            entryLabel={(subscription) => subscription.topicFilter}
            entryIcon={Hash}
            entryMonospace
            entryEndContent={(subscription) => {
              const count = subMatchCounts.get(subscription.id) ?? 0;
              return (
                <span className="topic-row-badges">
                  <span className="tree-meta-tag">Q{subscription.qos}</span>
                  {count > 0 ? <span className="tree-count-pill">{count}</span> : null}
                </span>
              );
            }}
            folderEndContent={(folder) => {
              const count = folderMatchCounts.get(folder.id) ?? 0;
              return count > 0 ? <span className="tree-count-pill">{count}</span> : null;
            }}
            search={search}
            selection={selection}
            emptyLabel="右键或点击 + 添加订阅"
            onSelect={(node) => onSelectScope({ kind: node.kind, id: node.item.id })}
            emptyActions={() => [
              {
                label: "新建订阅",
                icon: <Plus size={14} aria-hidden="true" />,
                onClick: () => onCreateSubscription(0),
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
                    label: "新建订阅",
                    icon: <Plus size={14} aria-hidden="true" />,
                    onClick: () => onCreateSubscription(node.item.id),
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
              const filter = node.item.topicFilter;
              const publishTopic = isConcretePublishTopic(filter)
                ? filter
                : filter.replace(/\/#$/, "/test").replace(/\+/g, "item");
              return [
                {
                  label: "填入发布主题",
                  icon: <Send size={14} aria-hidden="true" />,
                  onClick: () => onFillPublishTopic(publishTopic),
                },
                {
                  label: "复制主题过滤器",
                  icon: <Copy size={14} aria-hidden="true" />,
                  onClick: () => onCopyTopic(filter),
                },
                { type: "divider" as const },
                {
                  label: "编辑订阅",
                  icon: <Pencil size={14} aria-hidden="true" />,
                  onClick: () => onEdit(node),
                },
                {
                  label: "删除订阅",
                  icon: <Trash2 size={14} aria-hidden="true" />,
                  variant: "destructive",
                  onClick: () => onDelete(node),
                },
              ];
            }}
          />
        ) : null}
      </div>
    </aside>
  );
}
