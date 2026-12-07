export interface ChangelogBullet {
  text: string;
  children: string[];
}

export interface ChangelogSection {
  title: string;
  items: ChangelogBullet[];
}

export interface ChangelogEntry {
  /** Normalized semver string without leading "v" or brackets (e.g. "0.2.0"). */
  version: string;
  /** Display label prefixed with "v" (e.g. "v0.2.0"). */
  displayVersion: string;
  /** Optional ISO release date (e.g. "2026-12-07"). */
  date: string;
  sections: ChangelogSection[];
}

/** Strips optional brackets and a leading "v" from a version string. */
export function normalizeChangelogVersion(raw: string): string {
  const trimmed = raw.trim().replace(/^\[(.+)\]$/, "$1").trim();
  return trimmed.replace(/^v/i, "");
}

function parseVersionHeading(headingText: string): { version: string; displayVersion: string; date: string } | null {
  const match = headingText.trim().match(/^\[?([^\s\]]+)\]?(?:\s*[-—]\s*(.+))?$/);
  if (!match) return null;

  const rawVersion = match[1]?.trim() ?? "";
  if (!rawVersion || rawVersion.toLowerCase() === "unreleased") {
    return null;
  }

  const version = normalizeChangelogVersion(rawVersion);
  if (!version) return null;

  const date = (match[2] ?? "").trim();
  return {
    version,
    displayVersion: `v${version}`,
    date,
  };
}

/**
 * Parses Keep-a-Changelog formatted markdown into structured release entries,
 * skipping the `[Unreleased]` section.
 */
export function parseChangelogMarkdown(markdown: string): ChangelogEntry[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const entries: ChangelogEntry[] = [];

  let currentEntry: ChangelogEntry | null = null;
  let currentSection: ChangelogSection | null = null;

  const flushSection = () => {
    if (currentEntry && currentSection && currentSection.items.length > 0) {
      currentEntry.sections.push(currentSection);
    }
    currentSection = null;
  };

  const flushEntry = () => {
    flushSection();
    if (currentEntry && currentEntry.sections.length > 0) {
      entries.push(currentEntry);
    }
    currentEntry = null;
  };

  const ensureSection = (title = ""): ChangelogSection => {
    if (!currentSection) {
      currentSection = { title, items: [] };
    }
    return currentSection;
  };

  for (const line of lines) {
    const h2Match = line.match(/^##\s+(.+)$/);
    if (h2Match && h2Match[1]) {
      flushEntry();
      const parsed = parseVersionHeading(h2Match[1]);
      if (parsed) {
        currentEntry = {
          version: parsed.version,
          displayVersion: parsed.displayVersion,
          date: parsed.date,
          sections: [],
        };
      }
      continue;
    }

    if (!currentEntry) {
      continue;
    }

    const h3Match = line.match(/^###\s+(.+)$/);
    if (h3Match && h3Match[1]) {
      flushSection();
      currentSection = { title: h3Match[1].trim(), items: [] };
      continue;
    }

    const childBulletMatch = line.match(/^\s{2,}[-*]\s+(.+)$/);
    if (childBulletMatch && childBulletMatch[1]) {
      const section = ensureSection();
      const lastBullet = section.items[section.items.length - 1];
      const text = childBulletMatch[1].trim();
      if (lastBullet) {
        lastBullet.children.push(text);
      } else {
        section.items.push({ text, children: [] });
      }
      continue;
    }

    const topBulletMatch = line.match(/^[-*]\s+(.+)$/);
    if (topBulletMatch && topBulletMatch[1]) {
      const section = ensureSection();
      section.items.push({ text: topBulletMatch[1].trim(), children: [] });
    }
  }

  flushEntry();
  return entries;
}

/**
 * Picks which release version should start expanded by default:
 * expands the currently running version only (or falls back to the latest entry).
 */
export function resolveDefaultExpandedChangelogVersion(
  entries: readonly ChangelogEntry[],
  currentVersion: string,
): string | null {
  const first = entries[0];
  if (!first) return null;
  const target = normalizeChangelogVersion(currentVersion);
  if (target) {
    const matched = entries.find((entry) => entry.version === target);
    if (matched) return matched.version;
  }
  return first.version;
}
