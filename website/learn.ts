import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locale } from "./content";

export type ReadingKind = "docs" | "faq" | "tutorials";
export type ReadingSection = { id: string; title: string; markdown: string };
export type SearchEntry = { title: string; href: string; section: string; body: string };

export const learningCopy = {
  "zh-CN": {
    docs: "使用文档", faq: "常见问题", tutorials: "场景教程", search: "搜索文档",
    faqIntro: "安装、连接、消息收发或备份遇到问题，可以从这里排查。",
    tutorialsIntro: "用测试 Broker 跑通定时发布、自动回复和批量模拟。每个场景都有示例和预期结果。",
    searchIntro: "搜索使用文档、常见问题和场景教程。浏览器读取本站索引，不依赖第三方搜索服务。",
    searchHint: "例如：自动回复、JSONPath、TLS",
    searchEmpty: "输入一个词或短语开始搜索。",
    noScript: "需要启用 JavaScript 才能在这里搜索。也可以直接查看文档目录。",
    readMore: "上手与排查", onsite: "学习资源",
    resources: [
      ["docs", "按章节了解连接、消息、自动化和备份。"],
      ["faq", "快速排查安装、证书、收不到消息和恢复问题。"],
      ["tutorials", "动手试定时发布、回包规则和三台设备模拟。"],
    ],
    searchAction: "搜索",
  },
  en: {
    docs: "Docs", faq: "FAQ", tutorials: "Tutorials", search: "Search docs",
    faqIntro: "Troubleshoot installation, broker connections, messages, and backups.",
    tutorialsIntro: "Try scheduled publishing, automatic replies, and multi-device simulation against a test broker. Each walkthrough includes examples and expected results.",
    searchIntro: "Search the user guide, FAQ, and tutorials. Results come from this site’s index, not a third-party search service.",
    searchHint: "For example: automatic replies, JSONPath, TLS",
    searchEmpty: "Enter a word or phrase to search.",
    noScript: "Enable JavaScript to search here, or browse the guide directly.",
    readMore: "Learn MQTT Pilot", onsite: "Learning resources",
    resources: [
      ["docs", "Read about connections, messages, automation, and backups."],
      ["faq", "Find quick answers about installation, certificates, missing messages, and restores."],
      ["tutorials", "Try scheduled publishing, automatic replies, and three-device simulation."],
    ],
    searchAction: "Search",
  },
} as const;

const folder: Record<ReadingKind, string> = { docs: "guides", faq: "faq", tutorials: "tutorials" };
export const readingKinds = ["docs", "faq", "tutorials"] as const;

export async function loadReading(kind: ReadingKind, locale: Locale): Promise<ReadingSection[]> {
  const markdown = (await readFile(join(import.meta.dir, folder[kind], locale + ".md"), "utf8")).replace(/\r\n?/g, "\n");
  const headings = [...markdown.matchAll(/^## (.+) \{#([a-z0-9-]+)\}[ \t]*$/gm)];
  if (headings.length === 0) throw new Error("No sections for " + kind + "/" + locale);
  if (new Set(headings.map((match) => match[2])).size !== headings.length) {
    throw new Error("Duplicate section anchor for " + kind + "/" + locale);
  }
  return headings.map((match, i) => ({
    title: match[1], id: match[2],
    markdown: markdown.slice(match.index + match[0].length, headings[i + 1]?.index).trim(),
  }));
}

function searchableText(markdown: string) {
  return markdown
    .replace(/^(?:#{1,6}\s+|>\s+|[-*]\s+|\d+\.\s+)/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^~~~.*$|^\x60{3}.*$/gm, "")
    .replace(/[*\x60]/g, "")
    .replace(/\s+/g, " ").trim();
}

export function searchEntries(
  sections: Record<ReadingKind, ReadingSection[]>,
  locale: Locale,
  href: (kind: ReadingKind) => string,
): SearchEntry[] {
  return readingKinds.flatMap((kind) => sections[kind].map((item) => ({
    title: item.title,
    href: href(kind) + "#" + item.id,
    section: learningCopy[locale][kind],
    body: searchableText(item.markdown),
  })));
}
