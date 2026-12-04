import { expect, it } from "vitest";
import { isPaletteColor, normalizeHex, PALETTE } from "../lib/colors";

it("offers 10 distinct colours", () => {
  expect(PALETTE).toHaveLength(10);
  expect(new Set(PALETTE.map((c) => c.hex)).size).toBe(10);
  expect(PALETTE.every((c) => normalizeHex(c.hex) === c.hex)).toBe(true);
});

it("normalises a hexadecimal input", () => {
  expect(normalizeHex("1E90FF")).toBe("#1e90ff");
  expect(normalizeHex(" #1e90ff ")).toBe("#1e90ff");
  expect(normalizeHex("#1e9")).toBe("#11ee99");
  for (const bad of ["", "#", "#12345", "#1234567", "blue", "#ggg000"]) expect(normalizeHex(bad), bad).toBeNull();
});

it("recognises a palette colour, uppercase included", () => {
  expect(isPaletteColor("#2563EB")).toBe(true);
  expect(isPaletteColor("#1e90ff")).toBe(false);
});
