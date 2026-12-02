import { Button } from "@astryxdesign/core/Button";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import { Braces, Eraser, Send } from "lucide-react";
import { formatJsonPayload } from "../lib/mqttTopic";
import type { PublishPayloadFormat } from "../lib/types";
import { JsonPayloadEditor } from "./JsonPayloadEditor";

interface PublishPanelProps {
  topic: string;
  payload: string;
  qos: 0 | 1 | 2;
  retained: boolean;
  format: PublishPayloadFormat;
  disabled?: boolean;
  onTopicChange: (topic: string) => void;
  onPayloadChange: (payload: string) => void;
  onQosChange: (qos: 0 | 1 | 2) => void;
  onRetainedChange: (retained: boolean) => void;
  onFormatChange: (format: PublishPayloadFormat) => void;
  onClear: () => void;
  onPublish: () => void;
}

const qosOptions = [
  { value: "0", label: "QoS 0" },
  { value: "1", label: "QoS 1" },
  { value: "2", label: "QoS 2" },
];

export function PublishPanel({
  topic,
  payload,
  qos,
  retained,
  format,
  disabled = false,
  onTopicChange,
  onPayloadChange,
  onQosChange,
  onRetainedChange,
  onFormatChange,
  onClear,
  onPublish,
}: PublishPanelProps) {
  const showToast = useToast();
  const canPublish = !disabled && topic.trim().length > 0;
  const canClear = !disabled && (topic.trim().length > 0 || payload.length > 0);

  function handleFormatJson() {
    const result = formatJsonPayload(payload);
    if (!result.valid) {
      showToast({
        body: "当前内容不是有效的 JSON，无法格式化。",
        type: "error",
        uniqueID: "publish-json-invalid",
      });
      return;
    }
    onPayloadChange(result.formatted);
  }

  return (
    <section className="publish-panel" aria-label="主题发布消息区">
      <div className="publish-header">
        <span className="publish-title">主题发布消息</span>
        <Button
          label="清空"
          icon={<Eraser size={13} strokeWidth={1.7} aria-hidden="true" />}
          variant="ghost"
          size="sm"
          isDisabled={!canClear}
          onClick={onClear}
        />
      </div>

      <div className="publish-fields">
        <div className="publish-field-row">
          <span className="publish-row-label">主题：</span>
          <div className="publish-topic-field">
            <TextInput
              label="主题"
              isLabelHidden
              size="sm"
              hasClear
              placeholder="输入发布主题，例如 factory/line-a/cmd"
              autoComplete="off"
              value={topic}
              isDisabled={disabled}
              onChange={onTopicChange}
              onEnter={() => {
                if (canPublish) onPublish();
              }}
            />
          </div>
        </div>

        <div className="publish-field-row">
          <span className="publish-row-label">配置：</span>
          <div className="publish-controls">
            <Selector
              label="服务质量"
              isLabelHidden
              size="sm"
              width={90}
              placement="above"
              options={qosOptions}
              value={String(qos)}
              isDisabled={disabled}
              onChange={(value) => {
                const numeric = Number(value);
                if (numeric === 0 || numeric === 1 || numeric === 2) {
                  onQosChange(numeric);
                }
              }}
            />

            <div className="publish-retain-switch">
              <Switch
                label="Retain"
                size="sm"
                value={retained}
                isDisabled={disabled}
                onChange={onRetainedChange}
              />
            </div>

            <SegmentedControl
              label="发布内容格式"
              size="sm"
              value={format}
              isDisabled={disabled}
              onChange={(value) => {
                if (value === "json" || value === "plaintext") {
                  onFormatChange(value);
                }
              }}
            >
              <SegmentedControlItem value="json" label="JSON" />
              <SegmentedControlItem value="plaintext" label="Plaintext" />
            </SegmentedControl>

            {format === "json" ? (
              <Tooltip content="格式化 JSON" placement="above">
                <Button
                  label="格式化 JSON"
                  icon={<Braces size={14} strokeWidth={1.7} aria-hidden="true" />}
                  variant="ghost"
                  size="sm"
                  isIconOnly
                  isDisabled={disabled}
                  onClick={handleFormatJson}
                />
              </Tooltip>
            ) : null}
          </div>
        </div>
      </div>

      <div className="publish-editor-area">
        {format === "json" ? (
          <JsonPayloadEditor
            value={payload}
            onChange={onPayloadChange}
            onSubmit={canPublish ? onPublish : undefined}
            readOnly={disabled}
          />
        ) : (
          <textarea
            className="plaintext-publish-editor"
            aria-label="Plaintext payload"
            placeholder="输入纯文本消息内容，Ctrl/Cmd + Enter 快速发布…"
            value={payload}
            disabled={disabled}
            onChange={(event) => onPayloadChange(event.target.value)}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && canPublish) {
                event.preventDefault();
                onPublish();
              }
            }}
          />
        )}
      </div>

      <div className="publish-footer">
        <span className="publish-shortcut-hint">Ctrl + Enter 发布</span>
        <Button
          label="发布"
          icon={<Send size={13} strokeWidth={1.75} aria-hidden="true" />}
          variant="primary"
          size="sm"
          isDisabled={!canPublish}
          onClick={onPublish}
        />
      </div>
    </section>
  );
}
