import { describe, expect, test } from "bun:test";
import snapshot from "./release-snapshot.json";
import { catalogFromRelease, classifyPackage, groupDownloadPackages, renderDownloadPage } from "./downloads";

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
    expect(html.match(/data-download-primary/g)).toHaveLength(6);
    expect(html.match(/<details class="download-alternatives" data-download-alternatives>/g)).toHaveLength(3);
    expect(html.match(/data-sha256="[a-f0-9]{64}"/g)).toHaveLength(18);
    expect(html).toContain('class="button button-primary" href="#download-packages"');
    expect(html).toContain('href="#compatibility"');
    expect(html).toContain('id="compatibility"');
    expect(html).toContain("/mqtt-pilot/docs/#quickstart");
    expect(html).toContain("/mqtt-pilot/changelog/");
    expect(html).toContain("稳定版快照");
    expect(renderDownloadPage("en", { ...catalog(), source: "github" }, { docs: "/en/docs/", changelog: "/en/changelog/" })).toContain("Latest stable release");
  });

  test("selects a recommended format per platform and architecture without losing alternative assets", () => {
    const assets = catalog().assets;
    for (const [os, main, otherCount] of [["windows", "exe", 4], ["macos", "dmg", 2], ["linux", "AppImage", 6]] as const) {
      const { primary, alternatives } = groupDownloadPackages(assets, os);
      expect(primary.map((item) => [item.arch, item.format])).toEqual([["x64", main], ["arm64", main]]);
      expect(alternatives).toHaveLength(otherCount);
      expect(new Set([...primary, ...alternatives])).toEqual(new Set(assets.filter((item) => item.os === os)));
    }
    const onlyArmFallback = assets.filter((asset) => !(asset.os === "linux" && asset.arch === "arm64" && asset.format === "AppImage"));
    expect(groupDownloadPackages(onlyArmFallback, "linux").primary.map((item) => [item.arch, item.format])).toEqual([
      ["x64", "AppImage"], ["arm64", "deb"],
    ]);
  });

  test("labels verified native evidence separately from published build artifacts in both locales", () => {
    const paths = { docs: "/docs/", changelog: "/changelog/" };
    for (const locale of ["en", "zh-CN"] as const) {
      const html = renderDownloadPage(locale, catalog(), paths);
      expect(html).toContain("Microsoft Edge WebView2 Runtime");
      expect(html).toContain("WebKitGTK 4.1");
      expect(html).toContain("Debian 13");
      expect(html).toContain(locale === "en" ? "not a minimum OS requirement" : "不是最低系统版本");
      expect(html).toContain(locale === "en" ? "not smoke-tested natively" : "尚未原生验证");
    }
  });

  test("filters primary and alternative packages without hiding other formats with a match", async () => {
    const asset = (os: string, arch: string) => ({ dataset: { os, arch }, hidden: false });
    const windowsX64 = asset("windows", "x64");
    const windowsArm = asset("windows", "arm64");
    const windowsAlternate = asset("windows", "x64");
    const mac = asset("macos", "arm64");
    const group = (assets: typeof windowsX64[]) => ({
      hidden: false, querySelector: () => assets.find((item) => !item.hidden),
    });
    const windows = group([windowsX64, windowsArm, windowsAlternate]);
    const macos = group([mac]);
    const alternatives = group([windowsAlternate]);
    const os = { value: "" };
    const arch = { value: "" };
    const empty = { hidden: true };
    let change = () => {};
    const controls = { hidden: true, addEventListener: (_: string, handler: () => void) => { change = handler; } };
    const queries = {
      "[data-download-controls]": controls,
      "[data-download-os]": os,
      "[data-download-arch]": arch,
      "[data-device-note]": { textContent: "Choose", dataset: {} },
      "[data-download-empty]": empty,
    };
    const all = {
      "[data-download-platform]": [windows, macos],
      "[data-download-alternatives]": [alternatives],
      "[data-download-asset]": [windowsX64, windowsArm, windowsAlternate, mac],
    };
    const document = { querySelector: () => ({
      querySelector: (selector: keyof typeof queries) => queries[selector],
      querySelectorAll: (selector: keyof typeof all) => all[selector],
    }) };
    const js = await Bun.file(new URL("./public/download.js", import.meta.url)).text();
    new Function("document", "navigator", js)(document, { userAgent: "Android Mobile" });
    expect(controls.hidden).toBe(false);
    os.value = "windows"; arch.value = "arm64"; change();
    expect([windows.hidden, windowsArm.hidden, alternatives.hidden, macos.hidden]).toEqual([false, false, true, true]);
    arch.value = "x64"; change();
    expect([windowsX64.hidden, windowsArm.hidden, alternatives.hidden, windowsAlternate.hidden]).toEqual([false, true, false, false]);
    os.value = "linux"; change();
    expect(empty.hidden).toBe(false);
  });
});
