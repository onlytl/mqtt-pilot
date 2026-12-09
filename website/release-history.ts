import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { repository, type Locale } from "./content";

const releaseApi = "https://api.github.com/repos/onlytl/mqtt-pilot/releases";
const manifestNames = ["SHA256SUMS.txt", "SHA256SUMS"] as const;

export interface HistoricalPackage {
  name: string;
  url: string;
  sha256: string | null;
}

export interface HistoricalRelease {
  version: string;
  publishedAt: string;
  releaseUrl: string;
  prerelease: boolean;
  checksumUrl: string | null;
  assets: HistoricalPackage[];
}

type GitHubAsset = {
  name: string;
  size: number;
  digest?: string | null;
  browser_download_url: string;
};

type GitHubRelease = {
  tag_name: string;
  published_at: string;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  assets: GitHubAsset[];
};

type SnapshotEntry = { metadata: GitHubRelease; checksums: string | null };

function demand(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function tagOK(tag: unknown): tag is string {
  return typeof tag === "string" && /^[a-zA-Z0-9][\w.+-]{0,79}$/.test(tag);
}

function packageName(name: string) {
  // Include packaged distributions, not shell scripts, delta files or update metadata.
  return /^mqtt-pilot[-_][\w.-]+\.(?:exe|msi|zip|dmg|AppImage|deb|rpm|tar\.gz)$/.test(name);
}

function exactAssetUrl(version: string, asset: GitHubAsset) {
  const url = `${repository}/releases/download/${encodeURIComponent(version)}/${encodeURIComponent(asset.name)}`;
  demand(asset.browser_download_url === url, `Unexpected asset URL for ${version}/${asset.name}`);
  demand(Number.isSafeInteger(asset.size) && asset.size > 0, `Invalid asset size for ${version}/${asset.name}`);
  return url;
}

function officialDigest(asset: GitHubAsset): string | null {
  if (!asset.digest) return null;
  const match = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest);
  demand(match, `Unsupported GitHub digest for ${asset.name}`);
  return match[1].toLowerCase();
}

function checksumAsset(metadata: GitHubRelease) {
  return manifestNames
    .map((name) => metadata.assets.find((asset) => asset.name === name))
    .find((asset) => asset !== undefined);
}

export function historicalReleaseFromGitHub(metadata: GitHubRelease, checksumText: string | null): HistoricalRelease {
  const version = metadata.tag_name;
  demand(tagOK(version), "Release has an invalid GitHub tag");
  demand(metadata.draft === false && typeof metadata.prerelease === "boolean", `${version} is not a published GitHub release`);
  const expected = `${repository}/releases/tag/${encodeURIComponent(version)}`;
  demand(metadata.html_url === expected, `Unexpected GitHub release URL for ${version}`);
  demand(typeof metadata.published_at === "string" && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(metadata.published_at) &&
    Number.isFinite(Date.parse(metadata.published_at)), `Missing GitHub publication date for ${version}`);
  demand(Array.isArray(metadata.assets), `Missing GitHub asset list for ${version}`);

  const manifest = checksumAsset(metadata);
  const checksumUrl = manifest ? exactAssetUrl(version, manifest) : null;
  const hashes = new Map<string, string>();
  if (manifest) {
    demand(checksumText !== null, `Missing ${manifest.name} for ${version}`);
    const digest = officialDigest(manifest);
    demand(!digest || digest === createHash("sha256").update(checksumText, "utf8").digest("hex"),
      `Checksum file digest did not match GitHub for ${version}`);
    for (const line of checksumText.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = /^([0-9a-f]{64})\s+\*?([^\s]+)$/i.exec(line.trim());
      demand(parts, `Malformed checksum line in ${version}/${manifest.name}`);
      demand(!hashes.has(parts[2]), `Duplicate checksum for ${version}/${parts[2]}`);
      hashes.set(parts[2], parts[1].toLowerCase());
    }
  } else {
    demand(checksumText === null, `Cannot validate an unattached checksum file for ${version}`);
  }

  const assets: HistoricalPackage[] = [];
  const assetNames = new Set<string>();
  for (const asset of metadata.assets) {
    if (!packageName(asset.name)) continue;
    demand(!assetNames.has(asset.name), `Duplicate release package ${version}/${asset.name}`);
    assetNames.add(asset.name);
    const fromManifest = hashes.get(asset.name);
    const fromApi = officialDigest(asset);
    demand(!fromManifest || !fromApi || fromManifest === fromApi,
      `SHA-256 disagrees between GitHub and the release manifest for ${version}/${asset.name}`);
    assets.push({
      name: asset.name,
      url: exactAssetUrl(version, asset),
      sha256: fromManifest ?? fromApi ?? null,
    });
  }
  for (const name of hashes.keys()) {
    if (packageName(name)) demand(assetNames.has(name), `Checksum lists an unattached package: ${version}/${name}`);
  }
  assets.sort((a, b) => a.name.localeCompare(b.name, "en"));
  return { version, publishedAt: metadata.published_at, releaseUrl: expected, prerelease: metadata.prerelease, checksumUrl, assets };
}

async function fetchMetadata(): Promise<GitHubRelease[]> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "mqtt-pilot-website",
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  const releases: GitHubRelease[] = [];
  for (let page = 1; page <= 10; page++) {
    const response = await fetch(`${releaseApi}?per_page=100&page=${page}`, { headers, signal: AbortSignal.timeout(12_000) });
    demand(response.ok, `GitHub release history returned HTTP ${response.status}`);
    const batch = await response.json() as GitHubRelease[];
    demand(Array.isArray(batch), "GitHub release history did not return a release list");
    releases.push(...batch.filter((item) => item.draft === false));
    if (batch.length < 100) return releases;
  }
  throw new Error("GitHub release history exceeded ten pages; increase the catalog limit.");
}

async function fetchHistory(): Promise<HistoricalRelease[]> {
  const entries = await fetchMetadata();
  // Keep checksum retrieval bounded so a large release history cannot start hundreds of requests.
  const results: HistoricalRelease[] = [];
  for (let offset = 0; offset < entries.length; offset += 6) {
    const group = entries.slice(offset, offset + 6);
    const chunk = await Promise.all(group.map(async (metadata) => {
      demand(tagOK(metadata.tag_name) && Array.isArray(metadata.assets), "Release does not contain a valid public asset list");
      const manifest = checksumAsset(metadata);
      let checksums: string | null = null;
      if (manifest) {
        // canonical URL validation makes this safe without trusting arbitrary API-supplied origins.
        // Do not pass API credentials to the download endpoint or its redirect.
        const response = await fetch(exactAssetUrl(metadata.tag_name, manifest), { signal: AbortSignal.timeout(12_000) });
        demand(response.ok, `Could not fetch checksums for ${metadata.tag_name}: HTTP ${response.status}`);
        checksums = await response.text();
      }
      return historicalReleaseFromGitHub(metadata, checksums);
    }));
    results.push(...chunk);
  }
  return results;
}

function indexReleases(releases: HistoricalRelease[]): Map<string, HistoricalRelease> {
  demand(releases.length > 0, "No published GitHub releases were found");
  const result = new Map<string, HistoricalRelease>();
  for (const release of [...releases].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) ||
    a.version.localeCompare(b.version, "en"))) {
    demand(!result.has(release.version), `Duplicate GitHub release ${release.version}`);
    result.set(release.version, release);
  }
  return result;
}

export async function loadReleaseHistory(): Promise<Map<string, HistoricalRelease>> {
  if (process.env.PAGES_OFFLINE !== "1") {
    try {
      return indexReleases(await fetchHistory());
    } catch (error) {
      if (process.env.PAGES_REQUIRE_LIVE_RELEASE === "1") throw error;
      console.warn(`Cannot refresh GitHub release history; using the checked-in snapshot. ${error instanceof Error ? error.message : ""}`);
    }
  }
  const entries = JSON.parse(await readFile(new URL("./release-history-snapshot.json", import.meta.url), "utf8")) as SnapshotEntry[];
  return indexReleases(entries.map(({ metadata, checksums }) => historicalReleaseFromGitHub(metadata, checksums)));
}

const copy = {
  "zh-CN": {
    label: "版本安装包与校验", packages: "安装包", checksum: "下载 SHA-256 校验文件",
    noRelease: "没有可核实的 GitHub Release 安装包。", noAssets: "此版本未附带桌面安装包。",
    noManifest: "此版本未附带独立校验文件；下方列出 GitHub 提供的 SHA-256 值（如有）。",
    noDigest: "未公布 SHA-256 值。",
  },
  en: {
    label: "Release packages and checksums", packages: "Installation packages", checksum: "Download SHA-256 checksums",
    noRelease: "No installation packages could be verified against a GitHub Release.", noAssets: "No desktop packages were attached to this release.",
    noManifest: "No separate checksum file was attached. GitHub’s SHA-256 values, if available, are listed below.",
    noDigest: "No SHA-256 value was published.",
  },
} as const;

function html(value: string) {
  return value.replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[char]);
}

export function renderReleaseDownloads(locale: Locale, release?: HistoricalRelease): string {
  const t = copy[locale];
  if (!release) return `<p class="release-packages">${t.noRelease}</p>`;
  const version = html(release.version);
  const checksum = release.checksumUrl ?
    `<a class="release-checksum" data-history-checksum data-history-version="${version}" href="${html(release.checksumUrl)}">${t.checksum}</a>` :
    `<p class="release-checksum">${t.noManifest}</p>`;
  const assets = release.assets.length ? `<details class="release-package-list">
    <summary>${t.packages} (${release.assets.length})</summary>
    <ul>${release.assets.map((asset) => `<li>
      <a data-history-asset data-history-version="${version}"${asset.sha256 ? ` data-sha256="${asset.sha256}"` : ""} href="${html(asset.url)}">${html(asset.name)}</a>
      <span class="release-sha">${asset.sha256 ? `SHA-256 <code>${asset.sha256}</code>` : t.noDigest}</span>
    </li>`).join("")}</ul>
  </details>` : `<p>${t.noAssets}</p>`;
  return `<section class="release-packages" aria-label="${t.label}">${checksum}${assets}</section>`;
}
