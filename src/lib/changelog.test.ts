import { describe, expect, it } from "bun:test";
import changelogRaw from "../../CHANGELOG.md?raw";
import {
  normalizeChangelogVersion,
  parseChangelogMarkdown,
  resolveDefaultExpandedChangelogVersion,
} from "./changelog";

describe("changelog parser and default expansion", () => {
  it("normalizes bracketed and v-prefixed versions", () => {
    expect(normalizeChangelogVersion("v0.2.0")).toBe("0.2.0");
    expect(normalizeChangelogVersion("[0.2.0]")).toBe("0.2.0");
    expect(normalizeChangelogVersion(" V1.4.2 ")).toBe("1.4.2");
  });

  it("parses Keep a Changelog markdown, skips [Unreleased], and preserves sub-bullets", () => {
    const sample = [
      "# Changelog\r",
      "\r",
      "## [Unreleased]\r",
      "- Pending item that should not show as released\r",
      "\r",
      "## [0.2.0] - 2026-12-07\r",
      "### Added\r",
      "- **Auto-Update**:\r",
      "  - Background check on launch\r",
      "  - Highlighted update pill\r",
      "- Release workflow\r",
      "\r",
      "## 0.1.0\r",
      "- Initial release\r",
    ].join("\n");

    const entries = parseChangelogMarkdown(sample);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      version: "0.2.0",
      displayVersion: "v0.2.0",
      date: "2026-12-07",
      sections: [
        {
          title: "Added",
          items: [
            {
              text: "**Auto-Update**:",
              children: ["Background check on launch", "Highlighted update pill"],
            },
            {
              text: "Release workflow",
              children: [],
            },
          ],
        },
      ],
    });
    expect(entries[1]).toEqual({
      version: "0.1.0",
      displayVersion: "v0.1.0",
      date: "",
      sections: [
        {
          title: "",
          items: [{ text: "Initial release", children: [] }],
        },
      ],
    });
  });

  it("parses the repository CHANGELOG.md and defaults expansion to the running version only", () => {
    const entries = parseChangelogMarkdown(changelogRaw);
    expect(entries.length).toBeGreaterThanOrEqual(2);
    const latest = entries[0]?.version ?? "";
    expect(latest).toMatch(/^\d+\.\d+\.\d+$/);
    expect(entries.some((entry) => entry.version === "0.2.0")).toBe(true);
    expect(entries.some((entry) => entry.version === "0.1.0")).toBe(true);

    expect(resolveDefaultExpandedChangelogVersion(entries, latest)).toBe(latest);
    expect(resolveDefaultExpandedChangelogVersion(entries, "v0.1.0")).toBe("0.1.0");
    expect(resolveDefaultExpandedChangelogVersion(entries, "9.9.9")).toBe(latest);
    expect(resolveDefaultExpandedChangelogVersion([], "0.2.0")).toBeNull();
  });
});
