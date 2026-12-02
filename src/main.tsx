import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import enUS from "@astryxdesign/core/locales/en.generated.js";
import zhCN from "@astryxdesign/core/locales/zh-CN.generated.js";
import { Theme } from "@astryxdesign/core/theme";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { I18nProvider, SUPPORTED_LOCALES } from "./lib/i18n";
import {
  loadSettings,
  resolveMessageFontCss,
  resolveUiFontCss,
  saveSettings,
  type AppSettings,
} from "./lib/settings";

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

  // Apply global font variables, animation toggle, and document language.
  useEffect(() => {
    const docEl = document.documentElement;
    docEl.dataset.animations = settings.animationsEnabled ? "on" : "off";
    docEl.style.setProperty("--app-ui-font", resolveUiFontCss(settings.uiFont));
    docEl.style.setProperty("--app-message-font", resolveMessageFontCss(settings.messageFont));
    docEl.lang = settings.language;
  }, [settings.animationsEnabled, settings.uiFont, settings.messageFont, settings.language]);

  const localeEntry =
    SUPPORTED_LOCALES.find((item) => item.code === settings.language) ?? SUPPORTED_LOCALES[0]!;

  return (
    <InternationalizationProvider
      locale={localeEntry.astryxLocale}
      messages={{ "zh-CN": zhCN, en: enUS }}
    >
      <I18nProvider locale={settings.language}>
        <Theme theme={themes[defaultThemeSlug]} mode={settings.appearance}>
          <ToastViewport position="bottomEnd" maxVisible={3}>
            <App settings={settings} onSettingsChange={updateSettings} />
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
