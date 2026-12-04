/** Colours offered to tell instances apart (readable in light and dark themes). */
export const PALETTE = [
  { hex: "#2563eb", name: "Blue" },
  { hex: "#0891b2", name: "Cyan" },
  { hex: "#0d9488", name: "Teal" },
  { hex: "#16a34a", name: "Green" },
  { hex: "#ca8a04", name: "Mustard" },
  { hex: "#ea580c", name: "Orange" },
  { hex: "#dc2626", name: "Red" },
  { hex: "#db2777", name: "Pink" },
  { hex: "#7c3aed", name: "Purple" },
  { hex: "#64748b", name: "Slate" },
] as const;

/** `1E90FF`, `#1e90ff`, `#1e9` → `#1e90ff`; `null` if it is not a hexadecimal colour. */
export function normalizeHex(value: string): string | null {
  const raw = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{6}$/.test(raw)) return `#${raw}`;
  if (/^[0-9a-f]{3}$/.test(raw)) return `#${[...raw].map((c) => c + c).join("")}`;
  return null;
}

export function isPaletteColor(hex: string): boolean {
  return PALETTE.some((c) => c.hex === hex.toLowerCase());
}
