import { Button } from "@astryxdesign/core/Button";
import { FolderPlus, Hash, Pencil, Plus, Trash2 } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Subscriptions, type SubscriptionCatalog } from "../mygo";
import { ExplorerAction, ExplorerSearch, ExplorerTree, type ExplorerSelection } from "./ExplorerTree";
import type { SubscriptionDialogRequest, TopicNode } from "./SubscriptionDialog";

const SubscriptionDialog = lazy(() => import("./SubscriptionDialog"));
const emptyCatalog: SubscriptionCatalog = { folders: [], subscriptions: [] };

export function SubscriptionSidebar({ connectionId }: { connectionId?: number }) {
  const [catalog, setCatalog] = useState(emptyCatalog);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [search, setSearch] = useState("");
  const [selection, setSelection] = useState<ExplorerSelection | null>(null);
  const [dialog, setDialog] = useState<SubscriptionDialogRequest | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (connectionId === undefined) return;

    const request = new AbortController();
    void Subscriptions.list.with({ signal: request.signal })(connectionId).then(
      (value) => {
        if (request.signal.aborted) return;
        setCatalog(value);
        setStatus("ready");
      },
      () => { if (!request.signal.aborted) setStatus("error"); },
    );
    return () => request.abort();
  }, [connectionId, revision]);

  const selectedSubscription = selection?.kind === "entry"
    ? catalog.subscriptions.find((item) => item.id === selection.id)
    : undefined;
  const currentFolder = selection?.kind === "folder" ? selection.id : selectedSubscription?.folderId ?? 0;
  const ready = connectionId !== undefined && status === "ready";

  function createFolder(parentId = currentFolder) {
    if (!ready) return;
    setDialog({ mode: "edit", node: { kind: "folder", item: { id: 0, connectionId, parentId, name: "" } } });
  }

  function createSubscription(folderId = currentFolder) {
    if (!ready) return;
    setDialog({ mode: "edit", node: { kind: "entry", item: { id: 0, connectionId, folderId, topicFilter: "", qos: 0 } } });
  }

  function refresh() {
    setStatus("loading");
    setRevision((value) => value + 1);
  }

  function select(node: TopicNode) {
    setSelection({ kind: node.kind, id: node.item.id });
  }

  async function commit({ mode, node }: SubscriptionDialogRequest) {
    if (mode === "edit") {
      const saved = node.kind === "folder" ? await Subscriptions.saveFolder(node.item) : await Subscriptions.saveSubscription(node.item);
      setSelection({ kind: node.kind, id: saved.id });
    } else {
      if (node.kind === "folder") await Subscriptions.deleteFolder(node.item.connectionId, node.item.id);
      else await Subscriptions.deleteSubscription(node.item.connectionId, node.item.id);

      setSelection((current) => {
        if (current?.kind !== node.kind || current.id !== node.item.id) return current;
        return node.kind === "folder" && node.item.parentId !== 0
          ? { kind: "folder", id: node.item.parentId }
          : null;
      });
    }
    setDialog(null);
    refresh();
  }

  return (
    <aside className="workspace-pane topic-pane explorer-pane" aria-labelledby="topics-heading">
      <div className="pane-heading">
        <h2 id="topics-heading">订阅主题</h2>
        <div className="pane-actions">
          <ExplorerAction label="新建主题目录" icon={FolderPlus} disabled={!ready} onClick={() => createFolder()} />
          <ExplorerAction label="新建订阅" icon={Plus} disabled={!ready} onClick={() => createSubscription()} />
        </div>
      </div>
      <ExplorerSearch label="搜索主题或目录" value={search} onChange={setSearch} disabled={!ready} />
      <div className="explorer-scroll">
        {connectionId === undefined ? <p className="pane-note">请先选择连接。</p> : null}
        {connectionId !== undefined && status === "loading" ? <p className="pane-note" role="status">正在读取订阅…</p> : null}
        {status === "error" ? (
          <div className="sidebar-empty" role="alert">
            <p>无法读取订阅</p>
            <Button label="重试" size="sm" onClick={refresh} />
          </div>
        ) : null}
        {ready ? (
          <ExplorerTree label="订阅主题目录" folders={catalog.folders} entries={catalog.subscriptions}
            entryLabel={(subscription) => subscription.topicFilter} entryIcon={Hash} search={search}
            selection={selection} emptyLabel="暂无订阅" onSelect={select}
            actions={(node) => [
              ...(node.kind === "folder" ? [
                { label: "新建子目录", icon: <FolderPlus size={14} aria-hidden="true" />, onClick: () => createFolder(node.item.id) },
                { label: "新建订阅", icon: <Plus size={14} aria-hidden="true" />, onClick: () => createSubscription(node.item.id) },
                { type: "divider" as const },
              ] : []),
              { label: "编辑", icon: <Pencil size={14} aria-hidden="true" />, onClick: () => setDialog({ mode: "edit", node }) },
              { label: "删除", icon: <Trash2 size={14} aria-hidden="true" />, variant: "destructive", onClick: () => setDialog({ mode: "delete", node }) },
            ]}
          />
        ) : null}
      </div>
      {dialog ? (
        <Suspense fallback={null}>
          <SubscriptionDialog request={dialog} folders={catalog.folders} onSubmit={commit} onClose={() => setDialog(null)} />
        </Suspense>
      ) : null}
    </aside>
  );
}
