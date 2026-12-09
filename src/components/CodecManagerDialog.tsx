import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Dialog } from "@astryxdesign/core/Dialog";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  Binary,
  Check,
  Copy,
  FileCode2,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  SAMPLE_PROTO_SCHEMA,
  decodeBinaryWithCodec,
  encodePublishPayload,
  getParsedProtoSchema,
  type PayloadCodecConfig,
  type ProtoSchemaDef,
  type TopicCodecBinding,
} from "../lib/codecs/codecRegistry";
import { parseProtoSchema } from "../lib/codecs/protobuf";
import { useI18n } from "../lib/i18n";
import {
  decodeBase64ToBytes,
  decodeHexToBytes,
  encodeBytesToBase64,
  encodeBytesToHex,
} from "../lib/mqttTopic";
import { useAppToast } from "../lib/toast";
import type { BinaryCodecKind } from "../lib/types";
import type { Connection } from "../mygo";

export type CodecDialogTab = "bindings" | "schemas" | "playground";

interface CodecManagerDialogProps {
  config: PayloadCodecConfig;
  connections: readonly Connection[];
  activeConnectionId?: number;
  initialTab?: CodecDialogTab;
  onChange: (next: PayloadCodecConfig) => void;
  onClose: () => void;
}

function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function codecLabel(codec: BinaryCodecKind): string {
  switch (codec) {
    case "protobuf":
      return "Protobuf";
    case "msgpack":
      return "MessagePack";
    case "cbor":
      return "CBOR";
    case "sparkplug_b":
      return "Sparkplug B";
  }
}

export function CodecManagerDialog({
  config,
  connections,
  activeConnectionId,
  initialTab = "bindings",
  onChange,
  onClose,
}: CodecManagerDialogProps) {
  const { t } = useI18n();
  const showToast = useAppToast();
  const protoFileInputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<CodecDialogTab>(initialTab);

  // Binding form state
  const [editingBindingId, setEditingBindingId] = useState<string | null>(null);
  const [bindingFormOpen, setBindingFormOpen] = useState(false);
  const [bName, setBName] = useState("");
  const [bConnId, setBConnId] = useState<string>(
    activeConnectionId ? String(activeConnectionId) : "all",
  );
  const [bTopicFilter, setBTopicFilter] = useState("");
  const [bCodec, setBCodec] = useState<BinaryCodecKind>("msgpack");
  const [bSchemaId, setBSchemaId] = useState<string>("");
  const [bMsgType, setBMsgType] = useState<string>("");

  // Schema form state
  const [editingSchemaId, setEditingSchemaId] = useState<string | null>(null);
  const [schemaFormOpen, setSchemaFormOpen] = useState(false);
  const [sName, setSName] = useState("");
  const [sContent, setSContent] = useState("");

  // Playground state
  const [pgDirection, setPgDirection] = useState<"decode" | "encode">("decode");
  const [pgCodec, setPgCodec] = useState<BinaryCodecKind>("msgpack");
  const [pgBinFormat, setPgBinFormat] = useState<"hex" | "base64">("hex");
  const [pgSchemaId, setPgSchemaId] = useState<string>(config.schemas[0]?.id ?? "");
  const [pgMsgType, setPgMsgType] = useState<string>("");
  const [pgInput, setPgInput] = useState("");
  const [pgOutput, setPgOutput] = useState("");
  const [pgError, setPgError] = useState("");
  const [pgCopied, setPgCopied] = useState(false);

  const codecOptions: { value: BinaryCodecKind; label: string }[] = useMemo(
    () => [
      { value: "msgpack", label: "MessagePack" },
      { value: "cbor", label: "CBOR" },
      { value: "protobuf", label: "Protobuf" },
      { value: "sparkplug_b", label: "Sparkplug B" },
    ],
    [],
  );

  const scopeOptions = useMemo(
    () => [
      { value: "all", label: t("codecs.bindingScopeAll") },
      ...connections.map((c) => ({ value: String(c.id), label: c.name })),
    ],
    [connections, t],
  );

  const schemaOptions = useMemo(
    () => config.schemas.map((s) => ({ value: s.id, label: s.name })),
    [config.schemas],
  );

  const schemaParsedMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getParsedProtoSchema>>();
    for (const s of config.schemas) {
      map.set(s.id, getParsedProtoSchema(s));
    }
    return map;
  }, [config.schemas]);

  const bMessageOptions = useMemo(() => {
    const parsed = bSchemaId ? schemaParsedMap.get(bSchemaId) : undefined;
    return (parsed?.messageNames ?? []).map((name) => ({ value: name, label: name }));
  }, [bSchemaId, schemaParsedMap]);

  const pgMessageOptions = useMemo(() => {
    const effectiveId = pgSchemaId || config.schemas[0]?.id || "";
    const parsed = effectiveId ? schemaParsedMap.get(effectiveId) : undefined;
    return (parsed?.messageNames ?? []).map((name) => ({ value: name, label: name }));
  }, [config.schemas, pgSchemaId, schemaParsedMap]);

  const liveSchemaParse = useMemo(() => parseProtoSchema(sContent), [sContent]);

  function openNewBinding() {
    setEditingBindingId(null);
    setBName("");
    setBConnId(activeConnectionId ? String(activeConnectionId) : "all");
    setBTopicFilter("");
    setBCodec("msgpack");
    const firstSchema = config.schemas[0];
    const firstParsed = firstSchema ? schemaParsedMap.get(firstSchema.id) : undefined;
    setBSchemaId(firstSchema?.id ?? "");
    setBMsgType(firstParsed?.messageNames[0] ?? "");
    setBindingFormOpen(true);
  }

  function openEditBinding(item: TopicCodecBinding) {
    setEditingBindingId(item.id);
    setBName(item.name);
    setBConnId(item.connectionId ? String(item.connectionId) : "all");
    setBTopicFilter(item.topicFilter);
    setBCodec(item.codec);
    const schemaId = item.protoSchemaId ?? config.schemas[0]?.id ?? "";
    const parsed = schemaId ? schemaParsedMap.get(schemaId) : undefined;
    setBSchemaId(schemaId);
    setBMsgType(item.protoMessageType ?? parsed?.messageNames[0] ?? "");
    setBindingFormOpen(true);
  }

  function handleSaveBinding() {
    const trimmedTopic = bTopicFilter.trim();
    if (!trimmedTopic || (bCodec === "protobuf" && (!bSchemaId || !bMsgType))) {
      showToast({ body: t("codecs.bindingMissingFields"), type: "error", uniqueID: "codec-b-err" });
      return;
    }

    const connIdNum = bConnId === "all" ? null : Number.parseInt(bConnId, 10) || null;
    const existing = editingBindingId
      ? config.bindings.find((b) => b.id === editingBindingId)
      : undefined;

    const nextBinding: TopicCodecBinding = {
      id: existing?.id ?? makeLocalId("bind"),
      name: bName.trim() || trimmedTopic,
      enabled: existing?.enabled ?? true,
      connectionId: connIdNum,
      topicFilter: trimmedTopic,
      codec: bCodec,
      ...(bCodec === "protobuf"
        ? { protoSchemaId: bSchemaId, protoMessageType: bMsgType }
        : {}),
    };

    const nextBindings = existing
      ? config.bindings.map((b) => (b.id === existing.id ? nextBinding : b))
      : [nextBinding, ...config.bindings];

    onChange({ ...config, bindings: nextBindings });
    setBindingFormOpen(false);
    setEditingBindingId(null);
    showToast({ body: t("codecs.bindingSavedToast"), uniqueID: "codec-b-ok" });
  }

  function handleAddSparkplugPreset() {
    const alreadyExists = config.bindings.some(
      (b) => b.connectionId === null && b.topicFilter === "spBv1.0/#" && b.codec === "sparkplug_b",
    );
    if (alreadyExists) {
      showToast({ body: t("codecs.presetSparkplugExists"), uniqueID: "codec-sp-exists" });
      return;
    }
    const preset: TopicCodecBinding = {
      id: makeLocalId("bind"),
      name: "Sparkplug B Default",
      enabled: true,
      connectionId: null,
      topicFilter: "spBv1.0/#",
      codec: "sparkplug_b",
    };
    onChange({ ...config, bindings: [preset, ...config.bindings] });
    showToast({ body: t("codecs.presetSparkplugAdded"), uniqueID: "codec-sp-ok" });
  }

  function handleToggleBinding(id: string, enabled: boolean) {
    onChange({
      ...config,
      bindings: config.bindings.map((b) => (b.id === id ? { ...b, enabled } : b)),
    });
  }

  function handleDeleteBinding(id: string) {
    onChange({
      ...config,
      bindings: config.bindings.filter((b) => b.id !== id),
    });
    showToast({ body: t("codecs.bindingDeletedToast"), uniqueID: "codec-b-del" });
  }

  function openNewSchema() {
    setEditingSchemaId(null);
    setSName("");
    setSContent("");
    setSchemaFormOpen(true);
  }

  function openEditSchema(item: ProtoSchemaDef) {
    setEditingSchemaId(item.id);
    setSName(item.name);
    setSContent(item.content);
    setSchemaFormOpen(true);
  }

  function handleImportProtoFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      if (!sName.trim()) {
        setSName(file.name);
      }
      setSContent(content);
      setSchemaFormOpen(true);
    };
    reader.readAsText(file);
  }

  function handleSaveSchema() {
    const trimmedName = sName.trim();
    const trimmedContent = sContent.trim();
    if (!trimmedName || !trimmedContent) {
      showToast({ body: t("codecs.schemaMissingFields"), type: "error", uniqueID: "codec-s-err" });
      return;
    }

    const existing = editingSchemaId
      ? config.schemas.find((s) => s.id === editingSchemaId)
      : undefined;

    const nextSchema: ProtoSchemaDef = {
      id: existing?.id ?? makeLocalId("proto"),
      name: trimmedName,
      content: sContent,
      updatedAtMs: Date.now(),
    };

    const nextSchemas = existing
      ? config.schemas.map((s) => (s.id === existing.id ? nextSchema : s))
      : [nextSchema, ...config.schemas];

    onChange({ ...config, schemas: nextSchemas });
    if (!pgSchemaId) setPgSchemaId(nextSchema.id);
    setSchemaFormOpen(false);
    setEditingSchemaId(null);
    showToast({ body: t("codecs.schemaSavedToast"), uniqueID: "codec-s-ok" });
  }

  function handleDeleteSchema(id: string) {
    onChange({
      schemas: config.schemas.filter((s) => s.id !== id),
      bindings: config.bindings.map((b) =>
        b.protoSchemaId === id
          ? { ...b, protoSchemaId: undefined, protoMessageType: undefined }
          : b,
      ),
    });
    if (pgSchemaId === id) setPgSchemaId("");
    showToast({ body: t("codecs.schemaDeletedToast"), uniqueID: "codec-s-del" });
  }

  function handleRunPlayground() {
    setPgError("");
    const effectiveSchemaId = pgSchemaId || config.schemas[0]?.id || "";
    const schema = config.schemas.find((s) => s.id === effectiveSchemaId);
    const effectiveMsgType =
      pgMsgType || (effectiveSchemaId ? schemaParsedMap.get(effectiveSchemaId)?.messageNames[0] : "") || "";

    try {
      if (pgDirection === "decode") {
        const bytes =
          pgBinFormat === "hex"
            ? decodeHexToBytes(pgInput)
            : decodeBase64ToBytes(pgInput.trim());
        const res = decodeBinaryWithCodec(bytes, pgCodec, {
          schema: pgCodec === "protobuf" ? schema : undefined,
          messageType: pgCodec === "protobuf" && effectiveMsgType ? effectiveMsgType : undefined,
        });
        if (res.codecError) {
          setPgError(res.codecError);
          setPgOutput("");
          return;
        }
        setPgOutput(res.text);
      } else {
        const encoded = encodePublishPayload(pgInput, pgCodec, {
          schema: pgCodec === "protobuf" ? schema : undefined,
          messageType: pgCodec === "protobuf" ? effectiveMsgType : undefined,
        });
        setPgOutput(
          pgBinFormat === "hex"
            ? encodeBytesToHex(encoded.bytes)
            : encodeBytesToBase64(encoded.bytes),
        );
      }
    } catch (err) {
      setPgError(err instanceof Error ? err.message : String(err));
      setPgOutput("");
    }
  }

  function handleCopyPlayground() {
    if (!pgOutput) return;
    void navigator.clipboard?.writeText(pgOutput).then(
      () => {
        setPgCopied(true);
        window.setTimeout(() => setPgCopied(false), 1400);
      },
      () => showToast({ body: t("common.clipboardError"), type: "error", uniqueID: "pg-copy-err" }),
    );
  }

  const connNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const c of connections) map.set(c.id, c.name);
    return map;
  }, [connections]);

  return (
    <Dialog
      isOpen
      aria-label={t("codecs.dialogTitle")}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="workspace-dialog codec-dialog-root"
      width={720}
      maxHeight="84dvh"
      padding={0}
    >
      <div className="codec-dialog-shell">
        <header className="codec-dialog-header">
          <div className="codec-dialog-title-wrap">
            <div className="codec-dialog-title-row">
              <Binary size={16} strokeWidth={1.8} aria-hidden="true" />
              <h2>{t("codecs.dialogTitle")}</h2>
            </div>
            <p className="codec-dialog-subtitle">{t("codecs.dialogSubtitle")}</p>
          </div>

          <Button
            label={t("common.close")}
            icon={<X size={14} strokeWidth={1.8} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            isIconOnly
            onClick={onClose}
          />
        </header>

        <div className="codec-dialog-tabs">
          <SegmentedControl
            label={t("codecs.dialogTitle")}
            size="sm"
            value={tab}
            onChange={(value) => {
              if (value === "bindings" || value === "schemas" || value === "playground") {
                setTab(value);
              }
            }}
          >
            <SegmentedControlItem
              value="bindings"
              label={t("codecs.tabBindings", { count: config.bindings.length })}
            />
            <SegmentedControlItem
              value="schemas"
              label={t("codecs.tabSchemas", { count: config.schemas.length })}
            />
            <SegmentedControlItem value="playground" label={t("codecs.tabPlayground")} />
          </SegmentedControl>
        </div>

        <Divider />

        <div className="codec-dialog-body">
          {tab === "bindings" ? (
            bindingFormOpen ? (
              <div className="codec-form-card">
                <div className="codec-form-header">
                  <h3>
                    {editingBindingId ? t("codecs.editBindingTitle") : t("codecs.newBindingTitle")}
                  </h3>
                  <div className="codec-form-actions">
                    <Button
                      label={t("common.cancel")}
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setBindingFormOpen(false);
                        setEditingBindingId(null);
                      }}
                    />
                    <Button
                      label={t("codecs.bindingSaveBtn")}
                      variant="primary"
                      size="sm"
                      onClick={handleSaveBinding}
                    />
                  </div>
                </div>

                <div className="codec-form-grid">
                  <TextInput
                    label={t("codecs.bindingName")}
                    size="sm"
                    width="100%"
                    placeholder={t("codecs.bindingNamePlaceholder")}
                    value={bName}
                    onChange={setBName}
                  />
                  <Selector
                    label={t("codecs.bindingScope")}
                    size="sm"
                    width="100%"
                    options={scopeOptions}
                    value={bConnId}
                    onChange={(v) => setBConnId(String(v))}
                  />
                  <TextInput
                    label={t("codecs.bindingTopic")}
                    size="sm"
                    width="100%"
                    placeholder={t("codecs.bindingTopicPlaceholder")}
                    value={bTopicFilter}
                    onChange={setBTopicFilter}
                  />
                  <Selector
                    label={t("codecs.bindingCodec")}
                    size="sm"
                    width="100%"
                    options={codecOptions}
                    value={bCodec}
                    onChange={(v) => {
                      if (
                        v === "protobuf" ||
                        v === "msgpack" ||
                        v === "cbor" ||
                        v === "sparkplug_b"
                      ) {
                        setBCodec(v);
                        if (v === "protobuf" && !bSchemaId && config.schemas[0]) {
                          const firstId = config.schemas[0].id;
                          setBSchemaId(firstId);
                          setBMsgType(schemaParsedMap.get(firstId)?.messageNames[0] ?? "");
                        }
                      }
                    }}
                  />

                  {bCodec === "protobuf" ? (
                    <>
                      <Selector
                        label={t("codecs.bindingSchema")}
                        size="sm"
                        width="100%"
                        options={schemaOptions}
                        value={bSchemaId}
                        onChange={(v) => {
                          const nextId = String(v);
                          setBSchemaId(nextId);
                          setBMsgType(schemaParsedMap.get(nextId)?.messageNames[0] ?? "");
                        }}
                      />
                      <Selector
                        label={t("codecs.bindingMessageType")}
                        size="sm"
                        width="100%"
                        options={bMessageOptions}
                        value={bMsgType}
                        onChange={(v) => setBMsgType(String(v))}
                      />
                    </>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="codec-tab-stack">
                <div className="codec-toolbar-row">
                  <Button
                    label={t("codecs.presetSparkplug")}
                    icon={<Sparkles size={13} strokeWidth={1.75} aria-hidden="true" />}
                    variant="secondary"
                    size="sm"
                    onClick={handleAddSparkplugPreset}
                  />
                  <Button
                    label={t("codecs.newBinding")}
                    icon={<Plus size={13} strokeWidth={1.9} aria-hidden="true" />}
                    variant="primary"
                    size="sm"
                    onClick={openNewBinding}
                  />
                </div>

                {config.bindings.length === 0 ? (
                  <EmptyState
                    isCompact
                    icon={<Binary size={24} strokeWidth={1.5} aria-hidden="true" />}
                    title={t("codecs.emptyBindingsTitle")}
                    description={t("codecs.emptyBindingsDesc")}
                  />
                ) : (
                  <div className="codec-list-card">
                    {config.bindings.map((item) => {
                      const schemaName = item.protoSchemaId
                        ? config.schemas.find((s) => s.id === item.protoSchemaId)?.name
                        : undefined;
                      const scopeLabel =
                        item.connectionId && connNameMap.get(item.connectionId)
                          ? connNameMap.get(item.connectionId)!
                          : t("codecs.scopeGlobalBadge");

                      return (
                        <div key={item.id} className="codec-list-item">
                          <div className="codec-list-item-main">
                            <div className="codec-list-item-top">
                              <Switch
                                label={item.name}
                                isLabelHidden
                                size="sm"
                                value={item.enabled}
                                onChange={(checked) => handleToggleBinding(item.id, checked)}
                              />
                              <span className="codec-list-item-name">{item.name}</span>
                              <Badge variant="info" label={codecLabel(item.codec)} />
                              <Badge variant="neutral" label={scopeLabel} />
                            </div>
                            <div className="codec-list-item-meta">
                              <code>{item.topicFilter}</code>
                              {item.codec === "protobuf" && schemaName ? (
                                <span>
                                  {schemaName}
                                  {item.protoMessageType ? ` · ${item.protoMessageType}` : ""}
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div className="codec-list-item-actions">
                            <Button
                              label={t("codecs.editBindingTitle")}
                              icon={<Pencil size={12} strokeWidth={1.75} aria-hidden="true" />}
                              variant="ghost"
                              size="sm"
                              isIconOnly
                              onClick={() => openEditBinding(item)}
                            />
                            <Button
                              label={t("common.delete")}
                              icon={<Trash2 size={12} strokeWidth={1.75} aria-hidden="true" />}
                              variant="ghost"
                              size="sm"
                              isIconOnly
                              onClick={() => handleDeleteBinding(item.id)}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : null}

          {tab === "schemas" ? (
            schemaFormOpen ? (
              <div className="codec-form-card">
                <div className="codec-form-header">
                  <h3>{editingSchemaId ? t("codecs.editSchemaTitle") : t("codecs.newSchemaTitle")}</h3>
                  <div className="codec-form-actions">
                    <Button
                      label={t("codecs.insertSampleBtn")}
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        if (!sName.trim()) setSName("telemetry.proto");
                        setSContent(SAMPLE_PROTO_SCHEMA);
                      }}
                    />
                    <Button
                      label={t("common.cancel")}
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSchemaFormOpen(false);
                        setEditingSchemaId(null);
                      }}
                    />
                    <Button
                      label={t("codecs.schemaSaveBtn")}
                      variant="primary"
                      size="sm"
                      onClick={handleSaveSchema}
                    />
                  </div>
                </div>

                <div className="codec-schema-editor-stack">
                  <TextInput
                    label={t("codecs.schemaName")}
                    size="sm"
                    width="100%"
                    placeholder={t("codecs.schemaNamePlaceholder")}
                    value={sName}
                    onChange={setSName}
                  />

                  <label className="codec-textarea-label">
                    <span>{t("codecs.schemaContent")}</span>
                    <textarea
                      className="codec-mono-textarea"
                      rows={10}
                      spellCheck={false}
                      placeholder={t("codecs.schemaContentPlaceholder")}
                      value={sContent}
                      onChange={(e) => setSContent(e.target.value)}
                    />
                  </label>

                  {sContent.trim() ? (
                    <div
                      className={`codec-parse-banner${
                        liveSchemaParse.errors.length > 0 ? " is-error" : " is-ok"
                      }`}
                    >
                      {liveSchemaParse.errors.length > 0
                        ? t("codecs.schemaParseErr", {
                            error: liveSchemaParse.errors.join("; "),
                          })
                        : t("codecs.schemaParseOk", {
                            count: liveSchemaParse.messageNames.length,
                            messages: liveSchemaParse.messageNames.slice(0, 6).join(", "),
                          })}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="codec-tab-stack">
                <input
                  ref={protoFileInputRef}
                  type="file"
                  accept=".proto,.txt"
                  className="visually-hidden-file-input"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      handleImportProtoFile(file);
                      e.target.value = "";
                    }
                  }}
                />
                <div className="codec-toolbar-row">
                  <Button
                    label={t("codecs.importProtoBtn")}
                    icon={<Upload size={13} strokeWidth={1.75} aria-hidden="true" />}
                    variant="secondary"
                    size="sm"
                    onClick={() => protoFileInputRef.current?.click()}
                  />
                  <Button
                    label={t("codecs.newSchemaBtn")}
                    icon={<Plus size={13} strokeWidth={1.9} aria-hidden="true" />}
                    variant="primary"
                    size="sm"
                    onClick={openNewSchema}
                  />
                </div>

                {config.schemas.length === 0 ? (
                  <EmptyState
                    isCompact
                    icon={<FileCode2 size={24} strokeWidth={1.5} aria-hidden="true" />}
                    title={t("codecs.emptySchemasTitle")}
                    description={t("codecs.emptySchemasDesc")}
                  />
                ) : (
                  <div className="codec-list-card">
                    {config.schemas.map((schema) => {
                      const parsed = schemaParsedMap.get(schema.id);
                      const msgCount = parsed?.messageNames.length ?? 0;
                      return (
                        <div key={schema.id} className="codec-list-item">
                          <div className="codec-list-item-main">
                            <div className="codec-list-item-top">
                              <FileCode2 size={13} strokeWidth={1.75} aria-hidden="true" />
                              <span className="codec-list-item-name">{schema.name}</span>
                              <Badge
                                variant={msgCount > 0 ? "success" : "warning"}
                                label={t("codecs.schemaMessageCount", { count: msgCount })}
                              />
                            </div>
                            {parsed && parsed.messageNames.length > 0 ? (
                              <div className="codec-list-item-meta">
                                <span>{parsed.messageNames.slice(0, 6).join(", ")}</span>
                              </div>
                            ) : null}
                          </div>

                          <div className="codec-list-item-actions">
                            <Button
                              label={t("codecs.editSchemaTitle")}
                              icon={<Pencil size={12} strokeWidth={1.75} aria-hidden="true" />}
                              variant="ghost"
                              size="sm"
                              isIconOnly
                              onClick={() => openEditSchema(schema)}
                            />
                            <Button
                              label={t("common.delete")}
                              icon={<Trash2 size={12} strokeWidth={1.75} aria-hidden="true" />}
                              variant="ghost"
                              size="sm"
                              isIconOnly
                              onClick={() => handleDeleteSchema(schema.id)}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : null}

          {tab === "playground" ? (
            <div className="codec-tab-stack">
              <div className="codec-playground-controls">
                <SegmentedControl
                  label={t("codecs.playgroundDirection")}
                  size="sm"
                  value={pgDirection}
                  onChange={(v) => {
                    if (v === "decode" || v === "encode") {
                      setPgDirection(v);
                      setPgError("");
                    }
                  }}
                >
                  <SegmentedControlItem value="decode" label={t("codecs.playgroundDecode")} />
                  <SegmentedControlItem value="encode" label={t("codecs.playgroundEncode")} />
                </SegmentedControl>

                <Selector
                  label={t("codecs.playgroundCodec")}
                  isLabelHidden
                  size="sm"
                  width={140}
                  options={codecOptions}
                  value={pgCodec}
                  onChange={(v) => {
                    if (
                      v === "protobuf" ||
                      v === "msgpack" ||
                      v === "cbor" ||
                      v === "sparkplug_b"
                    ) {
                      setPgCodec(v);
                      setPgError("");
                    }
                  }}
                />

                <Selector
                  label={
                    pgDirection === "decode"
                      ? t("codecs.playgroundInputFormat")
                      : t("codecs.playgroundOutputFormat")
                  }
                  isLabelHidden
                  size="sm"
                  width={106}
                  options={[
                    { value: "hex", label: "Hex" },
                    { value: "base64", label: "Base64" },
                  ]}
                  value={pgBinFormat}
                  onChange={(v) => {
                    if (v === "hex" || v === "base64") setPgBinFormat(v);
                  }}
                />

                <Button
                  label={t("codecs.playgroundRunBtn")}
                  icon={<Play size={12} strokeWidth={2} aria-hidden="true" />}
                  variant="primary"
                  size="sm"
                  onClick={handleRunPlayground}
                />
              </div>

              {pgCodec === "protobuf" && config.schemas.length > 0 ? (
                <div className="codec-playground-proto-row">
                  <Selector
                    label={t("codecs.bindingSchema")}
                    size="sm"
                    width="100%"
                    options={schemaOptions}
                    value={pgSchemaId || config.schemas[0]?.id || ""}
                    onChange={(v) => {
                      const nextId = String(v);
                      setPgSchemaId(nextId);
                      setPgMsgType(schemaParsedMap.get(nextId)?.messageNames[0] ?? "");
                    }}
                  />
                  <Selector
                    label={t("codecs.bindingMessageType")}
                    size="sm"
                    width="100%"
                    options={pgMessageOptions}
                    value={pgMsgType || pgMessageOptions[0]?.value || ""}
                    onChange={(v) => setPgMsgType(String(v))}
                  />
                </div>
              ) : null}

              <label className="codec-textarea-label">
                <span>{t("codecs.playgroundInputLabel")}</span>
                <textarea
                  className="codec-mono-textarea"
                  rows={5}
                  spellCheck={false}
                  placeholder={
                    pgDirection === "decode"
                      ? t("codecs.playgroundDecodePlaceholder")
                      : t("codecs.playgroundEncodePlaceholder")
                  }
                  value={pgInput}
                  onChange={(e) => setPgInput(e.target.value)}
                />
              </label>

              {pgError ? <div className="codec-parse-banner is-error">{pgError}</div> : null}

              <div className="codec-output-wrap">
                <div className="codec-output-header">
                  <span>{t("codecs.playgroundOutputLabel")}</span>
                  <Button
                    label={pgCopied ? t("common.copiedItem", { label: "" }) : t("codecs.playgroundCopyBtn")}
                    icon={
                      pgCopied ? (
                        <Check size={12} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Copy size={12} strokeWidth={1.75} aria-hidden="true" />
                      )
                    }
                    variant="ghost"
                    size="sm"
                    isDisabled={!pgOutput}
                    onClick={handleCopyPlayground}
                  />
                </div>
                <textarea
                  className="codec-mono-textarea"
                  rows={6}
                  readOnly
                  value={pgOutput}
                />
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

export default CodecManagerDialog;
