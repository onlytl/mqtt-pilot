import type { MqttMessage } from "./types";

export interface TopicTreeNode {
  /** Cumulative topic path for this node (matches exact `msg.topic` for concrete topics). */
  path: string;
  /** Single segment label displayed at this tree level. */
  segment: string;
  /** Zero-based nesting level. */
  depth: number;
  children: TopicTreeNode[];
  /** Latest message published directly to this exact topic path, if any. */
  latestMessage: MqttMessage | null;
  /** Number of buffered messages directly on this topic path. */
  directCount: number;
  /** Total buffered messages on this topic and all descendant topics. */
  totalCount: number;
  /** Number of descendant concrete topics (nodes with `directCount > 0`). */
  subTopicCount: number;
  /** True when the latest message on this topic has `retained: true` and non-empty payload. */
  retained: boolean;
  /** True when any descendant node currently holds a retained message. */
  hasRetainedDescendant: boolean;
  /** Highest timestamp across this node and its descendants. */
  latestTimestampMs: number;
}

export interface TopicTreeResult {
  roots: TopicTreeNode[];
  nodeByPath: Map<string, TopicTreeNode>;
  totalTopics: number;
  totalMessages: number;
  retainedCount: number;
}

export interface FlatTopicTreeRow {
  node: TopicTreeNode;
  hasChildren: boolean;
  isExpanded: boolean;
}

interface MutableTopicNode {
  path: string;
  segment: string;
  depth: number;
  childrenMap: Map<string, MutableTopicNode>;
  latestMessage: MqttMessage | null;
  directCount: number;
}

/**
 * Splits an MQTT topic into progressive segments while preserving exact cumulative paths.
 */
export function splitTopicSegments(topic: string): Array<{ segment: string; path: string }> {
  if (!topic) return [];
  if (topic === "/") {
    return [{ segment: "/", path: "/" }];
  }

  const parts = topic.split("/");
  const result: Array<{ segment: string; path: string }> = [];

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? "";
    const path = i === 0 && part === "" ? "/" : parts.slice(0, i + 1).join("/");
    const segment = part === "" ? "/" : part;
    result.push({ segment, path });
  }

  return result;
}

function finalizeNode(mut: MutableTopicNode): TopicTreeNode {
  const children = Array.from(mut.childrenMap.values())
    .map(finalizeNode)
    .sort((a, b) =>
      a.segment.localeCompare(b.segment, undefined, { numeric: true, sensitivity: "base" }),
    );

  const directTimestamp = mut.latestMessage?.timestampMs ?? 0;
  let latestTimestampMs = directTimestamp;
  let totalCount = mut.directCount;
  let subTopicCount = 0;
  let hasRetainedDescendant = false;

  for (const child of children) {
    totalCount += child.totalCount;
    subTopicCount += (child.directCount > 0 ? 1 : 0) + child.subTopicCount;
    if (child.latestTimestampMs > latestTimestampMs) {
      latestTimestampMs = child.latestTimestampMs;
    }
    if (child.retained || child.hasRetainedDescendant) {
      hasRetainedDescendant = true;
    }
  }

  const retained = Boolean(mut.latestMessage?.retained && mut.latestMessage.payload.length > 0);

  return {
    path: mut.path,
    segment: mut.segment,
    depth: mut.depth,
    children,
    latestMessage: mut.latestMessage,
    directCount: mut.directCount,
    totalCount,
    subTopicCount,
    retained,
    hasRetainedDescendant,
    latestTimestampMs,
  };
}

function filterTreeNode(
  node: TopicTreeNode,
  queryLower: string,
  retainedOnly: boolean,
): TopicTreeNode | null {
  const filteredChildren: TopicTreeNode[] = [];
  for (const child of node.children) {
    const kept = filterTreeNode(child, queryLower, retainedOnly);
    if (kept) filteredChildren.push(kept);
  }

  const matchesQuery =
    !queryLower ||
    node.path.toLowerCase().includes(queryLower) ||
    node.segment.toLowerCase().includes(queryLower) ||
    (node.latestMessage?.payload.toLowerCase().includes(queryLower) ?? false);

  const selfMatches =
    node.directCount > 0 && matchesQuery && (!retainedOnly || node.retained);

  if (!selfMatches && filteredChildren.length === 0) {
    return null;
  }

  let totalCount = node.directCount;
  let subTopicCount = 0;
  let latestTimestampMs = node.latestMessage?.timestampMs ?? 0;
  let hasRetainedDescendant = false;

  for (const child of filteredChildren) {
    totalCount += child.totalCount;
    subTopicCount += (child.directCount > 0 ? 1 : 0) + child.subTopicCount;
    if (child.latestTimestampMs > latestTimestampMs) {
      latestTimestampMs = child.latestTimestampMs;
    }
    if (child.retained || child.hasRetainedDescendant) {
      hasRetainedDescendant = true;
    }
  }

  return {
    ...node,
    children: filteredChildren,
    totalCount,
    subTopicCount,
    hasRetainedDescendant,
    latestTimestampMs,
  };
}

/**
 * Aggregates buffered MQTT messages into a navigable hierarchical topic tree.
 */
export function buildTopicTree(
  messages: readonly MqttMessage[],
  options?: { filter?: string; retainedOnly?: boolean },
): TopicTreeResult {
  const rootMap = new Map<string, MutableTopicNode>();

  for (const msg of messages) {
    const segments = splitTopicSegments(msg.topic);
    if (segments.length === 0) continue;

    let currentMap = rootMap;
    let targetNode: MutableTopicNode | null = null;

    for (let depth = 0; depth < segments.length; depth += 1) {
      const item = segments[depth]!;
      let node = currentMap.get(item.path);
      if (!node) {
        node = {
          path: item.path,
          segment: item.segment,
          depth,
          childrenMap: new Map(),
          latestMessage: null,
          directCount: 0,
        };
        currentMap.set(item.path, node);
      }
      targetNode = node;
      currentMap = node.childrenMap;
    }

    if (targetNode) {
      targetNode.directCount += 1;
      if (
        !targetNode.latestMessage ||
        msg.timestampMs > targetNode.latestMessage.timestampMs
      ) {
        targetNode.latestMessage = msg;
      }
    }
  }

  let roots = Array.from(rootMap.values())
    .map(finalizeNode)
    .sort((a, b) =>
      a.segment.localeCompare(b.segment, undefined, { numeric: true, sensitivity: "base" }),
    );

  const queryLower = (options?.filter ?? "").trim().toLowerCase();
  const retainedOnly = Boolean(options?.retainedOnly);

  if (queryLower || retainedOnly) {
    const pruned: TopicTreeNode[] = [];
    for (const root of roots) {
      const kept = filterTreeNode(root, queryLower, retainedOnly);
      if (kept) pruned.push(kept);
    }
    roots = pruned;
  }

  const nodeByPath = new Map<string, TopicTreeNode>();
  let totalTopics = 0;
  let totalMessages = 0;
  let retainedCount = 0;

  const indexTree = (node: TopicTreeNode) => {
    nodeByPath.set(node.path, node);
    if (node.directCount > 0) {
      totalTopics += 1;
      totalMessages += node.directCount;
      if (node.retained) {
        retainedCount += 1;
      }
    }
    for (const child of node.children) {
      indexTree(child);
    }
  };

  for (const root of roots) {
    indexTree(root);
  }

  return {
    roots,
    nodeByPath,
    totalTopics,
    totalMessages,
    retainedCount,
  };
}

/**
 * Flattens visible topic tree rows respecting collapsed branch paths.
 */
export function flattenTopicTree(
  roots: readonly TopicTreeNode[],
  collapsedPaths: ReadonlySet<string>,
): FlatTopicTreeRow[] {
  const rows: FlatTopicTreeRow[] = [];

  const visit = (node: TopicTreeNode) => {
    const hasChildren = node.children.length > 0;
    const isExpanded = !collapsedPaths.has(node.path);
    rows.push({ node, hasChildren, isExpanded });
    if (hasChildren && isExpanded) {
      for (const child of node.children) {
        visit(child);
      }
    }
  };

  for (const root of roots) {
    visit(root);
  }

  return rows;
}

/** Collects all paths that have child nodes (used for Collapse All). */
export function collectBranchPaths(roots: readonly TopicTreeNode[]): string[] {
  const paths: string[] = [];
  const visit = (node: TopicTreeNode) => {
    if (node.children.length > 0) {
      paths.push(node.path);
      for (const child of node.children) {
        visit(child);
      }
    }
  };
  for (const root of roots) {
    visit(root);
  }
  return paths;
}

/** Returns newest-first message history for an exact topic path, capped at `limit`. */
export function resolveTopicHistory(
  messages: readonly MqttMessage[],
  topicPath: string,
  limit = 30,
): MqttMessage[] {
  const list: MqttMessage[] = [];
  for (const msg of messages) {
    if (msg.topic === topicPath) {
      list.push(msg);
      if (list.length >= limit) break;
    }
  }
  return list;
}
