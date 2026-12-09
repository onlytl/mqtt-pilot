import { describe, expect, test } from "bun:test";
import {
  buildGitHubIssueUrl,
  DEFAULT_SETTINGS,
  formatStorageBytes,
  formatSupportInfoText,
  loadSettings,
  sanitizeWorkspaceJsonForExport,
  SETTINGS_STORAGE_KEY,
} from "./settings";
import { formatJsonPayload, formatTimestamp, generateDefaultClientId } from "./mqttTopic";

describe("settings & support info helpers", () => {
  test("clamps and sanitizes persisted AppSettings values", () => {
    const mockStore: Record<string, string> = {};
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => (k in mockStore ? mockStore[k]! : null),
        setItem: (k: string, v: string) => {
          mockStore[k] = v;
        },
        removeItem: (k: string) => {
          delete mockStore[k];
        },
      },
    });
    try {
      mockStore[SETTINGS_STORAGE_KEY] = JSON.stringify({
        messageFontSize: 40,
        uiDensity: "compact",
        timestampFormat: "timeMs",
        longPayloadThreshold: 500,
        jsonIndent: 4,
        defaultProtocolVersion: "3.1.1",
        defaultKeepAlive: 999999,
        defaultConnectTimeout: 0,
        defaultClientIdPrefix: "  edge-  ",
        publishShortcutMode: "enter",
        clearPayloadAfterPublish: true,
        defaultPublishQos: 2,
        restoreTabsOnStartup: false,
        autoReconnectLastActive: true,
      });

      const loaded = loadSettings();
      expect(loaded.messageFontSize).toBe(16);
      expect(loaded.uiDensity).toBe("compact");
      expect(loaded.timestampFormat).toBe("timeMs");
      expect(loaded.longPayloadThreshold).toBe(1000);
      expect(loaded.jsonIndent).toBe(4);
      expect(loaded.defaultProtocolVersion).toBe("3.1.1");
      expect(loaded.defaultKeepAlive).toBe(65535);
      expect(loaded.defaultConnectTimeout).toBe(1);
      expect(loaded.defaultClientIdPrefix).toBe("edge-");
      expect(loaded.publishShortcutMode).toBe("enter");
      expect(loaded.clearPayloadAfterPublish).toBe(true);
      expect(loaded.defaultPublishQos).toBe(2);
      expect(loaded.restoreTabsOnStartup).toBe(false);
      expect(loaded.autoReconnectLastActive).toBe(true);

      delete mockStore[SETTINGS_STORAGE_KEY];
      expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  test("formats support info text and builds pre-filled GitHub issue URL", () => {
    const text = formatSupportInfoText(
      {
        version: "0.2.1",
        os: "Windows",
        arch: "amd64",
        goVersion: "go1.27.3",
        mygoVersion: "v0.11.1",
        gitCommit: "a7e4a50",
        dbSizeBytes: 2 * 1024 * 1024,
        schemaVersion: 12,
        connectionCount: 4,
        subscriptionCount: 9,
        messageCount: 120,
        templateCount: 3,
      },
      DEFAULT_SETTINGS,
      { webViewSummary: "Edge WebView2 132.0", screenInfo: "2560x1440 @ 2x" },
    );

    expect(text).toContain("MQTT Pilot v0.2.1");
    expect(text).toContain("Go: go1.27.3");
    expect(text).toContain("MyGo: v0.11.1");
    expect(text).toContain("WebView: Edge WebView2 132.0");
    expect(text).toContain("Display: 2560x1440 @ 2x");
    expect(text).toContain("Preferences: locale=zh-CN");
    expect(text).not.toContain("DB Schema:");
    expect(text).not.toContain("Workspace:");

    const url = buildGitHubIssueUrl("https://github.com/onlytl/mqtt-pilot", text);
    expect(url).toContain("https://github.com/onlytl/mqtt-pilot/issues/new?body=");
    expect(decodeURIComponent(url)).toContain("MQTT Pilot v0.2.1");
  });

  test("sanitizes secrets in preview JSON export without altering non-secrets", () => {
    const raw = JSON.stringify({
      connections: [
        {
          name: "Prod",
          password: "secret-pass",
          wsHeaders: [
            { key: "Authorization", value: "Bearer 123" },
            { key: "X-Region", value: "cn-east" },
          ],
          connectUserProperties: [{ key: "apiToken", value: "tok_abc" }],
        },
      ],
    });
    const sanitized = sanitizeWorkspaceJsonForExport(raw);
    expect(sanitized).not.toContain("secret-pass");
    expect(sanitized).not.toContain("Bearer 123");
    expect(sanitized).not.toContain("tok_abc");
    expect(sanitized).toContain("***REDACTED***");
    expect(sanitized).toContain("cn-east");
  });

  test("supports timestamp formats, json indent, byte formatter, and client id prefix", () => {
    const sampleMs = new Date(2026, 0, 2, 15, 4, 5, 89).getTime();
    expect(formatTimestamp(sampleMs, "timeMs")).toBe("15:04:05.089");
    expect(formatTimestamp(sampleMs, "relative", "en-US", sampleMs + 45_000)).toBe("45s ago");
    expect(formatTimestamp(sampleMs, "relative", "zh-CN", sampleMs + 120_000)).toBe("2分钟前");

    const indented = formatJsonPayload('{"a":1}', 4);
    expect(indented.valid).toBe(true);
    expect(indented.formatted).toBe('{\n    "a": 1\n}');

    expect(formatStorageBytes(1536)).toBe("1.5 KB");
    expect(generateDefaultClientId("iot-")).toMatch(/^iot-[a-z0-9]{8}$/);
  });
});
