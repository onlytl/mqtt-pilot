import { Radio } from "lucide-react";
import type { CSSProperties } from "react";
import { getAppIconPreset, type AppIconColor } from "../lib/appIcon";

interface AppIconProps {
  color: AppIconColor;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const iconSizes: Record<"sm" | "md" | "lg", { glyph: number; stroke: number }> = {
  sm: { glyph: 13, stroke: 2.0 },
  md: { glyph: 16, stroke: 1.9 },
  lg: { glyph: 20, stroke: 1.85 },
};

export function AppIcon({ color, size = "sm", className }: AppIconProps) {
  const preset = getAppIconPreset(color);
  const { glyph, stroke } = iconSizes[size];
  const style: CSSProperties = {
    backgroundColor: preset.bg,
    borderColor: preset.border,
    color: preset.fg,
  };

  return (
    <span
      className={`app-icon-badge is-${size}${className ? ` ${className}` : ""}`}
      style={style}
      aria-hidden="true"
    >
      <Radio size={glyph} strokeWidth={stroke} aria-hidden="true" />
    </span>
  );
}
