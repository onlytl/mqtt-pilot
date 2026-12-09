import { describe, expect, test } from "bun:test";
import { cleanQuery, initSearch, safeSearchUrl, searchEntries, searchSnippet, searchTerms } from "./public/search.js";

const docs = [
  { title: "连接", section: "快速入门", body: "连接 Broker 后，使用 JSONPath 筛选消息，检查自动回复。", href: "/mqtt-pilot/docs/#quickstart" },
  { title: "自动回复和告警", section: "使用指南", body: "筛选 MQTT 主题或设置正文条件。运行模拟设备时也可以自动回复。", href: "/mqtt-pilot/docs/#automation" },
  { title: "MQTT TLS and WebSocket", section: "Connections", body: "Use a custom CA and configure the broker.", href: "/mqtt-pilot/en/docs/#connection" },
  { title: "Troubleshooting", section: "MQTT TLS", body: "Check a custom CA if authentication fails.", href: "/mqtt-pilot/en/docs/faq/#connection" },
  { title: "Backups", section: "Workspace", body: "This includes an MQTT TLS sample as additional context.", href: "/mqtt-pilot/en/docs/#backups" },
];

describe("static docs search", () => {
  test("finds Chinese substrings and all terms across the fields", () => {
    expect(searchEntries(docs, "自动回").map((entry) => entry.title)).toEqual(["自动回复和告警", "连接"]);
    expect(searchEntries(docs, "快速入门\t筛选")).toEqual([docs[0]]);
    expect(searchEntries(docs, "告警 模拟设备")).toEqual([docs[1]]);
    expect(searchEntries(docs, "告警 不存在")).toEqual([]);
  });

  test("folds case and full-width text, and ranks title over section over body", () => {
    expect(searchEntries(docs, "ｍＱＴｔ Tls")).toEqual(docs.slice(2));
    expect(searchTerms(" ＴＬＳ TLS；证书 ")).toEqual(["tls", "证书"]);
    expect(cleanQuery("  mqtt  \n   client   ")).toBe("mqtt client");
    expect(searchTerms("#")).toEqual(["#"]);
    expect(searchEntries(docs, "")).toEqual([]);
  });

  test("produces a compact snippet near a match well beyond the opening", () => {
    const content = `${"前文很长".repeat(75)} 为自动回复设置主题。 ${"后文接续".repeat(75)}`;
    const excerpt = searchSnippet(content, "自动回复", 75);
    expect(excerpt).toContain("为自动回复设置主题");
    expect(excerpt).toMatch(/^…/u);
    expect(excerpt).toMatch(/…$/u);
    expect(excerpt.length).toBeLessThanOrEqual(77);
  });

  test("only accepts same-origin HTTP(S) links", () => {
    const page = "https://onlytl.github.io/mqtt-pilot/docs/search/";
    expect(safeSearchUrl("../#automation", page)).toBe("https://onlytl.github.io/mqtt-pilot/docs/#automation");
    expect(safeSearchUrl("/mqtt-pilot/assets/search-en.json", page)).toContain("onlytl.github.io");
    expect(safeSearchUrl("javascript:alert(1)", page)).toBeNull();
    expect(safeSearchUrl("//example.test/a", page)).toBeNull();
    expect(safeSearchUrl("https://a@example.test/", page)).toBeNull();
  });

  test("does not load an index until needed and uses only the local index URL", async () => {
    const app = fakeSearch("https://onlytl.github.io/mqtt-pilot/docs/search/", "zh-CN", [docs[1], {
      ...docs[1], title: "自动回复 <img src=x>", href: "/mqtt-pilot/docs/#automation",
    }, { ...docs[1], href: "javascript:alert(1)" }]);
    expect(app.fetches).toHaveLength(0);
    app.input.value = "自动回复";
    app.submit();
    expect(app.status.textContent).toMatch(/正在加载/);
    await app.done();
    expect(app.status.textContent).toBe("找到 2 条结果。");
    expect(app.fetches).toEqual(["https://onlytl.github.io/mqtt-pilot/assets/search.json"]);
    expect(new URL(app.location.href).searchParams.get("q")).toBe("自动回复");
    expect(app.container.children).toHaveLength(2);
    expect(app.created).not.toContain("img");
    expect(app.container.fullText()).toContain("<img src=x>");
    app.input.value = "无匹配项";
    app.submit();
    await app.done();
    expect(app.status.textContent).toContain("未找到");
    expect(app.fetches).toHaveLength(1);
    app.location.href = "https://onlytl.github.io/mqtt-pilot/docs/search/?q=%E5%91%8A%E8%AD%A6";
    app.pop();
    await app.done();
    expect(app.input.value).toBe("告警");
  });

  test("shows index errors and permits a retry after a transient failure", async () => {
    const app = fakeSearch("https://onlytl.github.io/mqtt-pilot/en/docs/search/?q=broker", "en", docs, true);
    await app.done();
    expect(app.status.textContent).toContain("Could not load");
    app.submit();
    await app.done();
    expect(app.status.textContent).toBe("Found 2 results.");
    expect(app.fetches).toHaveLength(2);
  });
});

type Handler = (event: { preventDefault(): void }) => void;
class MockNode {
  children: Array<MockNode | string> = [];
  textContent = "";
  ownerDocument: { createElement(tag: string): MockNode } | undefined;
  append(...nodes: Array<MockNode | string>) { this.children.push(...nodes); }
  replaceChildren() { this.children = []; }
  fullText(): string { return this.textContent + this.children.map((item) => typeof item === "string" ? item : item.fullText()).join(""); }
}

function fakeSearch(href: string, lang: string, entries: typeof docs, failFirst = false) {
  const created: string[] = [];
  const fetches: string[] = [];
  const location = { href };
  const status = new MockNode();
  const container = new MockNode();
  const input = { value: "" };
  const handlers = new Map<string, Handler>();
  const form = {
    dataset: { index: "/mqtt-pilot/assets/search.json" },
    querySelector: () => input,
    addEventListener: (type: string, run: Handler) => { handlers.set(type, run); },
  };
  const doc = {
    documentElement: { lang },
    querySelector: (selector: string) => selector.startsWith("form") ? form : selector.includes("status") ? status : container,
    createElement: (tag: string) => {
      created.push(tag);
      const node = new MockNode();
      node.ownerDocument = doc;
      return node;
    },
  };
  const view = {
    location,
    history: { pushState(_state: unknown, _title: string, next: string) { location.href = next; } },
    async fetch(url: string) {
      fetches.push(url);
      return { ok: !failFirst || fetches.length > 1, json: async () => entries };
    },
    addEventListener: (type: string, run: Handler) => { handlers.set(type, run); },
  };
  // A deliberately small fake DOM verifies rendering paths without a browser dependency.
  initSearch(doc as unknown as Document, view as unknown as Window);
  const fire = (type: string) => handlers.get(type)?.({ preventDefault() { } });
  return {
    status, container, created, fetches, location, input,
    submit: () => fire("submit"), pop: () => fire("popstate"),
    done: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  };
}
