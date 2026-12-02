import { InternationalizationProvider } from "@astryxdesign/core/i18n";
import zhCN from "@astryxdesign/core/locales/zh-CN.generated.js";
import { Theme } from "@astryxdesign/core/theme";
import { ToastViewport } from "@astryxdesign/core/Toast";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import type { Appearance } from "./components/SettingsDialog";

// Astryx ships precompiled styles. The generated theme module adds its CSS and fonts.
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import { defaultThemeSlug, themes } from "./astryx-themes";
import "./style.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing React root element");
}

const appearanceKey = "mqtt-pilot.appearance";

function ThemedWorkspace() {
  const [appearance, setAppearance] = useState<Appearance>(() => {
    try {
      const saved = localStorage.getItem(appearanceKey);
      if (saved === "light" || saved === "dark") return saved;
    } catch {
      // The default is also available when storage is disabled.
    }
    return "system";
  });

  function changeAppearance(value: Appearance) {
    setAppearance(value);
    try {
      localStorage.setItem(appearanceKey, value);
    } catch {
      // The selection still applies to the current window.
    }
  }

  return (
    <Theme theme={themes[defaultThemeSlug]} mode={appearance}>
      <ToastViewport position="bottomEnd" maxVisible={3}>
        <App appearance={appearance} onAppearanceChange={changeAppearance} />
      </ToastViewport>
    </Theme>
  );
}

createRoot(root).render(
  <StrictMode>
    <InternationalizationProvider locale="zh-CN" messages={{ "zh-CN": zhCN }}>
      <ThemedWorkspace />
    </InternationalizationProvider>
  </StrictMode>,
);
