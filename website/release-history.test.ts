import { describe, expect, test } from "bun:test";
import snapshot from "./release-history-snapshot.json";
import { historicalReleaseFromGitHub, renderReleaseDownloads } from "./release-history";

const releases = snapshot.map(({ metadata, checksums }) => historicalReleaseFromGitHub(metadata, checksums));

describe("GitHub release history and checksums", () => {
  test("every known published tag has direct desktop package links with actual GitHub SHA-256 values", () => {
    expect(releases).toHaveLength(7);
    for (const release of releases) {
      expect(release.prerelease).toBe(false);
      expect(release.assets).toHaveLength(release.version === "v0.1.0" ? 1 : 18);
      for (const asset of release.assets) {
        expect(asset.url).toBe(`https://github.com/onlytl/mqtt-pilot/releases/download/${release.version}/${asset.name}`);
        expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
      }
    }
  });

  test("v0.1.0 displays the GitHub digest without inventing a checksum-file URL", () => {
    const historical = releases.find((release) => release.version === "v0.1.0")!;
    expect(historical.checksumUrl).toBeNull();
    const html = renderReleaseDownloads("en", historical);
    expect(html).toContain("mqtt-pilot-v0.1.0-windows-amd64.zip");
    expect(html).toContain("8d967ad15000d83f793f13546e8872699b9f4f0e5b09515b7f94cfe040dd82a7");
    expect(html).toContain("No separate checksum file");
    expect(html).not.toContain("data-history-checksum");
  });

  test("render the actual preview flag independent of the spelling of its tag", () => {
    const history = historicalReleaseFromGitHub({
      tag_name: "preview-demo", html_url: "https://github.com/onlytl/mqtt-pilot/releases/tag/preview-demo",
      published_at: "2026-12-09T12:00:00Z", draft: false, prerelease: true, assets: [],
    }, null);
    expect(history.version).toBe("preview-demo");
    expect(history.prerelease).toBe(true);
    expect(renderReleaseDownloads("zh-CN", history)).toContain("此版本未附带桌面安装包");
    expect(renderReleaseDownloads("en", undefined)).not.toContain("href=");
  });

  test("reject an unattached asset, modified checksums and noncanonical URLs", () => {
    const { metadata, checksums } = snapshot[0];
    expect(() => historicalReleaseFromGitHub({ ...metadata, assets: metadata.assets.slice(1) }, checksums)).toThrow(/unattached package/);
    expect(() => historicalReleaseFromGitHub(metadata, `${checksums} `)).toThrow(/digest did not match/);
    const packages = structuredClone(metadata.assets);
    packages[0].browser_download_url = "https://example.invalid/file.rpm";
    expect(() => historicalReleaseFromGitHub({ ...metadata, assets: packages }, checksums)).toThrow(/Unexpected asset URL/);
  });

  test("generated stable entry includes the attached checksum manifest and direct package links", () => {
    const recent = releases.find((release) => release.version === "v0.4.0")!;
    const html = renderReleaseDownloads("zh-CN", recent);
    expect(html.match(/data-history-asset/g)).toHaveLength(18);
    expect(html.match(/data-history-checksum/g)).toHaveLength(1);
    expect(html).toContain("/releases/download/v0.4.0/SHA256SUMS.txt");
  });
});
