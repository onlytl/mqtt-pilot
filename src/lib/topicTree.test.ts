import { describe, expect, it } from "bun:test";
import {
  buildTopicTree,
  collectBranchPaths,
  flattenTopicTree,
  resolveTopicHistory,
  splitTopicSegments,
} from "./topicTree";
import type { MqttMessage } from "./types";

function makeMsg(
  id: string,
  topic: string,
  payload: string,
  timestampMs: number,
  options?: { retained?: boolean; direction?: "received" | "published" },
): MqttMessage {
  return {
    id,
    connectionId: 1,
    topic,
    payload,
    direction: options?.direction ?? "received",
    qos: 1,
    retained: options?.retained ?? false,
    timestampMs,
  };
}

describe("topicTree helpers", () => {
  it("splits normal, leading-slash, and empty-segment topics cleanly", () => {
    expect(splitTopicSegments("factory/line-1/temp")).toEqual([
      { segment: "factory", path: "factory" },
      { segment: "line-1", path: "factory/line-1" },
      { segment: "temp", path: "factory/line-1/temp" },
    ]);

    expect(splitTopicSegments("/devices/dev-2/status")).toEqual([
      { segment: "/", path: "/" },
      { segment: "devices", path: "/devices" },
      { segment: "dev-2", path: "/devices/dev-2" },
      { segment: "status", path: "/devices/dev-2/status" },
    ]);

    expect(splitTopicSegments("a//b")).toEqual([
      { segment: "a", path: "a" },
      { segment: "/", path: "a/" },
      { segment: "b", path: "a//b" },
    ]);
  });

  it("aggregates hierarchy, picks newest payload, and handles retained clearing", () => {
    const messages: MqttMessage[] = [
      // Latest message clearing retained flag with empty payload
      makeMsg("4", "factory/line-2/state", "", 4000, { retained: true }),
      // Latest temp on line-1
      makeMsg("3", "factory/line-1/temp", '{"val":24.6}', 3000, { retained: true }),
      // Earlier temp on line-1
      makeMsg("2", "factory/line-1/temp", '{"val":22.0}', 2000, { retained: false }),
      // Older retained state on line-2
      makeMsg("1", "factory/line-2/state", "online", 1000, { retained: true }),
    ];

    const tree = buildTopicTree(messages);
    expect(tree.totalTopics).toBe(2);
    expect(tree.totalMessages).toBe(4);
    expect(tree.retainedCount).toBe(1);

    const factory = tree.nodeByPath.get("factory");
    expect(factory?.directCount).toBe(0);
    expect(factory?.totalCount).toBe(4);
    expect(factory?.subTopicCount).toBe(2);
    expect(factory?.hasRetainedDescendant).toBe(true);

    const temp = tree.nodeByPath.get("factory/line-1/temp");
    expect(temp?.directCount).toBe(2);
    expect(temp?.latestMessage?.id).toBe("3");
    expect(temp?.retained).toBe(true);

    const state = tree.nodeByPath.get("factory/line-2/state");
    expect(state?.directCount).toBe(2);
    expect(state?.latestMessage?.id).toBe("4");
    expect(state?.retained).toBe(false);
  });

  it("filters by substring and retainedOnly while preserving ancestor branches", () => {
    const messages: MqttMessage[] = [
      makeMsg("1", "plant/zone-a/temp", '{"temp":31.5}', 1000, { retained: false }),
      makeMsg("2", "plant/zone-b/alarm", '{"level":"critical"}', 2000, { retained: true }),
      makeMsg("3", "plant/zone-c/status", "ok", 3000, { retained: true }),
    ];

    const retainedTree = buildTopicTree(messages, { retainedOnly: true });
    expect(retainedTree.totalTopics).toBe(2);
    expect(retainedTree.retainedCount).toBe(2);
    expect(retainedTree.nodeByPath.has("plant/zone-a/temp")).toBe(false);
    expect(retainedTree.nodeByPath.has("plant/zone-b/alarm")).toBe(true);

    const searchTree = buildTopicTree(messages, { filter: "critical" });
    expect(searchTree.totalTopics).toBe(1);
    expect(searchTree.nodeByPath.has("plant")).toBe(true);
    expect(searchTree.nodeByPath.has("plant/zone-b/alarm")).toBe(true);
    expect(searchTree.nodeByPath.has("plant/zone-c/status")).toBe(false);
  });

  it("flattens tree respecting collapsed branch paths and slices topic history", () => {
    const messages: MqttMessage[] = [
      makeMsg("3", "edge/a/m1", "3", 3000),
      makeMsg("2", "edge/b/m2", "2", 2000),
      makeMsg("1", "edge/a/m1", "1", 1000),
    ];

    const tree = buildTopicTree(messages);
    const branches = collectBranchPaths(tree.roots);
    expect(branches).toContain("edge");
    expect(branches).toContain("edge/a");

    const expanded = flattenTopicTree(tree.roots, new Set());
    expect(expanded.map((r) => r.node.path)).toEqual([
      "edge",
      "edge/a",
      "edge/a/m1",
      "edge/b",
      "edge/b/m2",
    ]);

    const collapsed = flattenTopicTree(tree.roots, new Set(["edge/a"]));
    expect(collapsed.map((r) => r.node.path)).toEqual([
      "edge",
      "edge/a",
      "edge/b",
      "edge/b/m2",
    ]);

    expect(resolveTopicHistory(messages, "edge/a/m1").map((m) => m.id)).toEqual(["3", "1"]);
  });
});
