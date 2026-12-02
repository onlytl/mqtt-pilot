import { Button } from "@astryxdesign/core/Button";
import { Layout, LayoutContent, LayoutPanel } from "@astryxdesign/core/Layout";
import { ResizeHandle, useResizable } from "@astryxdesign/core/Resizable";
import { useToast } from "@astryxdesign/core/Toast";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { PanelLeftOpen, Radio, Settings } from "lucide-react";
import { isMyGo, runtime } from "mygo-runtime";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ConnectionDialogRequest } from "./components/ConnectionDialog";
import { ConnectionSidebar, type CatalogNode } from "./components/ConnectionSidebar";
import type { ExplorerSelection } from "./components/ExplorerTree";
import { MessagePane } from "./components/MessagePane";
import type { Appearance } from "./components/SettingsDialog";
import type { SubscriptionDialogRequest } from "./components/SubscriptionDialog";
import { SubscriptionSidebar } from "./components/SubscriptionSidebar";
import { WindowControls } from "./components/WindowControls";
import { formatJsonPayload, generateDefaultClientId, isConcretePublishTopic } from "./lib/mqttTopic";
import { PREVIEW_CONNECTIONS, PREVIEW_MESSAGES, PREVIEW_SUBSCRIPTIONS } from "./lib/previewData";
import type { ConnectionStatus, MqttMessage, PublishDraft } from "./lib/types";
import {
  Connections,
  events,
  MQTT,
  Subscriptions,
  type Connection,
  type ConnectionCatalog,
  type Message as GoMessage,
  type SubscriptionCatalog,
} from "./mygo";

const emptyCatalog: ConnectionCatalog = { folders: [], connections: [] };
const emptySubscriptionCatalog: SubscriptionCatalog = { folders: [], subscriptions: [] };

const ConnectionDialog = lazy(() => import("./components/ConnectionDialog"));
const SubscriptionDialog = lazy(() => import("./components/SubscriptionDialog"));
const SettingsDialog = lazy(() => import("./components/SettingsDialog"));

const appearanceLabels: Record<Appearance, string> = {
  system: "跟随系统",
  light: "浅色",
  dark: "深色",
};

const defaultPublishDraft: PublishDraft = {
  topic: "factory/line-a/cmd",
  payload: '{\n  "action": "ping",\n  "intervalSec": 10\n}',
  qos: 1,
  retained: false,
  format: "json",
};

function toFrontendMessage(msg: GoMessage): MqttMessage {
  return {
    id: String(msg.id),
    connectionId: msg.connectionId,
    topic: msg.topic,
    payload: msg.payload,
    direction: msg.direction === "published" ? "published" : "received",
    qos: msg.qos === 1 || msg.qos === 2 ? msg.qos : 0,
    retained: msg.retained,
    timestampMs: msg.timestampMs,
  };
}

function normalizeStatus(status: string): ConnectionStatus {
  if (status === "connected") return "connected";
  if (status === "connecting") return "connecting";
  return "disconnected";
}

export function App({
  appearance,
  onAppearanceChange,
}: {
  appearance: Appearance;
  onAppearanceChange: (appearance: Appearance) => void;
}) {
  const hasRuntime = isMyGo();
  const hasWindowControls = hasRuntime && ["win32", "darwin", "linux"].includes(runtime().platform);
  const showToast = useToast();

  // Resizable & collapsible panels for Connections, Topics, and bottom Publish Drawer
  const connectionsPanel = useResizable({
    autoSaveId: "mqtt-pilot.panel.connections",
    defaultSize: 244,
    minSize: 180,
    maxSize: 380,
    collapsible: true,
    collapsedSize: 56,
  });

  const topicsPanel = useResizable({
    autoSaveId: "mqtt-pilot.panel.topics",
    defaultSize: 248,
    minSize: 180,
    maxSize: 380,
    collapsible: true,
    collapsedSize: 56,
  });

  const publishPanel = useResizable({
    autoSaveId: "mqtt-pilot.panel.publish",
    defaultSize: 288,
    minSize: 224,
    maxSize: 520,
    direction: "vertical",
    collapsible: true,
    collapsedSize: 40,
    defaultIsCollapsed: true,
  });

  // Connection catalog state
  const [catalog, setCatalog] = useState<ConnectionCatalog>(() =>
    hasRuntime ? emptyCatalog : PREVIEW_CONNECTIONS,
  );
  const [connStatus, setConnStatus] = useState<"loading" | "ready" | "error">(() =>
    hasRuntime ? "loading" : "ready",
  );
  const [connRevision, setConnRevision] = useState(0);
  const [selection, setSelection] = useState<ExplorerSelection | null>(() =>
    hasRuntime ? null : { kind: "entry", id: 101 },
  );
  const [connDialog, setConnDialog] = useState<ConnectionDialogRequest | null>(null);

  // Per-connection session state, receive pause state & messages
  const [connectionStates, setConnectionStates] = useState<Record<number, ConnectionStatus>>(
    hasRuntime ? {} : { 101: "connected" },
  );
  const [pausedByConn, setPausedByConn] = useState<Record<number, boolean>>({});
  const [messagesByConn, setMessagesByConn] = useState<Record<number, MqttMessage[]>>(() =>
    hasRuntime ? {} : PREVIEW_MESSAGES,
  );

  // Subscription catalog state (owned here so MessagePane can filter by folder or subscription)
  const [previewSubsByConn, setPreviewSubsByConn] = useState<Record<number, SubscriptionCatalog>>(
    () => (hasRuntime ? {} : PREVIEW_SUBSCRIPTIONS),
  );
  const [topicCatalog, setTopicCatalog] = useState<SubscriptionCatalog>(emptySubscriptionCatalog);
  const [topicStatus, setTopicStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [topicRevision, setTopicRevision] = useState(0);
  const [topicSelection, setTopicSelection] = useState<ExplorerSelection | null>(null);
  const [subDialog, setSubDialog] = useState<SubscriptionDialogRequest | null>(null);

  // Publish & Settings state
  const [publishDraft, setPublishDraft] = useState<PublishDraft>(defaultPublishDraft);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const nextPreviewIdRef = useRef(10000);
  const nextId = () => {
    nextPreviewIdRef.current += 1;
    return nextPreviewIdRef.current;
  };

  // Load connection catalog in MyGo desktop runtime
  useEffect(() => {
    if (!hasRuntime) return;
    const request = new AbortController();
    void Connections.list.with({ signal: request.signal })().then(
      (value) => {
        if (request.signal.aborted) return;
        setCatalog(value);
        setConnStatus("ready");
      },
      () => {
        if (!request.signal.aborted) setConnStatus("error");
      },
    );
    return () => request.abort();
  }, [hasRuntime, connRevision]);

  // Subscribe to live Go MQTT state and incoming message events
  useEffect(() => {
    if (!hasRuntime) return;

    void MQTT.connectionStatuses().then(
      (statuses) => {
        setConnectionStates((prev) => {
          const next = { ...prev };
          for (const item of statuses) {
            next[item.connectionId] = normalizeStatus(item.status);
          }
          return next;
        });
      },
      () => {},
    );

    const offState = events.mqttState.on((ev) => {
      const nextStatus = normalizeStatus(ev.status);
      setConnectionStates((prev) => ({ ...prev, [ev.connectionId]: nextStatus }));
      if (ev.status === "disconnected" && ev.error) {
        showToast({
          body: `连接断开：${ev.error}`,
          type: "error",
          uniqueID: `conn-err-${ev.connectionId}`,
        });
      }
    });

    const offMessage = events.mqttMessage.on((msg) => {
      const converted = toFrontendMessage(msg);
      setMessagesByConn((prev) => {
        const current = prev[converted.connectionId] ?? [];
        if (current.some((item) => item.id === converted.id)) {
          return prev;
        }
        return {
          ...prev,
          [converted.connectionId]: [converted, ...current].slice(0, 1000),
        };
      });
    });

    return () => {
      offState();
      offMessage();
    };
  }, [hasRuntime, showToast]);

  const selectedConnection = useMemo(() => {
    if (selection?.kind !== "entry") return undefined;
    return catalog.connections.find((c) => c.id === selection.id);
  }, [catalog.connections, selection]);

  const selectedConnectionId = selectedConnection?.id;

  // Reset topic selection when switching connections
  useEffect(() => {
    setTopicSelection(null);
  }, [selectedConnectionId]);

  // Load persisted messages when switching connections in desktop runtime
  useEffect(() => {
    if (!hasRuntime || selectedConnectionId === undefined) return;
    const request = new AbortController();
    void MQTT.listMessages.with({ signal: request.signal })(selectedConnectionId, 500).then(
      (items) => {
        if (request.signal.aborted) return;
        const converted = items.map(toFrontendMessage);
        setMessagesByConn((prev) => {
          const existing = prev[selectedConnectionId] ?? [];
          if (existing.length === 0) {
            return { ...prev, [selectedConnectionId]: converted };
          }
          const seen = new Set(converted.map((item) => item.id));
          const merged = [...converted];
          for (const item of existing) {
            if (!seen.has(item.id)) {
              merged.push(item);
            }
          }
          merged.sort((a, b) => b.timestampMs - a.timestampMs);
          return { ...prev, [selectedConnectionId]: merged.slice(0, 1000) };
        });
      },
      () => {},
    );
    return () => request.abort();
  }, [hasRuntime, selectedConnectionId]);

  // Load subscription catalog for the active connection
  useEffect(() => {
    if (selectedConnectionId === undefined) {
      setTopicCatalog(emptySubscriptionCatalog);
      setTopicStatus("idle");
      return;
    }

    if (!hasRuntime) {
      setTopicCatalog(previewSubsByConn[selectedConnectionId] ?? emptySubscriptionCatalog);
      setTopicStatus("ready");
      return;
    }

    setTopicStatus("loading");
    const request = new AbortController();
    void Subscriptions.list.with({ signal: request.signal })(selectedConnectionId).then(
      (value) => {
        if (request.signal.aborted) return;
        setTopicCatalog(value);
        setTopicStatus("ready");
      },
      () => {
        if (!request.signal.aborted) setTopicStatus("error");
      },
    );
    return () => request.abort();
  }, [hasRuntime, selectedConnectionId, topicRevision, previewSubsByConn]);

  const currentConnFolder =
    selection?.kind === "folder" ? selection.id : selectedConnection?.folderId ?? 0;

  const selectedSubscription =
    topicSelection?.kind === "entry"
      ? topicCatalog.subscriptions.find((item) => item.id === topicSelection.id)
      : undefined;

  const currentTopicFolder =
    topicSelection?.kind === "folder" ? topicSelection.id : selectedSubscription?.folderId ?? 0;

  const activeMessages = useMemo(() => {
    if (selectedConnectionId === undefined) return [];
    return messagesByConn[selectedConnectionId] ?? [];
  }, [messagesByConn, selectedConnectionId]);

  const isReceivePaused = selectedConnectionId !== undefined && Boolean(pausedByConn[selectedConnectionId]);

  const refreshConnections = useCallback(() => {
    if (!hasRuntime) return;
    setConnStatus("loading");
    setConnRevision((v) => v + 1);
  }, [hasRuntime]);

  const refreshSubscriptions = useCallback(() => {
    if (!hasRuntime) return;
    setTopicStatus("loading");
    setTopicRevision((v) => v + 1);
  }, [hasRuntime]);

  function openConnEdit(node: CatalogNode) {
    if (connStatus === "ready") setConnDialog({ mode: "edit", node });
  }

  function createConnFolder(parentId = currentConnFolder) {
    openConnEdit({ kind: "folder", item: { id: 0, parentId, name: "" } });
  }

  function createConnection(folderId = currentConnFolder) {
    openConnEdit({
      kind: "entry",
      item: {
        id: 0,
        folderId,
        name: "",
        brokerUrl: "",
        port: 1883,
        clientId: generateDefaultClientId(),
        protocolVersion: "5.0",
        authType: "none",
        username: "",
        password: "",
        caCertPath: "",
        clientCertPath: "",
        clientKeyPath: "",
        tlsEnabled: false,
        keepAlive: 60,
        connectTimeout: 10,
        autoReconnect: true,
        reconnectPeriod: 4,
        notes: "",
      },
    });
  }

  function createTopicFolder(parentId = currentTopicFolder) {
    if (selectedConnectionId === undefined || topicStatus !== "ready") return;
    setSubDialog({
      mode: "edit",
      node: {
        kind: "folder",
        item: { id: 0, connectionId: selectedConnectionId, parentId, name: "" },
      },
    });
  }

  function createSubscription(folderId = currentTopicFolder) {
    if (selectedConnectionId === undefined || topicStatus !== "ready") return;
    setSubDialog({
      mode: "edit",
      node: {
        kind: "entry",
        item: { id: 0, connectionId: selectedConnectionId, folderId, topicFilter: "", qos: 0 },
      },
    });
  }

  async function commitConnection({ mode, node }: ConnectionDialogRequest) {
    if (!hasRuntime) {
      if (mode === "edit") {
        if (node.kind === "folder") {
          const name = node.item.name.trim();
          if (!name) throw new Error("请输入目录名称");
          const saved = { ...node.item, name, id: node.item.id || nextId() };
          setCatalog((prev) => ({
            ...prev,
            folders:
              node.item.id === 0
                ? [...prev.folders, saved]
                : prev.folders.map((f) => (f.id === saved.id ? saved : f)),
          }));
          setSelection({ kind: "folder", id: saved.id });
        } else {
          const name = node.item.name.trim();
          const brokerUrl = node.item.brokerUrl.trim();
          if (!name) throw new Error("请输入连接名称");
          if (!brokerUrl) throw new Error("请输入 Broker 地址");
          const port = node.item.port || (node.item.tlsEnabled ? 8883 : 1883);
          if (port < 1 || port > 65535) throw new Error("请输入有效的端口号（1-65535）");
          const saved: Connection = {
            ...node.item,
            name,
            brokerUrl,
            port,
            clientId: node.item.clientId.trim() || generateDefaultClientId(),
            keepAlive: Math.max(0, node.item.keepAlive ?? 60),
            connectTimeout: Math.max(1, node.item.connectTimeout || 10),
            autoReconnect: node.item.autoReconnect ?? true,
            reconnectPeriod: Math.max(1, node.item.reconnectPeriod || 4),
            id: node.item.id || nextId(),
          };
          setCatalog((prev) => ({
            ...prev,
            connections:
              node.item.id === 0
                ? [...prev.connections, saved]
                : prev.connections.map((c) => (c.id === saved.id ? saved : c)),
          }));
          setSelection({ kind: "entry", id: saved.id });
        }
      } else {
        if (node.kind === "folder") {
          const folder = node.item;
          setCatalog((prev) => ({
            folders: prev.folders
              .filter((f) => f.id !== folder.id)
              .map((f) => (f.parentId === folder.id ? { ...f, parentId: folder.parentId } : f)),
            connections: prev.connections.map((c) =>
              c.folderId === folder.id ? { ...c, folderId: folder.parentId } : c,
            ),
          }));
        } else {
          setCatalog((prev) => ({
            ...prev,
            connections: prev.connections.filter((c) => c.id !== node.item.id),
          }));
        }
        setSelection((current) => {
          if (current?.kind !== node.kind || current.id !== node.item.id) return current;
          return node.kind === "folder" && node.item.parentId !== 0
            ? { kind: "folder", id: node.item.parentId }
            : null;
        });
      }
      setConnDialog(null);
      return;
    }

    if (mode === "edit") {
      const saved =
        node.kind === "folder"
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

    setConnDialog(null);
    refreshConnections();
  }

  async function commitSubscription({ mode, node }: SubscriptionDialogRequest) {
    if (!hasRuntime) {
      const connId = node.item.connectionId;
      if (mode === "edit") {
        if (node.kind === "folder") {
          const name = node.item.name.trim();
          if (!name) throw new Error("请输入目录名称");
          const saved = { ...node.item, name, id: node.item.id || nextId() };
          setPreviewSubsByConn((prev) => {
            const current = prev[connId] ?? emptySubscriptionCatalog;
            return {
              ...prev,
              [connId]: {
                ...current,
                folders:
                  node.item.id === 0
                    ? [...current.folders, saved]
                    : current.folders.map((f) => (f.id === saved.id ? saved : f)),
              },
            };
          });
          setTopicSelection({ kind: "folder", id: saved.id });
        } else {
          const topicFilter = node.item.topicFilter.trim();
          if (!topicFilter) throw new Error("请输入有效的 MQTT 主题过滤器");
          const saved = { ...node.item, topicFilter, id: node.item.id || nextId() };
          setPreviewSubsByConn((prev) => {
            const current = prev[connId] ?? emptySubscriptionCatalog;
            return {
              ...prev,
              [connId]: {
                ...current,
                subscriptions:
                  node.item.id === 0
                    ? [...current.subscriptions, saved]
                    : current.subscriptions.map((s) => (s.id === saved.id ? saved : s)),
              },
            };
          });
          setTopicSelection({ kind: "entry", id: saved.id });
        }
      } else {
        setPreviewSubsByConn((prev) => {
          const current = prev[connId] ?? emptySubscriptionCatalog;
          if (node.kind === "folder") {
            const folder = node.item;
            return {
              ...prev,
              [connId]: {
                folders: current.folders
                  .filter((f) => f.id !== folder.id)
                  .map((f) => (f.parentId === folder.id ? { ...f, parentId: folder.parentId } : f)),
                subscriptions: current.subscriptions.map((s) =>
                  s.folderId === folder.id ? { ...s, folderId: folder.parentId } : s,
                ),
              },
            };
          }
          return {
            ...prev,
            [connId]: {
              ...current,
              subscriptions: current.subscriptions.filter((s) => s.id !== node.item.id),
            },
          };
        });
        setTopicSelection((current) => {
          if (current?.kind !== node.kind || current.id !== node.item.id) return current;
          return node.kind === "folder" && node.item.parentId !== 0
            ? { kind: "folder", id: node.item.parentId }
            : null;
        });
      }
      setSubDialog(null);
      return;
    }

    if (mode === "edit") {
      const saved =
        node.kind === "folder"
          ? await Subscriptions.saveFolder(node.item)
          : await Subscriptions.saveSubscription(node.item);
      setTopicSelection({ kind: node.kind, id: saved.id });
    } else {
      if (node.kind === "folder") {
        await Subscriptions.deleteFolder(node.item.connectionId, node.item.id);
      } else {
        await Subscriptions.deleteSubscription(node.item.connectionId, node.item.id);
      }
      setTopicSelection((current) => {
        if (current?.kind !== node.kind || current.id !== node.item.id) return current;
        return node.kind === "folder" && node.item.parentId !== 0
          ? { kind: "folder", id: node.item.parentId }
          : null;
      });
    }

    setSubDialog(null);
    refreshSubscriptions();
  }

  async function handleToggleConnect(conn: Connection) {
    const current = connectionStates[conn.id] ?? "disconnected";

    if (!hasRuntime) {
      const next: ConnectionStatus = current === "connected" ? "disconnected" : "connected";
      setConnectionStates((prev) => ({ ...prev, [conn.id]: next }));
      showToast({
        body: next === "connected" ? `已连接会话：${conn.name}` : `已断开会话：${conn.name}`,
        uniqueID: `conn-state-${conn.id}`,
      });
      return;
    }

    if (current === "connected" || current === "connecting") {
      try {
        await MQTT.disconnect(conn.id);
        setConnectionStates((prev) => ({ ...prev, [conn.id]: "disconnected" }));
        showToast({ body: `已断开连接：${conn.name}`, uniqueID: `conn-state-${conn.id}` });
      } catch (err) {
        showToast({
          body: err instanceof Error ? err.message : "断开连接失败",
          type: "error",
          uniqueID: `conn-err-${conn.id}`,
        });
      }
      return;
    }

    setConnectionStates((prev) => ({ ...prev, [conn.id]: "connecting" }));
    try {
      await MQTT.connect(conn.id);
      setConnectionStates((prev) => ({ ...prev, [conn.id]: "connected" }));
      showToast({ body: `已连接：${conn.name}`, uniqueID: `conn-state-${conn.id}` });
    } catch (err) {
      setConnectionStates((prev) => ({ ...prev, [conn.id]: "disconnected" }));
      showToast({
        body: err instanceof Error ? err.message : "连接 Broker 失败",
        type: "error",
        uniqueID: `conn-err-${conn.id}`,
      });
    }
  }

  function handleToggleReceivePaused(paused: boolean) {
    if (selectedConnectionId === undefined) return;
    setPausedByConn((prev) => ({ ...prev, [selectedConnectionId]: paused }));
    if (hasRuntime) {
      void MQTT.setReceivePaused(selectedConnectionId, paused).catch(() => {});
    }
    showToast({
      body: paused ? "已暂停接收新消息" : "已恢复接收新消息",
      uniqueID: `pause-state-${selectedConnectionId}`,
    });
  }

  function handleCopyText(text: string, label: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(
      () => showToast({ body: `已复制${label}`, uniqueID: "copy-ok" }),
      () => showToast({ body: "无法访问剪贴板", type: "error", uniqueID: "copy-err" }),
    );
  }

  function handleSelectTopicScope(next: ExplorerSelection | null) {
    setTopicSelection(next);
    if (next?.kind === "entry") {
      const sub = topicCatalog.subscriptions.find((item) => item.id === next.id);
      if (sub && isConcretePublishTopic(sub.topicFilter) && publishDraft.topic.trim() === "") {
        setPublishDraft((prev) => ({ ...prev, topic: sub.topicFilter }));
      }
    }
  }

  function handleFillPublish(topic: string, payload: string, qos: 0 | 1 | 2) {
    const jsonCheck = formatJsonPayload(payload);
    setPublishDraft((prev) => ({
      ...prev,
      topic,
      payload: jsonCheck.valid ? jsonCheck.formatted : payload,
      qos,
      format: jsonCheck.valid ? "json" : "plaintext",
    }));
    publishPanel.expand();
  }

  function handleFillPublishTopic(topic: string) {
    setPublishDraft((prev) => ({ ...prev, topic }));
    publishPanel.expand();
  }

  function handleClearPublish() {
    setPublishDraft((prev) => ({
      ...prev,
      topic: "",
      payload: "",
    }));
  }

  async function handlePublish() {
    if (!selectedConnection) return;
    const topic = publishDraft.topic.trim();
    if (!topic) return;

    if (!hasRuntime) {
      const newMsg: MqttMessage = {
        id: `pub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        connectionId: selectedConnection.id,
        topic,
        payload: publishDraft.payload,
        direction: "published",
        qos: publishDraft.qos,
        retained: publishDraft.retained,
        timestampMs: Date.now(),
      };
      setMessagesByConn((prev) => ({
        ...prev,
        [selectedConnection.id]: [newMsg, ...(prev[selectedConnection.id] ?? [])],
      }));
      showToast({
        body: `已发布到 ${topic}`,
        uniqueID: "publish-sent",
      });
      return;
    }

    try {
      const saved = await MQTT.publish({
        connectionId: selectedConnection.id,
        topic,
        payload: publishDraft.payload,
        qos: publishDraft.qos,
        retained: publishDraft.retained,
      });
      const converted = toFrontendMessage(saved);
      setMessagesByConn((prev) => {
        const current = prev[selectedConnection.id] ?? [];
        if (current.some((item) => item.id === converted.id)) return prev;
        return {
          ...prev,
          [selectedConnection.id]: [converted, ...current].slice(0, 1000),
        };
      });
      showToast({
        body: `已发布到 ${topic}`,
        uniqueID: "publish-sent",
      });
    } catch (err) {
      showToast({
        body: err instanceof Error ? err.message : "发布消息失败",
        type: "error",
        uniqueID: "publish-err",
      });
    }
  }

  async function handleClearMessages() {
    if (!selectedConnection) return;
    if (hasRuntime) {
      try {
        await MQTT.clearMessages(selectedConnection.id);
      } catch (err) {
        showToast({
          body: err instanceof Error ? err.message : "清空消息失败",
          type: "error",
          uniqueID: "clear-err",
        });
        return;
      }
    }
    setMessagesByConn((prev) => ({ ...prev, [selectedConnection.id]: [] }));
    showToast({ body: "已清空当前连接消息记录", uniqueID: "clear-messages" });
  }

  return (
    <div className="workbench-shell">
      <header className="workbench-titlebar">
        <div className="titlebar-left">
          <div className="workbench-brand">
            <span className="brand-mark">
              <Radio size={13} strokeWidth={2} aria-hidden="true" />
            </span>
            <h1>MQTT Pilot</h1>
          </div>
        </div>

        <div className="titlebar-right">
          {hasWindowControls ? <WindowControls /> : null}
        </div>
      </header>

      <div className="workbench-body">
        <Layout
          height="fill"
          className="workbench-layout"
          start={
            <>
              {!connectionsPanel.isCollapsed ? (
                <LayoutPanel
                  width={connectionsPanel.size}
                  hasDivider={false}
                  padding={0}
                  isScrollable={false}
                  className="workbench-panel-connections"
                >
                  <ConnectionSidebar
                    catalog={catalog}
                    selection={selection}
                    status={connStatus}
                    connectionStates={connectionStates}
                    appearanceLabel={appearanceLabels[appearance]}
                    onSelect={(node) => {
                      setSelection({ kind: node.kind, id: node.item.id });
                      if (node.kind === "entry" && topicsPanel.isCollapsed) {
                        topicsPanel.expand();
                      }
                    }}
                    onToggleConnect={(conn) => void handleToggleConnect(conn)}
                    onEdit={openConnEdit}
                    onDelete={(node) => {
                      if (connStatus === "ready") setConnDialog({ mode: "delete", node });
                    }}
                    onCreateFolder={createConnFolder}
                    onCreateConnection={createConnection}
                    onCopyBrokerUrl={(conn) => handleCopyText(conn.brokerUrl, " Broker 地址")}
                    onSettings={() => setSettingsOpen(true)}
                    onRetry={refreshConnections}
                    onCollapse={() => connectionsPanel.collapse()}
                  />
                </LayoutPanel>
              ) : (
                <div className="collapsed-sidebar-rail collapsed-rail-connections">
                  <Tooltip content="展开连接栏" placement="end">
                    <Button
                      label="展开连接栏"
                      icon={<PanelLeftOpen size={14} strokeWidth={1.7} aria-hidden="true" />}
                      variant="ghost"
                      size="sm"
                      isIconOnly
                      onClick={() => connectionsPanel.expand()}
                    />
                  </Tooltip>
                  <span className="collapsed-rail-title">连接</span>
                  <div className="collapsed-rail-footer">
                    <Tooltip content="设置" placement="end">
                      <Button
                        label="设置"
                        icon={<Settings size={14} strokeWidth={1.6} aria-hidden="true" />}
                        variant="ghost"
                        size="sm"
                        isIconOnly
                        onClick={() => setSettingsOpen(true)}
                      />
                    </Tooltip>
                  </div>
                </div>
              )}
              <ResizeHandle
                direction="horizontal"
                hasDivider
                isAlwaysVisible={false}
                resizable={connectionsPanel.props}
                label="调整连接栏宽度"
              />
            </>
          }
          content={
            <LayoutContent padding={0} isScrollable={false} className="workbench-layout-content">
              <Layout
                height="fill"
                className="workbench-layout"
                start={
                  <>
                    {!topicsPanel.isCollapsed ? (
                      <LayoutPanel
                        width={topicsPanel.size}
                        hasDivider={false}
                        padding={0}
                        isScrollable={false}
                        className="workbench-panel-topics"
                      >
                        <SubscriptionSidebar
                          connection={selectedConnection}
                          catalog={topicCatalog}
                          status={topicStatus}
                          selection={topicSelection}
                          messages={activeMessages}
                          onSelectScope={handleSelectTopicScope}
                          onCreateFolder={createTopicFolder}
                          onCreateSubscription={createSubscription}
                          onEdit={(node) => setSubDialog({ mode: "edit", node })}
                          onDelete={(node) => setSubDialog({ mode: "delete", node })}
                          onFillPublishTopic={handleFillPublishTopic}
                          onCopyTopic={(filter) => handleCopyText(filter, "主题过滤器")}
                          onRetry={refreshSubscriptions}
                          onCollapse={() => topicsPanel.collapse()}
                        />
                      </LayoutPanel>
                    ) : (
                      <div className="collapsed-sidebar-rail collapsed-rail-topics">
                        <Tooltip content="展开主题栏" placement="end">
                          <Button
                            label="展开主题栏"
                            icon={<PanelLeftOpen size={14} strokeWidth={1.7} aria-hidden="true" />}
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            onClick={() => topicsPanel.expand()}
                          />
                        </Tooltip>
                        <span className="collapsed-rail-title">主题</span>
                      </div>
                    )}
                    <ResizeHandle
                      direction="horizontal"
                      hasDivider
                      isAlwaysVisible={false}
                      resizable={topicsPanel.props}
                      label="调整主题栏宽度"
                    />
                  </>
                }
                content={
                  <LayoutContent padding={0} isScrollable={false} className="workbench-panel-messages">
                    <MessagePane
                      connection={selectedConnection}
                      connectionStatus={
                        selectedConnection ? (connectionStates[selectedConnection.id] ?? "disconnected") : "disconnected"
                      }
                      onToggleConnect={() => {
                        if (selectedConnection) void handleToggleConnect(selectedConnection);
                      }}
                      onCreateConnection={() => createConnection(0)}
                      topicCatalog={topicCatalog}
                      topicSelection={topicSelection}
                      onClearTopicSelection={() => setTopicSelection(null)}
                      messages={activeMessages}
                      onClearMessages={() => void handleClearMessages()}
                      isReceivePaused={isReceivePaused}
                      onToggleReceivePaused={handleToggleReceivePaused}
                      publishOpen={!publishPanel.isCollapsed}
                      onTogglePublish={(open) => (open ? publishPanel.expand() : publishPanel.collapse())}
                      publishPanel={publishPanel}
                      publishDraft={publishDraft}
                      onPublishDraftChange={(patch) => setPublishDraft((prev) => ({ ...prev, ...patch }))}
                      onClearPublish={handleClearPublish}
                      onPublish={() => void handlePublish()}
                      onFillPublish={handleFillPublish}
                    />
                  </LayoutContent>
                }
              />
            </LayoutContent>
          }
        />
      </div>

      {connDialog ? (
        <Suspense fallback={null}>
          <ConnectionDialog
            request={connDialog}
            folders={catalog.folders}
            onSubmit={commitConnection}
            onClose={() => setConnDialog(null)}
          />
        </Suspense>
      ) : null}

      {subDialog ? (
        <Suspense fallback={null}>
          <SubscriptionDialog
            request={subDialog}
            folders={topicCatalog.folders}
            onSubmit={commitSubscription}
            onClose={() => setSubDialog(null)}
          />
        </Suspense>
      ) : null}

      {settingsOpen ? (
        <Suspense fallback={null}>
          <SettingsDialog
            appearance={appearance}
            onAppearanceChange={onAppearanceChange}
            onClose={() => setSettingsOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
