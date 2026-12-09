import { describe, expect, test } from "bun:test";
import snapshot from "./release-snapshot.json";
import { catalogFromRelease, classifyPackage, renderDownloadPage } from "./downloads";

const catalog = () => catalogFromRelease(snapshot.metadata, snapshot.checksumText, "snapshot");
describe("download catalog", () => {
  test("classifies only desktop artifacts for the selected tag", () => {
    expect(classifyPackage("v0.4.1", "mqtt-pilot-setup-0.4.1-amd64.exe")).toEqual({ os: "windows", arch: "x64", format: "exe" });
    expect(classifyPackage("v0.4.1", "mqtt-pilot_0.4.1_arm64.deb")).toEqual({ os: "linux", arch: "arm64", format: "deb" });
    expect(classifyPackage("v0.4.1", "mqtt-pilot-0.4.1-1.aarch64.rpm")).toEqual({ os: "linux", arch: "arm64", format: "rpm" });
    expect(classifyPackage("v0.4.1", "mqtt-pilot-0.4.1-darwin-arm64.tar.gz")).toEqual({ os: "macos", arch: "arm64", format: "tar.gz" });
    expect(classifyPackage("v0.4.1", "mqtt-pilot-0.4.0-linux-arm64.AppImage")).toBeUndefined();
    expect(classifyPackage("v0.4.1", "mqtt-pilot-0.4.0-to-0.4.1-linux-amd64.delta")).toBeUndefined();
    expect(classifyPackage("v0.4.1", "update-linux-amd64.json")).toBeUndefined();
  });

  test("snapshot includes a SHA-256-backed, exact platform/architecture matrix", () => {
    const stable = catalog();
    expect(stable.version).toBe("v0.4.1");
    expect(stable.publishedAt).toStartWith("2026-12-09");
    expect(stable.assets).toHaveLength(18);
    for (const arch of ["x64", "arm64"]) {
      for (const [os, expected] of Object.entries({ windows: 3, macos: 2, linux: 4 })) {
        const group = stable.assets.filter((item) => item.arch === arch && item.os === os);
        expect(group.length).toBe(expected);
        for (const item of group) {
          expect(item.sha256).toMatch(/^[0-9a-f]{64}$/);
          expect(item.url).toEndWith("/" + item.name);
        }
      }
    }
  });

  test("fails when GitHub metadata omits an asset listed by the checksum file", () => {
    const metadata = { ...snapshot.metadata, assets: snapshot.metadata.assets.slice(1) };
    expect(() => catalogFromRelease(metadata, snapshot.checksumText, "github")).toThrow(/not attached/);
  });

  test("rejects unverified URLs and prereleases", () => {
    const metadata = structuredClone(snapshot.metadata);
    metadata.assets[0].browser_download_url = "https://example.com/untrusted-package";
    expect(() => catalogFromRelease(metadata, snapshot.checksumText, "github")).toThrow(/Mismatched download URL/);
    expect(() => catalogFromRelease({ ...snapshot.metadata, prerelease: true }, snapshot.checksumText, "github")).toThrow(/stable GitHub release/);
  });

  test("rejects a corrupted checksum file and individual API digest", () => {
    expect(() => catalogFromRelease(snapshot.metadata, snapshot.checksumText + " ", "github")).toThrow(/checksum file/i);
    const metadata = structuredClone(snapshot.metadata);
    metadata.assets[0].digest = "sha256:" + "0".repeat(64);
    expect(() => catalogFromRelease(metadata, snapshot.checksumText, "github")).toThrow(/digest disagrees/);
  });

  test("renders all 18 manual download links and no hidden packages without JS", () => {
    const html = renderDownloadPage("zh-CN", catalog(), { docs: "/mqtt-pilot/docs/", changelog: "/mqtt-pilot/changelog/" });
    expect(html.match(/data-release-asset=/g)).toHaveLength(18);
    expect(html).not.toMatch(/data-download-asset[^>]* hidden/);
    expect(html).toContain("/mqtt-pilot/docs/#quickstart");
    expect(html).toContain("/mqtt-pilot/changelog/");
    expect(html).toContain("稳定版快照");
    expect(renderDownloadPage("en", { ...catalog(), source: "github" }, { docs: "/en/docs/", changelog: "/en/changelog/" })).toContain("Latest stable release");
  });
});
