import { ResizeHandle, useResizable } from "@astryxdesign/core/Resizable";
import { MessageSquare, Radio } from "lucide-react";
import { isMyGo, runtime } from "mygo-runtime";
import { type CSSProperties, lazy, Suspense, useEffect, useState } from "react";
import type { ConnectionDialogRequest } from "./components/ConnectionDialog";
import { ConnectionSidebar, type CatalogNode } from "./components/ConnectionSidebar";
import type { ExplorerSelection } from "./components/ExplorerTree";
import type { Appearance } from "./components/SettingsDialog";
import { SubscriptionSidebar } from "./components/SubscriptionSidebar";
import { WindowControls } from "./components/WindowControls";
import { Connections, type ConnectionCatalog } from "./mygo";

const emptyCatalog: ConnectionCatalog = { folders: [], connections: [] };
const ConnectionDialog = lazy(() => import("./components/ConnectionDialog"));
const SettingsDialog = lazy(() => import("./components/SettingsDialog"));
type LoadStatus = "loading" | "ready" | "error" | "preview";

export function App({ appearance, onAppearanceChange }: {
  appearance: Appearance;
  onAppearanceChange: (appearance: Appearance) => void;
}) {
  const hasRuntime = isMyGo();
  const hasWindowControls = hasRuntime && ["win32", "darwin", "linux"].includes(runtime().platform);
  const [catalog, setCatalog] = useState(emptyCatalog);
  const [status, setStatus] = useState<LoadStatus>(hasRuntime ? "loading" : "preview");
  const [selection, setSelection] = useState<ExplorerSelection | null>(null);
  const [dialog, setDialog] = useState<ConnectionDialogRequest | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const columns = useResizable({
    autoSaveId: "mqtt-pilot.workspace-widths",
    regions: {
      connections: { defaultSize: 238, minSize: 195, maxSize: 380 },
      topics: { defaultSize: 224, minSize: 170, maxSize: 350 },
    },
  });

  useEffect(() => {
    if (!hasRuntime) return;

    const request = new AbortController();
    void Connections.list.with({ signal: request.signal })().then(
      (value) => {
        if (request.signal.aborted) return;
        setCatalog(value);
        setStatus("ready");
      },
      () => {
        if (!request.signal.aborted) setStatus("error");
      },
    );
    return () => request.abort();
  }, [hasRuntime, revision]);

  const selectedConnection = selection?.kind === "entry"
    ? catalog.connections.find((connection) => connection.id === selection.id)
    : undefined;
  const currentFolder = selection?.kind === "folder" ? selection.id : selectedConnection?.folderId ?? 0;
  const canEdit = status === "ready";

  function edit(node: CatalogNode) {
    if (canEdit) setDialog({ mode: "edit", node });
  }

  function createFolder(parentId = currentFolder) {
    edit({ kind: "folder", item: { id: 0, parentId, name: "" } });
  }

  function createConnection(folderId = currentFolder) {
    edit({
      kind: "entry",
      item: { id: 0, folderId, name: "", brokerUrl: "", clientId: "", protocolVersion: "5.0", username: "" },
    });
  }

  function refreshCatalog() {
    setStatus("loading");
    setRevision((value) => value + 1);
  }

  async function commit({ mode, node }: ConnectionDialogRequest) {
    if (mode === "edit") {
      const saved = node.kind === "folder"
        ? await Connections.saveFolder(node.item)
        : await Connections.saveConnection(node.item);
      setSelection({ kind: node.kind, id: saved.id });
    } else {
      if (node.kind === "folder") await Connections.deleteFolder(node.item.id);
      else await Connections.deleteConnection(node.item.id);

      setSelection((current) => {
        if (current?.kind !== node.kind || current.id !== node.item.id) return current;
        return node.kind === "folder" && node.item.parentId !== 0
          ? { kind: "folder", id: node.item.parentId }
          : null;
      });
    }

    // Refresh separately from the write so a failed read never prompts a duplicate save.
    setDialog(null);
    refreshCatalog();
  }

  return (
    <div className="workbench">
      <header className="workbench-header">
        <div className="workbench-brand">
          <span className="brand-mark"><Radio size={16} aria-hidden="true" /></span>
          <h1>MQTT Pilot</h1>
        </div>
        {hasWindowControls ? <div className="titlebar-actions"><WindowControls /></div> : null}
      </header>

      <div className="workspace-panels" style={{
        "--connections-width": `${columns.connections?.size ?? 238}px`,
        "--topics-width": `${columns.topics?.size ?? 224}px`,
      } as CSSProperties}>
        <ConnectionSidebar
          catalog={catalog}
          selection={selection}
          status={status}
          onSelect={(node) => setSelection({ kind: node.kind, id: node.item.id })}
          onEdit={edit}
          onDelete={(node) => { if (canEdit) setDialog({ mode: "delete", node }); }}
          onCreateFolder={createFolder}
          onCreateConnection={createConnection}
          onSettings={() => setSettingsOpen(true)}
          onRetry={refreshCatalog}
        />
        <ResizeHandle className="workspace-splitter" label="调整连接栏宽度" resizable={columns.connections} hasDivider isAlwaysVisible={false} />

        <SubscriptionSidebar key={selectedConnection?.id ?? 0} connectionId={selectedConnection?.id} />
        <ResizeHandle className="workspace-splitter" label="调整主题栏宽度" resizable={columns.topics} hasDivider isAlwaysVisible={false} />

        <main className="workspace-pane message-pane" aria-labelledby="messages-heading">
          <div className="pane-heading message-heading">
            <h2 id="messages-heading">消息</h2>
          </div>
          {selectedConnection ? (
            <div className="broker-overview">
              <div className="broker-identity">
                <span className="broker-name" title={selectedConnection.name}>{selectedConnection.name}</span>
                <span className="broker-protocol">MQTT {selectedConnection.protocolVersion}</span>
                <span className="broker-address" title={selectedConnection.brokerUrl}>{selectedConnection.brokerUrl}</span>
              </div>
            </div>
          ) : null}
          <div className="messages-empty">
            <span className="empty-message-icon"><MessageSquare size={20} strokeWidth={1.6} aria-hidden="true" /></span>
            <h3>{selectedConnection ? "暂无消息" : "尚未选择连接"}</h3>
            {selectedConnection ? null : <p>从左侧选择一个连接，查看对应的主题和消息。</p>}
          </div>
        </main>
      </div>

      {dialog ? (
        <Suspense fallback={null}>
          <ConnectionDialog request={dialog} folders={catalog.folders} onSubmit={commit} onClose={() => setDialog(null)} />
        </Suspense>
      ) : null}
      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsDialog appearance={appearance} onAppearanceChange={onAppearanceChange} onClose={() => setSettingsOpen(false)} />
        </Suspense>
      ) : null}
    </div>
  );
}
