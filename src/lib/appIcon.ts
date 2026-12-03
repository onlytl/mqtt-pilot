export type AppIconColor =
  | "default"
  | "dark"
  | "blue"
  | "teal"
  | "green"
  | "purple"
  | "orange"
  | "red"
  | "pink";

export interface AppIconColorPreset {
  value: AppIconColor;
  label: string;
  enLabel: string;
  bg: string;
  border: string;
  fg: string;
}

export const APP_ICON_COLOR_OPTIONS: readonly AppIconColorPreset[] = [
  {
    value: "default",
    label: "经典浅色",
    enLabel: "Classic Light",
    bg: "#ffffff",
    border: "#d4d4d8",
    fg: "#18181b",
  },
  {
    value: "dark",
    label: "深邃黑",
    enLabel: "Obsidian",
    bg: "#18181b",
    border: "#3f3f46",
    fg: "#ffffff",
  },
  {
    value: "blue",
    label: "海蓝",
    enLabel: "Ocean Blue",
    bg: "#2563eb",
    border: "#1d4ed8",
    fg: "#ffffff",
  },
  {
    value: "teal",
    label: "青碧",
    enLabel: "Teal",
    bg: "#0d9488",
    border: "#0f766e",
    fg: "#ffffff",
  },
  {
    value: "green",
    label: "翠绿",
    enLabel: "Emerald",
    bg: "#16a34a",
    border: "#15803d",
    fg: "#ffffff",
  },
  {
    value: "purple",
    label: "紫罗兰",
    enLabel: "Violet",
    bg: "#7c3aed",
    border: "#6d28d9",
    fg: "#ffffff",
  },
  {
    value: "orange",
    label: "橙色",
    enLabel: "Orange",
    bg: "#ea580c",
    border: "#c2410c",
    fg: "#ffffff",
  },
  {
    value: "red",
    label: "绯红",
    enLabel: "Crimson",
    bg: "#e11d48",
    border: "#be123c",
    fg: "#ffffff",
  },
  {
    value: "pink",
    label: "玫红",
    enLabel: "Magenta",
    bg: "#db2777",
    border: "#be185d",
    fg: "#ffffff",
  },
];

const presetById = new Map<AppIconColor, AppIconColorPreset>(
  APP_ICON_COLOR_OPTIONS.map((item) => [item.value, item]),
);

export function normalizeAppIconColor(value: unknown): AppIconColor {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase() as AppIconColor;
    if (presetById.has(normalized)) {
      return normalized;
    }
  }
  return "default";
}

export function getAppIconPreset(color: AppIconColor): AppIconColorPreset {
  return presetById.get(color) ?? APP_ICON_COLOR_OPTIONS[0]!;
}

/**
 * Generates an SVG data URI matching the official rounded-square Radio icon for the active color preset.
 */
export function buildAppIconSvgDataUri(color: AppIconColor): string {
  const preset = getAppIconPreset(color);
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    `<rect x="4" y="4" width="56" height="56" rx="13" fill="${preset.bg}" stroke="${preset.border}" stroke-width="2"/>`,
    `<g transform="translate(15 15) scale(1.4167)" fill="none" stroke="${preset.fg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">`,
    '<path d="M16.247 7.761a6 6 0 0 1 0 8.478"/>',
    '<path d="M19.075 4.933a10 10 0 0 1 0 14.134"/>',
    '<path d="M4.925 19.067a10 10 0 0 1 0-14.134"/>',
    '<path d="M7.753 16.239a6 6 0 0 1 0-8.478"/>',
    '<circle cx="12" cy="12" r="2"/>',
    "</g>",
    "</svg>",
  ].join("");
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
