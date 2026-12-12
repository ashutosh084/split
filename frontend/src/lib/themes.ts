import type { PaletteId, ThemeId } from "./api";

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  badge: string;
  description: string;
  fontLabel: string;
  shapeLabel: string;
}

export const DEFAULT_THEME: ThemeId = "tactical";

export const THEMES: ThemeDefinition[] = [
  {
    id: "tactical",
    name: "Tactical HUD",
    badge: "DEFAULT",
    description:
      "Retro-monochrome terminal aesthetic with sharp corners, monospace typography, bracketed labels, and subtle CRT scanlines.",
    fontLabel: "Share Tech Mono",
    shapeLabel: "Sharp 0px",
  },
  {
    id: "material-you",
    name: "Material You",
    badge: "M3",
    description:
      "Modern Material Design 3 surfaces with rounded cards, pill buttons, tonal elevation, and clean sans-serif typography.",
    fontLabel: "Plus Jakarta Sans",
    shapeLabel: "Rounded Pill",
  },
];

export function isValidTheme(value: unknown): value is ThemeId {
  return value === "tactical" || value === "material-you";
}

/**
 * Strips tactical `[ ... ]` HUD brackets when rendering in Material You mode.
 */
export function formatLabel(tacticalLabel: string, theme: ThemeId): string {
  if (theme === "tactical") return tacticalLabel;
  return tacticalLabel.replace(/^\[\s*/, "").replace(/\s*\]$/, "");
}

export interface PaletteDefinition {
  id: PaletteId;
  name: string;
  swatchHex: string;
  bgHex: string;
}

export const DEFAULT_PALETTE: PaletteId = "phosphor-green";

export const PALETTES: PaletteDefinition[] = [
  {
    id: "phosphor-green",
    name: "Phosphor Green",
    swatchHex: "#4ade80",
    bgHex: "#091208",
  },
  {
    id: "amber-crt",
    name: "Amber CRT",
    swatchHex: "#fbbf24",
    bgHex: "#120d05",
  },
  {
    id: "cyber-cyan",
    name: "Cyber Cyan",
    swatchHex: "#22d3ee",
    bgHex: "#061117",
  },
  {
    id: "royal-violet",
    name: "Royal Violet",
    swatchHex: "#a78bfa",
    bgHex: "#0d0816",
  },
  {
    id: "cobalt-blue",
    name: "Cobalt Blue",
    swatchHex: "#60a5fa",
    bgHex: "#060d18",
  },
];

export function isValidPalette(value: unknown): value is PaletteId {
  return (
    value === "phosphor-green" ||
    value === "amber-crt" ||
    value === "cyber-cyan" ||
    value === "royal-violet" ||
    value === "cobalt-blue"
  );
}
