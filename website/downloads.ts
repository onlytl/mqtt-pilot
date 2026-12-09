import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Locale } from "./content";

const repository = "https://github.com/onlytl/mqtt-pilot";
const latestEndpoint = "https://api.github.com/repos/onlytl/mqtt-pilot/releases/latest";
const checksumName = "SHA256SUMS.txt";

export const downloadPlatforms = [
  ["windows", "Windows"],
  ["macos", "macOS"],
  ["linux", "Linux"],
] as const;
export const downloadArchitectures = ["x64", "arm64"] as const;

export type DownloadOS = (typeof downloadPlatforms)[number][0];
export type DownloadArch = (typeof downloadArchitectures)[number];
type PackageFormat = "exe" | "zip" | "dmg" | "AppImage" | "deb" | "rpm" | "tar.gz";

export interface DownloadAsset {
  os: DownloadOS;
  arch: DownloadArch;
  format: PackageFormat;
  name: string;
  size: number;
  url: string;
  sha256: string;
}

export interface ReleaseCatalog {
  version: string;
  publishedAt: string;
  releaseUrl: string;
  checksumUrl: string;
  assets: DownloadAsset[];
  source: "github" | "snapshot";
}

type ReleaseMetadata = {
  tag_name: string;
  html_url: string;
  published_at: string;
  draft: boolean;
  prerelease: boolean;
  assets: ReleaseAssetMetadata[];
};

type ReleaseAssetMetadata = {
  name: string;
  size: number;
  digest?: string | null;
  browser_download_url: string;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assetUrl(version: string, name: string) {
  return `${repository}/releases/download/${encodeURIComponent(version)}/${encodeURIComponent(name)}`;
}

export function classifyPackage(version: string, name: string): Omit<DownloadAsset, "name" | "url" | "size" | "sha256"> | undefined {
  const number = version.replace(/^v/, "").replace(/\./g, "\\.");
  const arch = "(amd64|arm64)";
  const rules = [
    ["windows", "exe", `setup-${number}-${arch}\\.exe`],
    ["windows", "zip", `${number}-windows-${arch}-portable\\.zip`],
    ["windows", "tar.gz", `${number}-windows-${arch}\\.tar\\.gz`],
    ["macos", "dmg", `${number}-${arch}\\.dmg`],
    ["macos", "tar.gz", `${number}-darwin-${arch}\\.tar\\.gz`],
    ["linux", "AppImage", `${number}-linux-${arch}\\.AppImage`],
    ["linux", "deb", `_${number}_${arch}\\.deb`],
    ["linux", "rpm", `${number}-[0-9]+\\.(x86_64|aarch64)\\.rpm`],
    ["linux", "tar.gz", `${number}-linux-${arch}\\.tar\\.gz`],
  ] as const;
  for (const [os, format, pattern] of rules) {
    const prefix = format === "deb" ? "mqtt-pilot" : "mqtt-pilot-";
    const match = new RegExp(`^${prefix}${pattern}$`).exec(name);
    if (match) return { os, format, arch: ["arm64", "aarch64"].includes(match[1]) ? "arm64" : "x64" };
  }
}

export function catalogFromRelease(
  metadata: ReleaseMetadata,
  checksumText: string,
  source: ReleaseCatalog["source"],
): ReleaseCatalog {
  assert(metadata && typeof metadata === "object", "Missing GitHub release metadata");
  const version = metadata.tag_name;
  assert(typeof version === "string" && /^v\d+\.\d+\.\d+$/.test(version) &&
    metadata.draft === false && metadata.prerelease === false, "Expected a stable GitHub release");
  const releaseUrl = `${repository}/releases/tag/${version}`;
  assert(metadata.html_url === releaseUrl, "GitHub release URL does not match its repository or tag");
  const publishedAt = metadata.published_at;
  assert(typeof publishedAt === "string" && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(publishedAt) &&
    Number.isFinite(Date.parse(publishedAt)), "Release does not have a valid publication date");
  assert(Array.isArray(metadata.assets), "GitHub release is missing its asset list");

  const checksum = metadata.assets.find(({ name }) => name === checksumName);
  const checksumUrl = assetUrl(version, checksumName);
  assert(checksum?.browser_download_url === checksumUrl, "Could not verify the release checksum URL");
  const checksumDigest = createHash("sha256").update(checksumText, "utf8").digest("hex");
  assert(!checksum.digest || checksum.digest === `sha256:${checksumDigest}`,
    "Checksum file does not match the GitHub SHA-256 digest");

  const hashes = new Map<string, string>();
  for (const line of checksumText.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([0-9a-f]{64})\s+\*?([^\s]+)$/i.exec(line.trim());
    assert(match, "Malformed SHA256SUMS.txt line");
    const key = match[2];
    assert(!hashes.has(key), `Duplicate checksum: ${key}`);
    hashes.set(key, match[1].toLowerCase());
  }

  const assets: DownloadAsset[] = [];
  const seen = new Set<string>();
  for (const a of metadata.assets) {
    if (typeof a.name !== "string") continue;
    const pkg = classifyPackage(version, a.name);
    if (!pkg) continue;
    assert(!seen.has(a.name), `Duplicate release asset: ${a.name}`);
    seen.add(a.name);
    assert(Number.isSafeInteger(a.size) && a.size > 0, `Invalid file size: ${a.name}`);
    const url = assetUrl(version, a.name);
    assert(a.browser_download_url === url, `Mismatched download URL: ${a.name}`);
    const sha256 = hashes.get(a.name);
    assert(sha256, `No published checksum for ${a.name}`);
    assert(!a.digest || a.digest === `sha256:${sha256}`, `GitHub SHA-256 digest disagrees for ${a.name}`);
    assets.push({ ...pkg, name: a.name, size: a.size, url, sha256 });
  }
  for (const name of hashes.keys()) {
    if (classifyPackage(version, name)) {
      assert(seen.has(name), `Checksum lists a package not attached to the GitHub release: ${name}`);
    }
  }
  assert(assets.length > 0, "The GitHub release has no verified desktop packages");
  const order: PackageFormat[] = ["exe", "zip", "dmg", "AppImage", "deb", "rpm", "tar.gz"];
  assets.sort((a, b) => order.indexOf(a.format) - order.indexOf(b.format) || a.name.localeCompare(b.name, "en"));
  return { version, publishedAt, releaseUrl, checksumUrl, assets, source };
}

async function githubCatalog(): Promise<ReleaseCatalog> {
  const token = process.env.GITHUB_TOKEN;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "mqtt-pilot-website",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(latestEndpoint, { headers, signal: AbortSignal.timeout(10_000) });
  assert(response.ok, `GitHub Releases API returned HTTP ${response.status}`);
  const metadata = await response.json() as ReleaseMetadata;
  // Construct the checksum endpoint ourselves. Never fetch arbitrary URLs from release metadata.
  assert(typeof metadata.tag_name === "string" && /^v\d+\.\d+\.\d+$/.test(metadata.tag_name),
    "The latest stable release has an unexpected tag");
  const checksums = await fetch(assetUrl(metadata.tag_name, checksumName), { signal: AbortSignal.timeout(10_000) });
  assert(checksums.ok, `GitHub checksum download returned HTTP ${checksums.status}`);
  return catalogFromRelease(metadata, await checksums.text(), "github");
}

export async function loadReleaseCatalog(): Promise<ReleaseCatalog> {
  if (process.env.PAGES_OFFLINE !== "1") {
    try {
      return await githubCatalog();
    } catch (error) {
      if (process.env.PAGES_REQUIRE_LIVE_RELEASE === "1") throw error;
      console.warn(`Cannot refresh the GitHub release catalog; using the checked-in stable snapshot. ${
        error instanceof Error ? error.message : ""
      }`);
    }
  }
  const data = JSON.parse(await readFile(new URL("./release-snapshot.json", import.meta.url), "utf8")) as {
    metadata: ReleaseMetadata;
    checksumText: string;
  };
  return catalogFromRelease(data.metadata, data.checksumText, "snapshot");
}

const packageNames: Record<Locale, Record<PackageFormat, string>> = {
  "zh-CN": { exe: "EXE 安装包", zip: "ZIP 便携版", dmg: "DMG 安装镜像", AppImage: "AppImage", deb: "DEB 安装包", rpm: "RPM 安装包", "tar.gz": "tar.gz 压缩包" },
  en: { exe: "EXE installer", zip: "Portable ZIP", dmg: "DMG disk image", AppImage: "AppImage", deb: "DEB package", rpm: "RPM package", "tar.gz": "tar.gz archive" },
};
const downloadCopy = {
  "zh-CN": {
    title: "下载 MQTT Pilot", stable: "最新稳定版", snapshot: "稳定版快照", packageList: "选择安装包",
    intro: "Windows、macOS 和 Linux 均提供桌面版。按操作系统和处理器选择安装包。",
    offline: "此页使用构建时的版本快照。请到 GitHub Releases 查看是否有更新。",
    controls: "筛选安装包", system: "操作系统", arch: "处理器", systems: "所有系统", arches: "所有架构",
    note: "请为要安装的电脑选择系统和架构。", suggested: "已按当前设备推荐，仍可手动更改。",
    noAssets: "此版本没有符合当前选择的安装包。请更改筛选，或查看 GitHub 发布页。",
    release: "查看此版本的发布页", latestRelease: "GitHub 最新稳定版", checksum: "下载 SHA256SUMS.txt",
    download: "下载", checks: "校验下载文件", history: "历史版本", getStarted: "安装后：快速入门", updates: "查看更新日志",
    install: "安装方法", verify: "下载后在安装包所在目录运行对应命令。将文件名替换为实际下载的文件名，再与 SHA256SUMS.txt 中同名条目比对。",
    windows: "运行 EXE 安装包，或解压便携 ZIP 后运行 mqtt-pilot.exe。",
    macos: "打开 DMG，将 MQTT Pilot 拖入「应用程序」。Apple 芯片选 ARM64，Intel 选 x64。",
    linux: "按发行版选 DEB 或 RPM。使用 AppImage 时，先添加执行权限再打开；也可解压 tar.gz 使用。",
  },
  en: {
    title: "Download MQTT Pilot", stable: "Latest stable release", snapshot: "Stable release snapshot", packageList: "Choose a package",
    intro: "MQTT Pilot is available for Windows, macOS, and Linux. Pick a package for your operating system and processor.",
    offline: "This page uses a release snapshot. Check GitHub Releases for any newer version.",
    controls: "Filter packages", system: "Operating system", arch: "Architecture", systems: "All systems", arches: "All architectures",
    note: "Choose the system and architecture of the computer where you will install MQTT Pilot.", suggested: "Recommended for your device. You can change either selection.",
    noAssets: "No packages match this selection. Change the filters or check the GitHub release page.",
    release: "View this release on GitHub", latestRelease: "Latest stable on GitHub", checksum: "Download SHA256SUMS.txt",
    download: "Download", checks: "Verify your download", history: "Release history", getStarted: "After installing: quick start", updates: "Read the changelog",
    install: "Installation", verify: "Run the command in the download folder. Replace the filename with your actual package name, then compare the result with that file’s entry in SHA256SUMS.txt.",
    windows: "Run the EXE installer, or extract the portable ZIP and run mqtt-pilot.exe.",
    macos: "Open the DMG and drag MQTT Pilot into Applications. Choose ARM64 for Apple silicon; choose x64 for Intel Macs.",
    linux: "Use DEB or RPM for your distribution. Mark the AppImage as executable before opening it, or extract the tar.gz archive instead.",
  },
} as const;

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[char]);
}

function architectureLabel(arch: DownloadArch) {
  return arch === "x64" ? "x64 (Intel / AMD)" : "ARM64";
}

export function renderDownloadPage(locale: Locale, release: ReleaseCatalog, paths: { docs: string; changelog: string }) {
  const t = downloadCopy[locale];
  const date = release.publishedAt.slice(0, 10);
  const introLabel = release.source === "github" ? t.stable : t.snapshot;
  return `<section class="download-page" aria-labelledby="download-title">
  <header class="download-hero"><div class="wrap">
    <p class="download-release-label">${introLabel} · <span>${escapeHtml(release.version)}</span> · <time datetime="${date}">${date}</time></p>
    <h1 id="download-title">${t.title}</h1>
    <p>${t.intro}</p>
    ${release.source === "snapshot" ? `<p class="download-notice">${t.offline}</p>` : ""}
    <div class="download-release-links">
      <a class="button button-primary download-checksums" href="${escapeHtml(release.checksumUrl)}">${t.checksum}</a>
      <a class="button button-secondary" href="${escapeHtml(release.releaseUrl)}">${t.release}</a>
    </div>
  </div></header>
  <div class="wrap download-layout">
    <section class="download-picker" aria-labelledby="download-packages" data-download-picker>
      <h2 id="download-packages">${t.packageList}</h2>
      <p class="download-notice" data-device-note data-suggestion="${escapeHtml(t.suggested)}" role="status">${t.note}</p>
      <fieldset class="download-controls" data-download-controls hidden>
        <legend>${t.controls}</legend>
        <label class="download-choice">${t.system}
          <select data-download-os><option value="">${t.systems}</option>
            ${downloadPlatforms.map(([id, label]) => `<option value="${id}">${label}</option>`).join("")}
          </select>
        </label>
        <label class="download-choice">${t.arch}
          <select data-download-arch><option value="">${t.arches}</option>
            ${downloadArchitectures.map((arch) => `<option value="${arch}">${architectureLabel(arch)}</option>`).join("")}
          </select>
        </label>
      </fieldset>
      <p class="download-notice" data-download-empty role="status" hidden>${t.noAssets}</p>
      ${downloadPlatforms.map(([os, label]) => {
        const packages = release.assets.filter((item) => item.os === os);
        return packages.length ? `<section class="download-platform" data-download-platform>
          <h3>${label}</h3>
          <div class="download-asset-grid">${packages.map((item) => {
            const format = packageNames[locale][item.format];
            return `<article class="download-asset" data-download-asset data-os="${item.os}" data-arch="${item.arch}">
              <div class="download-asset-heading"><h4>${format}</h4><span>${architectureLabel(item.arch)} · ${(item.size / 1048576).toFixed(1)} MiB</span></div>
              <p class="download-filename"><code>${escapeHtml(item.name)}</code></p>
              <a class="button button-secondary download-asset-link" href="${escapeHtml(item.url)}" aria-label="${t.download} ${escapeHtml(item.name)}" data-release-asset="${escapeHtml(item.name)}" data-sha256="${item.sha256}">${t.download} ${format}</a>
              <details class="download-hash"><summary>SHA-256</summary><code>${item.sha256}</code></details>
            </article>`;
          }).join("")}</div>
        </section>` : "";
      }).join("")}
    </section>
    <aside class="download-help">
      <section class="download-install"><h2>${t.install}</h2>
      ${downloadPlatforms.map(([id, name]) => `<h3>${name}</h3><p>${t[id]}</p>`).join("")}
      <a href="${escapeHtml(paths.docs)}#quickstart">${t.getStarted}</a></section>
      <section class="download-verify"><h2>${t.checks}</h2><p>${t.verify}</p>
        <h3>Windows (PowerShell)</h3><pre><code>Get-FileHash -Algorithm SHA256 .\\filename.exe</code></pre>
        <h3>macOS</h3><pre><code>shasum -a 256 filename.dmg</code></pre>
        <h3>Linux</h3><pre><code>sha256sum filename.AppImage</code></pre>
      </section>
      <section class="download-history"><h2>${t.history}</h2><ul>
        <li><a href="${escapeHtml(paths.changelog)}">${t.updates}</a></li>
        <li><a href="${repository}/releases/latest">${t.latestRelease}</a></li>
        <li><a href="${repository}/releases">GitHub Releases</a></li>
      </ul></section>
    </aside>
  </div>
</section>`;
}
