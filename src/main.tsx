import { Theme } from "@astryxdesign/core/theme";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// Astryx ships precompiled styles. The generated theme module adds its CSS and fonts.
import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import { defaultThemeSlug, themes } from "./astryx-themes";
import "./style.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing React root element");
}

createRoot(root).render(
  <StrictMode>
    <Theme theme={themes[defaultThemeSlug]}>
      <App />
    </Theme>
  </StrictMode>,
);
