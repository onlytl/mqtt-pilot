import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import enUS from "@astryxdesign/core/locales/en.generated.js";
import zhCN from "@astryxdesign/core/locales/zh-CN.generated.js";
import { Theme } from "@astryxdesign/core/theme";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { isMyGo } from "mygo-runtime";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { buildAppIconSvgDataUri } from "./lib/appIcon";
import { I18nProvider, SUPPORTED_LOCALES } from "./lib/i18n";
import {
  loadSettings,
  resolveMessageFontCss,
  resolveUiFontCss,
  saveSettings,
  type AppSettings,
} from "./lib/settings";
import { AppToastProvider } from "./lib/toast";
import { System } from "./mygo";

// Astryx ships precompiled styles. The generated theme module adds its CSS and fonts.
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import { defaultThemeSlug, themes } from "./astryx-themes";
import "./style.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing React root element");
}

function ThemedWorkspace() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  function updateSettings(patch: Partial<AppSettings>) {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }

  // Apply global font variables, density, animation toggle, and document language.
  useEffect(() => {
    const docEl = document.documentElement;
    docEl.dataset.animations = settings.animationsEnabled ? "on" : "off";
    docEl.dataset.density = settings.uiDensity;
    docEl.style.setProperty("--app-ui-font", resolveUiFontCss(settings.uiFont));
    docEl.style.setProperty("--app-message-font", resolveMessageFontCss(settings.messageFont));
    docEl.style.setProperty("--app-message-font-size", `${settings.messageFontSize}px`);
    docEl.lang = settings.language;
  }, [
    settings.animationsEnabled,
    settings.uiDensity,
    settings.uiFont,
    settings.messageFont,
    settings.messageFontSize,
    settings.language,
  ]);

  // Sync browser favicon and native desktop window/Dock icon when appIconColor changes.
  useEffect(() => {
    const iconUri = buildAppIconSvgDataUri(settings.appIconColor);
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      link.type = "image/svg+xml";
      document.head.appendChild(link);
    }
    link.href = iconUri;

    if (isMyGo()) {
      void System.setAppIconColor(settings.appIconColor).catch(() => {});
    }
  }, [settings.appIconColor]);

  // Sync developer mode to Go runtime, handle F12/Ctrl+Shift+I, and guard web context menu.
  useEffect(() => {
    const inDesktop = isMyGo();
    if (inDesktop) {
      void System.setDeveloperMode(settings.developerMode).catch(() => {});
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const isDevShortcut =
        event.key === "F12" ||
        ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "i");
      if (!isDevShortcut) return;

      if (!settings.developerMode) {
        event.preventDefault();
        return;
      }
      if (inDesktop) {
        event.preventDefault();
        void System.toggleDevTools().catch(() => {});
      }
    };

    const onContextMenu = (event: MouseEvent) => {
      if (inDesktop || settings.developerMode) return;
      const target = event.target as HTMLElement | null;
      const isEditable = Boolean(
        target?.closest('input, textarea, [contenteditable="true"], .cm-content'),
      );
      const hasSelection = Boolean(window.getSelection()?.toString().trim());
      if (!isEditable && !hasSelection) {
        event.preventDefault();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    if (!inDesktop) {
      window.addEventListener("contextmenu", onContextMenu);
    }
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (!inDesktop) {
        window.removeEventListener("contextmenu", onContextMenu);
      }
    };
  }, [settings.developerMode]);

  const localeEntry =
    SUPPORTED_LOCALES.find((item) => item.code === settings.language) ?? SUPPORTED_LOCALES[0]!;

  return (
    <InternationalizationProvider
      locale={localeEntry.astryxLocale}
      messages={{ "zh-CN": zhCN, en: enUS }}
    >
      <I18nProvider locale={settings.language}>
        <Theme theme={themes[defaultThemeSlug]} mode={settings.appearance}>
          <ToastViewport
            position={settings.notificationPosition}
            maxVisible={settings.notificationMaxVisible}
          >
            <AppToastProvider settings={settings}>
              <App settings={settings} onSettingsChange={updateSettings} />
            </AppToastProvider>
          </ToastViewport>
        </Theme>
      </I18nProvider>
    </InternationalizationProvider>
  );
}

createRoot(root).render(
  <StrictMode>
    <ThemedWorkspace />
  </StrictMode>,
);
