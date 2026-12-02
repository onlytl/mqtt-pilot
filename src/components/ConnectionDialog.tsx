import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { InputGroup } from "@astryxdesign/core/InputGroup";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { AlertCircle, CheckCircle2, Eye, EyeOff, PlugZap, RefreshCw } from "lucide-react";
import { isMyGo } from "mygo-runtime";
import { useActionState, useState } from "react";
import {
  composeBrokerUrl,
  DEFAULT_PROTOCOL_PORTS,
  generateDefaultClientId,
  parseBrokerAddress,
  type BrokerProtocol,
} from "../lib/mqttTopic";
import { Connections, type Connection, type ConnectionFolder } from "../mygo";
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

const protocolVersions = [
  { value: "5.0", label: "MQTT 5.0" },
  { value: "3.1.1", label: "MQTT 3.1.1" },
];

const brokerProtocols: { value: BrokerProtocol; label: string }[] = [
  { value: "mqtt", label: "mqtt://" },
  { value: "mqtts", label: "mqtts://" },
  { value: "ws", label: "ws://" },
  { value: "wss", label: "wss://" },
];

const standardPorts = new Set<number>(Object.values(DEFAULT_PROTOCOL_PORTS));

type TestResultState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export default function ConnectionDialog({
  request,
  folders,
  onSubmit,
  onClose,
}: ConnectionDialogProps) {
  const [draft, setDraft] = useState<CatalogNode>(() => {
    if (request.mode === "edit" && request.node.kind === "entry") {
      const item = request.node.item;
      const parsed = parseBrokerAddress(item.brokerUrl, item.port, item.tlsEnabled);
      return {
        kind: "entry",
        item: {
          ...item,
          brokerUrl: composeBrokerUrl(parsed.protocol, parsed.host),
          port: parsed.port,
          tlsEnabled: parsed.protocol === "mqtts" || parsed.protocol === "wss",
          keepAlive: item.keepAlive ?? 60,
          connectTimeout: item.connectTimeout || 10,
          autoReconnect: item.autoReconnect ?? true,
          reconnectPeriod: item.reconnectPeriod || 4,
        },
      };
    }
    return request.node;
  });

  const [brokerProtocol, setBrokerProtocol] = useState<BrokerProtocol>(() => {
    if (request.node.kind === "entry") {
      return parseBrokerAddress(
        request.node.item.brokerUrl,
        request.node.item.port,
        request.node.item.tlsEnabled,
      ).protocol;
    }
    return "mqtt";
  });

  const [brokerHost, setBrokerHost] = useState<string>(() => {
    if (request.node.kind === "entry") {
      return parseBrokerAddress(
        request.node.item.brokerUrl,
        request.node.item.port,
        request.node.item.tlsEnabled,
      ).host;
    }
    return "";
  });

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResultState>({ status: "idle" });

  const deleting = request.mode === "delete";
  const isConnectionForm = !deleting && draft.kind === "entry";
  const objectLabel = draft.kind === "folder" ? "目录" : "连接";
  const title = `${deleting ? "删除" : draft.item.id ? "编辑" : "新建"}${objectLabel}`;

  function buildPreparedConnection(conn: Connection): Connection {
    return {
      ...conn,
      brokerUrl: composeBrokerUrl(brokerProtocol, brokerHost),
      tlsEnabled: brokerProtocol === "mqtts" || brokerProtocol === "wss",
    };
  }

  const [error, submit, pending] = useActionState(async () => {
    try {
      const nextNode: CatalogNode =
        draft.kind === "entry"
          ? { kind: "entry", item: buildPreparedConnection(draft.item) }
          : draft;
      await onSubmit({ ...request, node: nextNode });
      return "";
    } catch (cause) {
      return cause instanceof Error ? cause.message : "操作失败，请重试。";
    }
  }, "");

  async function handleTestConnection() {
    if (draft.kind !== "entry" || testing || pending) return;
    const prepared = buildPreparedConnection(draft.item);
    if (!brokerHost.trim()) {
      setTestResult({ status: "error", message: "请先输入 Broker 地址" });
      return;
    }
    if (!prepared.port || prepared.port < 1 || prepared.port > 65535) {
      setTestResult({ status: "error", message: "请输入有效的端口号（1-65535）" });
      return;
    }

    if (!isMyGo()) {
      setTestResult({
        status: "success",
        message: "配置格式校验通过（浏览器预览环境暂不发起实际网络连接）",
      });
      return;
    }

    setTesting(true);
    setTestResult({ status: "idle" });
    const startedAt = performance.now();
    try {
      await Connections.testConnection(prepared);
      const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
      setTestResult({
        status: "success",
        message: `连接测试成功 (${elapsedMs} ms)`,
      });
    } catch (cause) {
      setTestResult({
        status: "error",
        message: cause instanceof Error ? cause.message : "连接测试失败，请检查地址与配置。",
      });
    } finally {
      setTesting(false);
    }
  }

  const footerStart = isConnectionForm ? (
    <Button
      label={testing ? "测试中…" : "测试连接"}
      icon={<PlugZap size={13} strokeWidth={1.75} aria-hidden="true" />}
      variant="secondary"
      size="sm"
      isLoading={testing}
      isDisabled={pending}
      onClick={() => void handleTestConnection()}
    />
  ) : null;

  return (
    <ExplorerDialog
      title={title}
      deleting={deleting}
      pending={pending}
      error={error}
      width={isConnectionForm ? 510 : undefined}
      footerStart={footerStart}
      action={submit}
      onClose={() => {
        if (!testing) onClose();
      }}
    >
      {deleting ? (
        <p className="delete-description">
          确定删除「{draft.item.name}」？
          {draft.kind === "folder" ? "其子目录和连接将移到上一级。" : "此连接的本地订阅和消息记录也将删除。"}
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
        <ConnectionFields
          connection={draft.item}
          brokerProtocol={brokerProtocol}
          brokerHost={brokerHost}
          folders={folders}
          isDisabled={pending || testing}
          onProtocolChange={(nextProtocol) => {
            setBrokerProtocol(nextProtocol);
            setTestResult({ status: "idle" });
            setDraft((prev) => {
              if (prev.kind !== "entry") return prev;
              const currentPort = prev.item.port;
              const nextPort = standardPorts.has(currentPort)
                ? DEFAULT_PROTOCOL_PORTS[nextProtocol]
                : currentPort;
              return {
                kind: "entry",
                item: {
                  ...prev.item,
                  port: nextPort,
                  tlsEnabled: nextProtocol === "mqtts" || nextProtocol === "wss",
                },
              };
            });
          }}
          onHostChange={(nextHost) => {
            setBrokerHost(nextHost);
            setTestResult({ status: "idle" });
          }}
          onChange={(item) => {
            setDraft({ kind: "entry", item });
            setTestResult({ status: "idle" });
          }}
        />
      )}

      {isConnectionForm && testResult.status !== "idle" ? (
        <div
          className={`connection-test-result ${
            testResult.status === "success" ? "is-success" : "is-error"
          }`}
          role="status"
        >
          {testResult.status === "success" ? (
            <CheckCircle2 size={14} strokeWidth={2} aria-hidden="true" />
          ) : (
            <AlertCircle size={14} strokeWidth={2} aria-hidden="true" />
          )}
          <span>{testResult.message}</span>
        </div>
      ) : null}
    </ExplorerDialog>
  );
}

function ConnectionFields({
  connection,
  brokerProtocol,
  brokerHost,
  folders,
  isDisabled,
  onProtocolChange,
  onHostChange,
  onChange,
}: {
  connection: Connection;
  brokerProtocol: BrokerProtocol;
  brokerHost: string;
  folders: ConnectionFolder[];
  isDisabled: boolean;
  onProtocolChange: (protocol: BrokerProtocol) => void;
  onHostChange: (host: string) => void;
  onChange: (value: Connection) => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const authType =
    connection.authType === "basic" || connection.authType === "cert"
      ? connection.authType
      : "none";

  const advancedSummary = `MQTT ${connection.protocolVersion} · 超时 ${connection.connectTimeout || 10}s · ${
    connection.autoReconnect ? `自动重连 ${connection.reconnectPeriod || 4}s` : "不自动重连"
  }`;

  return (
    <>
      <Selector
        label="所属目录"
        size="sm"
        options={folderOptions(folders)}
        value={String(connection.folderId)}
        onChange={(value) => onChange({ ...connection, folderId: Number(value) })}
        isDisabled={isDisabled}
      />

      <TextInput
        label="连接名称"
        size="sm"
        placeholder="例如：生产环境主集群"
        isRequired
        hasAutoFocus
        autoComplete="off"
        isDisabled={isDisabled}
        value={connection.name}
        onChange={(name) => onChange({ ...connection, name })}
      />

      <InputGroup label="Broker 地址" size="sm" isRequired isDisabled={isDisabled}>
        <Selector
          label="传输协议"
          isLabelHidden
          size="sm"
          width={98}
          options={brokerProtocols}
          value={brokerProtocol}
          isDisabled={isDisabled}
          onChange={(value) => {
            if (value === "mqtt" || value === "mqtts" || value === "ws" || value === "wss") {
              onProtocolChange(value);
            }
          }}
        />
        <TextInput
          label="Broker 主机地址"
          isLabelHidden
          size="sm"
          width="100%"
          placeholder="例如：mqtt.example.com 或 192.168.1.10"
          autoComplete="off"
          isDisabled={isDisabled}
          value={brokerHost}
          onChange={onHostChange}
        />
      </InputGroup>

      <NumberInput
        label="端口"
        size="sm"
        min={1}
        max={65535}
        isIntegerOnly
        isRequired
        isDisabled={isDisabled}
        value={connection.port || DEFAULT_PROTOCOL_PORTS[brokerProtocol]}
        onChange={(port) => onChange({ ...connection, port })}
      />

      <InputGroup label="客户端 ID" size="sm" isDisabled={isDisabled}>
        <TextInput
          label="客户端 ID"
          isLabelHidden
          size="sm"
          width="100%"
          placeholder="mqtt-pilot-xxxxxxxx"
          autoComplete="off"
          isDisabled={isDisabled}
          value={connection.clientId}
          onChange={(clientId) => onChange({ ...connection, clientId })}
        />
        <Button
          label="重新生成客户端 ID"
          icon={<RefreshCw size={13} strokeWidth={1.75} aria-hidden="true" />}
          variant="secondary"
          size="sm"
          isIconOnly
          isDisabled={isDisabled}
          tooltip="随机生成"
          onClick={() => onChange({ ...connection, clientId: generateDefaultClientId() })}
        />
      </InputGroup>

      <div className="connection-auth-section">
        <div className="connection-auth-header">
          <span className="connection-section-label">认证方式</span>
          <SegmentedControl
            label="认证方式"
            size="sm"
            value={authType}
            isDisabled={isDisabled}
            onChange={(value) => {
              if (value === "none" || value === "basic" || value === "cert") {
                onChange({ ...connection, authType: value });
              }
            }}
          >
            <SegmentedControlItem value="none" label="无" />
            <SegmentedControlItem value="basic" label="Basic" />
            <SegmentedControlItem value="cert" label="客户端证书" />
          </SegmentedControl>
        </div>

        {authType === "basic" ? (
          <div className="connection-fields-row">
            <TextInput
              label="用户名"
              size="sm"
              placeholder="输入用户名"
              autoComplete="off"
              isDisabled={isDisabled}
              value={connection.username}
              onChange={(username) => onChange({ ...connection, username })}
            />
            <InputGroup label="密码" size="sm" isDisabled={isDisabled}>
              <TextInput
                type={showPassword ? "text" : "password"}
                label="密码"
                isLabelHidden
                size="sm"
                width="100%"
                placeholder="输入密钥 / 密码"
                autoComplete="off"
                isDisabled={isDisabled}
                value={connection.password}
                onChange={(password) => onChange({ ...connection, password })}
              />
              <Button
                label={showPassword ? "隐藏密码" : "显示密码"}
                icon={
                  showPassword ? (
                    <EyeOff size={13} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Eye size={13} strokeWidth={1.75} aria-hidden="true" />
                  )
                }
                variant="secondary"
                size="sm"
                isIconOnly
                isDisabled={isDisabled}
                tooltip={showPassword ? "隐藏密码" : "显示密码"}
                onClick={() => setShowPassword((prev) => !prev)}
              />
            </InputGroup>
          </div>
        ) : null}

        {authType === "cert" ? (
          <div className="connection-cert-fields">
            <TextInput
              label="CA 证书路径"
              size="sm"
              placeholder="例如：/path/to/ca.crt"
              autoComplete="off"
              isDisabled={isDisabled}
              value={connection.caCertPath}
              onChange={(caCertPath) => onChange({ ...connection, caCertPath })}
            />
            <TextInput
              label="客户端证书路径"
              size="sm"
              placeholder="例如：/path/to/client.crt"
              autoComplete="off"
              isDisabled={isDisabled}
              value={connection.clientCertPath}
              onChange={(clientCertPath) => onChange({ ...connection, clientCertPath })}
            />
            <TextInput
              label="客户端私钥路径"
              size="sm"
              placeholder="例如：/path/to/client.key"
              autoComplete="off"
              isDisabled={isDisabled}
              value={connection.clientKeyPath}
              onChange={(clientKeyPath) => onChange({ ...connection, clientKeyPath })}
            />
          </div>
        ) : null}
      </div>

      <div className="connection-advanced-section">
        <Collapsible
          defaultIsOpen={false}
          trigger={
            <div className="connection-advanced-trigger">
              <span className="connection-section-label">高级配置</span>
              <span className="connection-advanced-summary">{advancedSummary}</span>
            </div>
          }
        >
          <div className="connection-advanced-body">
            <Selector
              label="协议版本"
              size="sm"
              options={protocolVersions}
              value={connection.protocolVersion}
              onChange={(protocolVersion) => onChange({ ...connection, protocolVersion })}
              isDisabled={isDisabled}
            />

            <div className="connection-fields-row">
              <NumberInput
                label="连接超时"
                size="sm"
                min={1}
                max={300}
                isIntegerOnly
                units="秒"
                isDisabled={isDisabled}
                value={connection.connectTimeout || 10}
                onChange={(connectTimeout) => onChange({ ...connection, connectTimeout })}
              />
              <NumberInput
                label="Keep Alive"
                size="sm"
                min={0}
                max={65535}
                isIntegerOnly
                units="秒"
                isDisabled={isDisabled}
                value={connection.keepAlive}
                onChange={(keepAlive) => onChange({ ...connection, keepAlive })}
              />
            </div>

            <div className="connection-reconnect-row">
              <div className="connection-reconnect-switch">
                <Switch
                  label="自动重连"
                  size="sm"
                  labelSpacing="spread"
                  labelPosition="start"
                  width="100%"
                  value={connection.autoReconnect}
                  isDisabled={isDisabled}
                  onChange={(autoReconnect) => onChange({ ...connection, autoReconnect })}
                />
              </div>
              <NumberInput
                label="重连周期"
                size="sm"
                min={1}
                max={3600}
                isIntegerOnly
                units="秒"
                isDisabled={isDisabled || !connection.autoReconnect}
                value={connection.reconnectPeriod || 4}
                onChange={(reconnectPeriod) => onChange({ ...connection, reconnectPeriod })}
              />
            </div>
          </div>
        </Collapsible>
      </div>

      <TextArea
        label="备注"
        size="sm"
        rows={2}
        placeholder="选填：环境说明、权限或注意事项"
        autoComplete="off"
        isDisabled={isDisabled}
        value={connection.notes}
        onChange={(notes) => onChange({ ...connection, notes })}
      />
    </>
  );
}
