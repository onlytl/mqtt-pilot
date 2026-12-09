import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { InputGroup } from "@astryxdesign/core/InputGroup";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { isMyGo } from "mygo-runtime";
import { useActionState, useEffect, useState } from "react";
import { useI18n } from "../lib/i18n";
import {
  composeBrokerUrl,
  DEFAULT_PROTOCOL_PORTS,
  generateDefaultClientId,
  parseBrokerAddress,
  type BrokerProtocol,
} from "../lib/mqttTopic";
import {
  Connections,
  System,
  type CertInspectResult,
  type Connection,
  type ConnectionFolder,
  type UserProperty,
} from "../mygo";
import type { CatalogNode } from "./ConnectionSidebar";
import { ExplorerDialog } from "./ExplorerDialog";
import { folderOptions } from "./ExplorerTree";

export type ConnectionDialogRequest = { mode: "edit" | "delete"; node: CatalogNode };

interface ConnectionDialogProps {
  request: ConnectionDialogRequest;
  folders: ConnectionFolder[];
  defaultClientIdPrefix?: string;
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

const lwtQosOptions = [
  { value: "0", label: "QoS 0" },
  { value: "1", label: "QoS 1" },
  { value: "2", label: "QoS 2" },
];

type TestResultState =
  | { status: "idle" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export default function ConnectionDialog({
  request,
  folders,
  defaultClientIdPrefix = "mqtt-pilot-",
  onSubmit,
  onClose,
}: ConnectionDialogProps) {
  const { t } = useI18n();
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
          tlsInsecureSkipVerify: item.tlsInsecureSkipVerify ?? false,
          keepAlive: item.keepAlive ?? 60,
          connectTimeout: item.connectTimeout || 10,
          autoReconnect: item.autoReconnect ?? true,
          reconnectPeriod: item.reconnectPeriod || 4,
          cleanStart: item.cleanStart ?? true,
          sessionExpiryInterval: item.sessionExpiryInterval ?? 0,
          receiveMaximum: item.receiveMaximum ?? 0,
          connectUserProperties: item.connectUserProperties ?? [],
          wsHeaders: item.wsHeaders ?? [],
          willEnabled: item.willEnabled ?? false,
          willTopic: item.willTopic ?? "",
          willPayload: item.willPayload ?? "",
          willQos: item.willQos ?? 0,
          willRetained: item.willRetained ?? false,
          willDelayInterval: item.willDelayInterval ?? 0,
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
  const title =
    draft.kind === "folder"
      ? deleting
        ? t("connDialog.deleteFolder")
        : draft.item.id
          ? t("connDialog.editFolder")
          : t("connDialog.newFolder")
      : deleting
        ? t("connDialog.deleteConnection")
        : draft.item.id
          ? t("connDialog.editConnection")
          : t("connDialog.newConnection");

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
      return cause instanceof Error ? cause.message : t("common.operationFailed");
    }
  }, "");

  async function handleTestConnection() {
    if (draft.kind !== "entry" || testing || pending) return;
    const prepared = buildPreparedConnection(draft.item);
    if (!brokerHost.trim()) {
      setTestResult({ status: "error", message: t("connDialog.testNeedHost") });
      return;
    }
    if (!prepared.port || prepared.port < 1 || prepared.port > 65535) {
      setTestResult({ status: "error", message: t("connDialog.testInvalidPort") });
      return;
    }

    if (!isMyGo()) {
      setTestResult({
        status: "success",
        message: t("connDialog.testPreviewOk"),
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
        message: t("connDialog.testSuccess", { ms: elapsedMs }),
      });
    } catch (cause) {
      setTestResult({
        status: "error",
        message: cause instanceof Error ? cause.message : t("connDialog.testFailed"),
      });
    } finally {
      setTesting(false);
    }
  }

  const footerStart = isConnectionForm ? (
    <Button
      label={testing ? t("connDialog.testing") : t("connDialog.testConnection")}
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
          {t("connDialog.deleteConfirm", { name: draft.item.name })}
          {draft.kind === "folder"
            ? t("connDialog.deleteFolderNote")
            : t("connDialog.deleteConnectionNote")}
        </p>
      ) : draft.kind === "folder" ? (
        <>
          <TextInput
            label={t("connDialog.folderName")}
            size="sm"
            isRequired
            hasAutoFocus
            autoComplete="off"
            value={draft.item.name}
            onChange={(name) => setDraft({ kind: "folder", item: { ...draft.item, name } })}
            isDisabled={pending}
          />
          <Selector
            label={t("connDialog.parentFolder")}
            size="sm"
            options={folderOptions(folders, draft.item.id, t("common.rootFolder"))}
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
          defaultClientIdPrefix={defaultClientIdPrefix}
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
  defaultClientIdPrefix,
  isDisabled,
  onProtocolChange,
  onHostChange,
  onChange,
}: {
  connection: Connection;
  brokerProtocol: BrokerProtocol;
  brokerHost: string;
  folders: ConnectionFolder[];
  defaultClientIdPrefix: string;
  isDisabled: boolean;
  onProtocolChange: (protocol: BrokerProtocol) => void;
  onHostChange: (host: string) => void;
  onChange: (value: Connection) => void;
}) {
  const { t } = useI18n();
  const [showPassword, setShowPassword] = useState(false);
  const authType =
    connection.authType === "basic" || connection.authType === "cert"
      ? connection.authType
      : "none";
  const isTlsTransport = brokerProtocol === "mqtts" || brokerProtocol === "wss";
  const isWsTransport = brokerProtocol === "ws" || brokerProtocol === "wss";
  const wsHeaders = connection.wsHeaders ?? [];
  const connectUserProps = connection.connectUserProperties ?? [];
  const authSummary =
    authType === "basic"
      ? connection.username.trim()
        ? t("connDialog.authSummaryBasicUser", { username: connection.username.trim() })
        : "Basic"
      : authType === "cert"
        ? t("connDialog.authCert")
        : t("connDialog.authNone");

  const timeoutSec = connection.connectTimeout || 10;
  const periodSec = connection.reconnectPeriod || 4;
  const advancedSummary = connection.autoReconnect
    ? t("connDialog.advancedSummaryAuto", {
        version: connection.protocolVersion,
        timeout: timeoutSec,
        period: periodSec,
      })
    : t("connDialog.advancedSummaryManual", {
        version: connection.protocolVersion,
        timeout: timeoutSec,
      });

  return (
    <>
      <Selector
        label={t("connDialog.folder")}
        size="sm"
        options={folderOptions(folders, 0, t("common.rootFolder"))}
        value={String(connection.folderId)}
        onChange={(value) => onChange({ ...connection, folderId: Number(value) })}
        isDisabled={isDisabled}
      />

      <TextInput
        label={t("connDialog.connName")}
        size="sm"
        placeholder={t("connDialog.connNamePlaceholder")}
        isRequired
        hasAutoFocus
        autoComplete="off"
        isDisabled={isDisabled}
        value={connection.name}
        onChange={(name) => onChange({ ...connection, name })}
      />

      <InputGroup
        label={t("connDialog.brokerAddress")}
        size="sm"
        isRequired
        isDisabled={isDisabled}
        className="broker-address-group"
      >
        <Selector
          label={t("connDialog.protocol")}
          isLabelHidden
          size="sm"
          width={84}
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
          label={t("connDialog.host")}
          isLabelHidden
          size="sm"
          width="100%"
          placeholder={t("connDialog.hostPlaceholder")}
          autoComplete="off"
          isDisabled={isDisabled}
          value={brokerHost}
          onChange={onHostChange}
        />
      </InputGroup>

      <NumberInput
        label={t("connDialog.port")}
        size="sm"
        min={1}
        max={65535}
        isIntegerOnly
        isRequired
        isDisabled={isDisabled}
        value={connection.port || DEFAULT_PROTOCOL_PORTS[brokerProtocol]}
        onChange={(port) => onChange({ ...connection, port })}
      />

      <InputGroup label={t("connDialog.clientId")} size="sm" isDisabled={isDisabled}>
        <TextInput
          label={t("connDialog.clientId")}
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
          label={t("connDialog.regenerateClientId")}
          icon={<RefreshCw size={13} strokeWidth={1.75} aria-hidden="true" />}
          variant="secondary"
          size="sm"
          isIconOnly
          isDisabled={isDisabled}
          tooltip={t("connDialog.randomGenerate")}
          onClick={() =>
            onChange({ ...connection, clientId: generateDefaultClientId(defaultClientIdPrefix) })
          }
        />
      </InputGroup>

      <div className="connection-collapsible-section">
        <Collapsible
          defaultIsOpen={false}
          trigger={
            <div className="connection-collapsible-trigger">
              <span className="connection-section-label">{t("connDialog.authMethod")}</span>
              <span className="connection-collapsible-summary">{authSummary}</span>
            </div>
          }
        >
          <div className="connection-collapsible-body">
            <div className="connection-auth-header">
              <span className="connection-auth-mode-label">{t("connDialog.authTypeLabel")}</span>
              <SegmentedControl
                label={t("connDialog.authMethod")}
                size="sm"
                value={authType}
                isDisabled={isDisabled}
                onChange={(value) => {
                  if (value === "none" || value === "basic" || value === "cert") {
                    onChange({ ...connection, authType: value });
                  }
                }}
              >
                <SegmentedControlItem value="none" label={t("connDialog.authNone")} />
                <SegmentedControlItem value="basic" label="Basic" />
                <SegmentedControlItem value="cert" label={t("connDialog.authCert")} />
              </SegmentedControl>
            </div>

            {authType === "basic" ? (
              <div className="connection-fields-row">
                <TextInput
                  label={t("connDialog.username")}
                  size="sm"
                  placeholder={t("connDialog.usernamePlaceholder")}
                  autoComplete="off"
                  isDisabled={isDisabled}
                  value={connection.username}
                  onChange={(username) => onChange({ ...connection, username })}
                />
                <InputGroup label={t("connDialog.password")} size="sm" isDisabled={isDisabled}>
                  <TextInput
                    type={showPassword ? "text" : "password"}
                    label={t("connDialog.password")}
                    isLabelHidden
                    size="sm"
                    width="100%"
                    placeholder={t("connDialog.passwordPlaceholder")}
                    autoComplete="off"
                    isDisabled={isDisabled}
                    value={connection.password}
                    onChange={(password) => onChange({ ...connection, password })}
                  />
                  <Button
                    label={showPassword ? t("connDialog.hidePassword") : t("connDialog.showPassword")}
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
                    tooltip={showPassword ? t("connDialog.hidePassword") : t("connDialog.showPassword")}
                    onClick={() => setShowPassword((prev) => !prev)}
                  />
                </InputGroup>
              </div>
            ) : null}

            {authType === "cert" ? (
              <div className="connection-cert-fields">
                <CertFieldWithInspector
                  label={t("connDialog.caCertPath")}
                  placeholder={t("connDialog.caCertPlaceholder")}
                  value={connection.caCertPath}
                  brokerHost={brokerHost}
                  checkHostname
                  isDisabled={isDisabled}
                  onChange={(caCertPath) => onChange({ ...connection, caCertPath })}
                />
                <CertFieldWithInspector
                  label={t("connDialog.clientCertPath")}
                  placeholder={t("connDialog.clientCertPlaceholder")}
                  value={connection.clientCertPath}
                  brokerHost={brokerHost}
                  checkHostname={false}
                  isDisabled={isDisabled}
                  onChange={(clientCertPath) => onChange({ ...connection, clientCertPath })}
                />
                <CertFieldWithInspector
                  label={t("connDialog.clientKeyPath")}
                  placeholder={t("connDialog.clientKeyPlaceholder")}
                  value={connection.clientKeyPath}
                  brokerHost={brokerHost}
                  checkHostname={false}
                  isDisabled={isDisabled}
                  onChange={(clientKeyPath) => onChange({ ...connection, clientKeyPath })}
                />
              </div>
            ) : null}

            {isTlsTransport || authType === "cert" ? (
              <div className="tls-insecure-box">
                <Switch
                  label={t("connDialog.tlsInsecureSkipVerify")}
                  size="sm"
                  labelSpacing="spread"
                  labelPosition="start"
                  width="100%"
                  value={Boolean(connection.tlsInsecureSkipVerify)}
                  isDisabled={isDisabled}
                  onChange={(tlsInsecureSkipVerify) =>
                    onChange({ ...connection, tlsInsecureSkipVerify })
                  }
                />
                {connection.tlsInsecureSkipVerify ? (
                  <p className="tls-insecure-warning">
                    <ShieldAlert size={12} strokeWidth={1.9} aria-hidden="true" />
                    <span>{t("connDialog.tlsInsecureWarning")}</span>
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </Collapsible>
      </div>

      {isWsTransport ? (
        <div className="connection-collapsible-section">
          <Collapsible
            defaultIsOpen={wsHeaders.length > 0}
            trigger={
              <div className="connection-collapsible-trigger">
                <span className="connection-section-label">{t("connDialog.wsHeaders")}</span>
                <span className="connection-collapsible-summary">{wsHeaders.length}</span>
              </div>
            }
          >
            <div className="connection-collapsible-body">
              <p className="connection-ws-desc">{t("connDialog.wsHeadersDesc")}</p>
              <KeyValueListEditor
                rows={wsHeaders}
                keyPlaceholder={t("connDialog.wsHeaderNamePlaceholder")}
                valuePlaceholder={t("connDialog.wsHeaderValuePlaceholder")}
                addLabel={t("connDialog.addWsHeader")}
                removeLabel={t("props.removeProp")}
                isDisabled={isDisabled}
                onChange={(next) => onChange({ ...connection, wsHeaders: next })}
              />
            </div>
          </Collapsible>
        </div>
      ) : null}

      <div className="connection-collapsible-section">
        <Collapsible
          defaultIsOpen={false}
          trigger={
            <div className="connection-collapsible-trigger">
              <span className="connection-section-label">{t("connDialog.advanced")}</span>
              <span className="connection-collapsible-summary">{advancedSummary}</span>
            </div>
          }
        >
          <div className="connection-collapsible-body">
            <Selector
              label={t("connDialog.protocolVersion")}
              size="sm"
              options={protocolVersions}
              value={connection.protocolVersion}
              onChange={(protocolVersion) => onChange({ ...connection, protocolVersion })}
              isDisabled={isDisabled}
            />

            <NumberInput
              label={t("connDialog.connectTimeout")}
              size="sm"
              min={1}
              max={300}
              isIntegerOnly
              units={t("connDialog.unitSeconds")}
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
              units={t("connDialog.unitSeconds")}
              isDisabled={isDisabled}
              value={connection.keepAlive}
              onChange={(keepAlive) => onChange({ ...connection, keepAlive })}
            />

            <div className="connection-reconnect-switch">
              <Switch
                label={t("connDialog.autoReconnect")}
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
              label={t("connDialog.reconnectPeriod")}
              size="sm"
              min={1}
              max={3600}
              isIntegerOnly
              units={t("connDialog.unitSeconds")}
              isDisabled={isDisabled || !connection.autoReconnect}
              value={connection.reconnectPeriod || 4}
              onChange={(reconnectPeriod) => onChange({ ...connection, reconnectPeriod })}
            />

            <div className="connection-reconnect-switch">
              <Switch
                label={
                  connection.protocolVersion === "5.0"
                    ? t("connDialog.cleanStart")
                    : t("connDialog.cleanSession")
                }
                size="sm"
                labelSpacing="spread"
                labelPosition="start"
                width="100%"
                value={connection.cleanStart}
                isDisabled={isDisabled}
                onChange={(cleanStart) => onChange({ ...connection, cleanStart })}
              />
            </div>

            {connection.protocolVersion === "5.0" ? (
              <>
                <NumberInput
                  label={t("connDialog.sessionExpiry")}
                  description={t("connDialog.sessionExpiryHint")}
                  size="sm"
                  min={0}
                  max={4294967295}
                  isIntegerOnly
                  units={t("connDialog.unitSeconds")}
                  isDisabled={isDisabled}
                  value={connection.sessionExpiryInterval}
                  onChange={(sessionExpiryInterval) =>
                    onChange({ ...connection, sessionExpiryInterval })
                  }
                />

                <NumberInput
                  label={t("connDialog.receiveMaximum")}
                  description={t("connDialog.receiveMaximumPlaceholder")}
                  size="sm"
                  min={0}
                  max={65535}
                  isIntegerOnly
                  isDisabled={isDisabled}
                  value={connection.receiveMaximum ?? 0}
                  onChange={(receiveMaximum) =>
                    onChange({ ...connection, receiveMaximum })
                  }
                />

                <div className="conn-kv-block">
                  <span className="conn-kv-label">{t("connDialog.connectUserProps")}</span>
                  <KeyValueListEditor
                    rows={connectUserProps}
                    keyPlaceholder={t("props.keyPlaceholder")}
                    valuePlaceholder={t("props.valuePlaceholder")}
                    addLabel={t("connDialog.addConnectProp")}
                    removeLabel={t("props.removeProp")}
                    isDisabled={isDisabled}
                    onChange={(next) => onChange({ ...connection, connectUserProperties: next })}
                  />
                </div>
              </>
            ) : null}
          </div>
        </Collapsible>
      </div>

      <div className="connection-collapsible-section">
        <Collapsible
          defaultIsOpen={false}
          trigger={
            <div className="connection-collapsible-trigger">
              <span className="connection-section-label">{t("connDialog.lwtSection")}</span>
              <span className="connection-collapsible-summary">
                {connection.willEnabled
                  ? connection.willTopic.trim()
                    ? t("connDialog.lwtEnabled", { topic: connection.willTopic.trim() })
                    : t("connDialog.lwtEnabledUnnamed")
                  : t("connDialog.lwtDisabled")}
              </span>
            </div>
          }
        >
          <div className="connection-collapsible-body">
            <div className="connection-reconnect-switch">
              <Switch
                label={t("connDialog.lwtEnableSwitch")}
                size="sm"
                labelSpacing="spread"
                labelPosition="start"
                width="100%"
                value={connection.willEnabled}
                isDisabled={isDisabled}
                onChange={(willEnabled) => onChange({ ...connection, willEnabled })}
              />
            </div>

            {connection.willEnabled ? (
              <>
                <TextInput
                  label={t("connDialog.lwtTopic")}
                  size="sm"
                  isRequired
                  placeholder={t("connDialog.lwtTopicPlaceholder")}
                  autoComplete="off"
                  isDisabled={isDisabled}
                  value={connection.willTopic}
                  onChange={(willTopic) => onChange({ ...connection, willTopic })}
                />

                <div
                  className={`connection-lwt-row${
                    connection.protocolVersion === "5.0" ? " is-mqtt5" : ""
                  }`}
                >
                  <Selector
                    label={t("connDialog.lwtQos")}
                    size="sm"
                    options={lwtQosOptions}
                    value={String(connection.willQos)}
                    isDisabled={isDisabled}
                    onChange={(val) => {
                      const q = Number(val);
                      if (q === 0 || q === 1 || q === 2) {
                        onChange({ ...connection, willQos: q });
                      }
                    }}
                  />

                  {connection.protocolVersion === "5.0" ? (
                    <NumberInput
                      label={t("connDialog.lwtDelay")}
                      size="sm"
                      min={0}
                      max={4294967295}
                      isIntegerOnly
                      units={t("connDialog.unitSeconds")}
                      isDisabled={isDisabled}
                      value={connection.willDelayInterval}
                      onChange={(willDelayInterval) =>
                        onChange({ ...connection, willDelayInterval })
                      }
                    />
                  ) : null}

                  <div className="connection-lwt-retain">
                    <Switch
                      label={t("connDialog.lwtRetain")}
                      size="sm"
                      value={connection.willRetained}
                      isDisabled={isDisabled}
                      onChange={(willRetained) => onChange({ ...connection, willRetained })}
                    />
                  </div>
                </div>

                <TextArea
                  label={t("connDialog.lwtPayload")}
                  size="sm"
                  rows={2}
                  placeholder={t("connDialog.lwtPayloadPlaceholder")}
                  autoComplete="off"
                  isDisabled={isDisabled}
                  value={connection.willPayload}
                  onChange={(willPayload) => onChange({ ...connection, willPayload })}
                />
              </>
            ) : null}
          </div>
        </Collapsible>
      </div>

      <TextArea
        label={t("connDialog.notes")}
        size="sm"
        rows={2}
        placeholder={t("connDialog.notesPlaceholder")}
        autoComplete="off"
        isDisabled={isDisabled}
        value={connection.notes}
        onChange={(notes) => onChange({ ...connection, notes })}
      />
    </>
  );
}

function KeyValueListEditor({
  rows,
  keyPlaceholder,
  valuePlaceholder,
  addLabel,
  removeLabel,
  isDisabled,
  onChange,
}: {
  rows: UserProperty[];
  keyPlaceholder: string;
  valuePlaceholder: string;
  addLabel: string;
  removeLabel: string;
  isDisabled: boolean;
  onChange: (rows: UserProperty[]) => void;
}) {
  return (
    <div className="conn-kv-list">
      {rows.map((row, idx) => (
        <div key={idx} className="conn-kv-row">
          <TextInput
            label={keyPlaceholder}
            isLabelHidden
            size="sm"
            placeholder={keyPlaceholder}
            autoComplete="off"
            isDisabled={isDisabled}
            value={row.key}
            onChange={(key) => {
              const next = rows.map((item, i) => (i === idx ? { ...item, key } : item));
              onChange(next);
            }}
          />
          <TextInput
            label={valuePlaceholder}
            isLabelHidden
            size="sm"
            placeholder={valuePlaceholder}
            autoComplete="off"
            isDisabled={isDisabled}
            value={row.value}
            onChange={(value) => {
              const next = rows.map((item, i) => (i === idx ? { ...item, value } : item));
              onChange(next);
            }}
          />
          <Button
            label={removeLabel}
            icon={<Trash2 size={12} strokeWidth={1.7} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isIconOnly
            isDisabled={isDisabled}
            onClick={() => onChange(rows.filter((_, i) => i !== idx))}
          />
        </div>
      ))}
      <div className="conn-kv-add">
        <Button
          label={addLabel}
          icon={<Plus size={12} strokeWidth={1.9} aria-hidden="true" />}
          variant="secondary"
          size="sm"
          isDisabled={isDisabled}
          onClick={() => onChange([...rows, { key: "", value: "" }])}
        />
      </div>
    </div>
  );
}

function CertFieldWithInspector({
  label,
  placeholder,
  value,
  brokerHost,
  checkHostname,
  isDisabled,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  brokerHost: string;
  checkHostname: boolean;
  isDisabled: boolean;
  onChange: (nextPath: string) => void;
}) {
  const { t } = useI18n();
  const [inspecting, setInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState<CertInspectResult | null>(null);

  useEffect(() => {
    const trimmed = value.trim();
    if (!trimmed || !isMyGo()) {
      setInspectResult(null);
      setInspecting(false);
      return;
    }

    let cancelled = false;
    setInspecting(true);
    const timer = window.setTimeout(() => {
      void System.inspectCertificate(trimmed, checkHostname ? brokerHost.trim() : "")
        .then((res) => {
          if (!cancelled) {
            setInspectResult(res);
            setInspecting(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setInspectResult(null);
            setInspecting(false);
          }
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [value, brokerHost, checkHostname]);

  async function handleBrowse() {
    if (!isMyGo() || isDisabled) return;
    try {
      const picked = await System.pickCertificateFile(label);
      if (picked) {
        onChange(picked);
      }
    } catch {
      // Ignore canceled picker or native dialog errors.
    }
  }

  return (
    <div className="cert-field-group">
      <InputGroup label={label} size="sm" isDisabled={isDisabled}>
        <TextInput
          label={label}
          isLabelHidden
          size="sm"
          width="100%"
          placeholder={placeholder}
          autoComplete="off"
          isDisabled={isDisabled}
          value={value}
          onChange={onChange}
        />
        <Button
          label={t("connDialog.browseFile")}
          icon={<FolderOpen size={13} strokeWidth={1.75} aria-hidden="true" />}
          variant="secondary"
          size="sm"
          isDisabled={isDisabled || !isMyGo()}
          onClick={() => void handleBrowse()}
        />
      </InputGroup>

      {inspecting ? (
        <div className="cert-inspect-card is-loading">{t("connDialog.certInspecting")}</div>
      ) : inspectResult && inspectResult.kind !== "empty" ? (
        <div className="cert-inspect-card">
          {inspectResult.kind === "invalid" ? (
            <div className="cert-inspect-error">
              <AlertCircle size={12} strokeWidth={2} aria-hidden="true" />
              <span>{inspectResult.error}</span>
            </div>
          ) : inspectResult.kind === "private_key" ? (
            <div className="cert-inspect-badges">
              <Badge variant="success" label={t("connDialog.certPrivateKey")} />
            </div>
          ) : (
            <>
              <div className="cert-inspect-badges">
                {inspectResult.isExpired ? (
                  <Badge variant="error" label={t("connDialog.certExpired")} />
                ) : inspectResult.isNotYetValid ? (
                  <Badge variant="warning" label={t("connDialog.certNotYetValid")} />
                ) : (inspectResult.daysRemaining ?? 0) <= 30 ? (
                  <Badge
                    variant="warning"
                    label={t("connDialog.certExpiringSoon", {
                      days: inspectResult.daysRemaining ?? 0,
                    })}
                  />
                ) : (
                  <Badge
                    variant="success"
                    label={t("connDialog.certValidDays", {
                      days: inspectResult.daysRemaining ?? 0,
                    })}
                  />
                )}

                {inspectResult.selfSigned ? (
                  <Badge variant="neutral" label={t("connDialog.certSelfSigned")} />
                ) : null}

                {checkHostname && inspectResult.hostnameChecked && inspectResult.hostnameMatch !== undefined ? (
                  <Badge
                    variant={inspectResult.hostnameMatch ? "success" : "warning"}
                    label={
                      inspectResult.hostnameMatch
                        ? t("connDialog.certHostMatch", { host: inspectResult.hostnameChecked })
                        : t("connDialog.certHostMismatch", { host: inspectResult.hostnameChecked })
                    }
                  />
                ) : null}
              </div>

              <div className="cert-inspect-meta">
                {inspectResult.subject ? (
                  <div>
                    <span className="cert-inspect-k">{t("connDialog.certSubject")}:</span>{" "}
                    <span className="cert-inspect-v">{inspectResult.subject}</span>
                  </div>
                ) : null}
                {inspectResult.issuer && inspectResult.issuer !== inspectResult.subject ? (
                  <div>
                    <span className="cert-inspect-k">{t("connDialog.certIssuer")}:</span>{" "}
                    <span className="cert-inspect-v">{inspectResult.issuer}</span>
                  </div>
                ) : null}
                {inspectResult.notBefore && inspectResult.notAfter ? (
                  <div>
                    <span className="cert-inspect-k">{t("connDialog.certValidityWindow")}:</span>{" "}
                    <span className="cert-inspect-v">
                      {inspectResult.notBefore.slice(0, 10)} ~ {inspectResult.notAfter.slice(0, 10)}
                    </span>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
