import { renderPublishTemplateText, type PublishVariableContext } from "./publishVariables";
import type { MqttMessageProperties, MqttUserProperty } from "./types";

export function countActiveMqtt5Properties(props?: MqttMessageProperties | null): number {
  if (!props) return 0;
  let count = 0;
  if (props.payloadFormatIndicator === 0 || props.payloadFormatIndicator === 1) {
    count += 1;
  }
  if (props.contentType && props.contentType.trim() !== "") {
    count += 1;
  }
  if (typeof props.messageExpiryInterval === "number" && Number.isFinite(props.messageExpiryInterval) && props.messageExpiryInterval >= 0) {
    count += 1;
  }
  if (props.responseTopic && props.responseTopic.trim() !== "") {
    count += 1;
  }
  if (props.correlationData !== undefined && props.correlationData !== "") {
    count += 1;
  }
  if (typeof props.topicAlias === "number" && Number.isFinite(props.topicAlias) && props.topicAlias >= 1) {
    count += 1;
  }
  if (Array.isArray(props.userProperties)) {
    for (const item of props.userProperties) {
      if (item.key.trim() !== "") {
        count += 1;
      }
    }
  }
  return count;
}

export function normalizeMqtt5Properties(
  props?: MqttMessageProperties | null,
): MqttMessageProperties | undefined {
  if (!props) return undefined;
  const out: MqttMessageProperties = {};

  if (props.payloadFormatIndicator === 0 || props.payloadFormatIndicator === 1) {
    out.payloadFormatIndicator = props.payloadFormatIndicator;
  }
  if (props.contentType && props.contentType.trim() !== "") {
    out.contentType = props.contentType.trim();
  }
  if (
    typeof props.messageExpiryInterval === "number" &&
    Number.isFinite(props.messageExpiryInterval) &&
    props.messageExpiryInterval >= 0
  ) {
    out.messageExpiryInterval = Math.round(props.messageExpiryInterval);
  }
  if (props.responseTopic && props.responseTopic.trim() !== "") {
    out.responseTopic = props.responseTopic.trim();
  }
  if (props.correlationData !== undefined && props.correlationData !== "") {
    out.correlationData = props.correlationData;
  }
  if (
    typeof props.topicAlias === "number" &&
    Number.isFinite(props.topicAlias) &&
    props.topicAlias >= 1 &&
    props.topicAlias <= 65535
  ) {
    out.topicAlias = Math.round(props.topicAlias);
  }
  if (Array.isArray(props.userProperties) && props.userProperties.length > 0) {
    const cleaned: MqttUserProperty[] = [];
    for (const item of props.userProperties) {
      const key = item.key.trim();
      if (!key) continue;
      cleaned.push({ key, value: item.value ?? "" });
    }
    if (cleaned.length > 0) {
      out.userProperties = cleaned;
    }
  }

  return countActiveMqtt5Properties(out) > 0 ? out : undefined;
}

export function renderMqtt5PropertiesVariables(
  props: MqttMessageProperties | undefined,
  ctx: PublishVariableContext,
): MqttMessageProperties | undefined {
  const normalized = normalizeMqtt5Properties(props);
  if (!normalized) return undefined;

  const rendered: MqttMessageProperties = {};
  if (normalized.payloadFormatIndicator !== undefined) {
    rendered.payloadFormatIndicator = normalized.payloadFormatIndicator;
  }
  if (normalized.contentType !== undefined) {
    const val = renderPublishTemplateText(normalized.contentType, ctx).trim();
    if (val) rendered.contentType = val;
  }
  if (normalized.messageExpiryInterval !== undefined) {
    rendered.messageExpiryInterval = normalized.messageExpiryInterval;
  }
  if (normalized.topicAlias !== undefined) {
    rendered.topicAlias = normalized.topicAlias;
  }
  if (normalized.responseTopic !== undefined) {
    const val = renderPublishTemplateText(normalized.responseTopic, ctx).trim();
    if (val) rendered.responseTopic = val;
  }
  if (normalized.correlationData !== undefined) {
    const val = renderPublishTemplateText(normalized.correlationData, ctx);
    if (val) rendered.correlationData = val;
  }
  if (normalized.userProperties) {
    rendered.userProperties = normalized.userProperties.map((item) => ({
      key: item.key,
      value: renderPublishTemplateText(item.value, ctx),
    }));
  }

  return normalizeMqtt5Properties(rendered);
}
