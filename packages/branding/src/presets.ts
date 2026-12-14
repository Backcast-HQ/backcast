/**
 * The accent presets offered in a brand's settings (ADR 0029): seeds spread around the hue wheel,
 * away from the alpenglow that marks targets and the status colors. Spruce is Contour's own.
 */
export const ACCENT_PRESETS = [
  { name: "Spruce", hex: "#1f4a3f" },
  { name: "Lagoon", hex: "#0f5e6b" },
  { name: "Harbor", hex: "#1d4f7a" },
  { name: "Indigo", hex: "#3b3f8f" },
  { name: "Plum", hex: "#5e2f6e" },
  { name: "Berry", hex: "#8a2350" },
  { name: "Olive", hex: "#4a5a23" },
  { name: "Graphite", hex: "#2f3438" },
] as const;

export type AccentPreset = (typeof ACCENT_PRESETS)[number];
