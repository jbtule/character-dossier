// Highlight color math (WCAG 2 contrast). Turns one picked color into the sheet's accent
// tokens for light and dark mode, nudging it until text in that color stays readable and
// choosing whichever text color reads best on top of it.

import { THEMES } from "./themes.js";

// Surfaces the highlight is drawn on, per mode. Defaults to the default theme's.
export const SURFACES = THEMES.default.surfaces;
export const TEXT_MIN = 4.5; // WCAG AA for body text

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (s) => typeof s === "string" && HEX.test(s);

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

export function luminance(hex) {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Mix `a` toward `b` by t (0 = a, 1 = b), in sRGB. */
export function mix(a, b, t) {
  const [x, y] = [rgb(a), rgb(b)];
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
}

/** Smallest step from `color` toward `target` that reaches `min` contrast against every background. */
export function ensureContrast(color, backgrounds, target, min = TEXT_MIN) {
  for (let t = 0; t <= 1; t += 0.02) {
    const c = mix(color, target, t);
    if (backgrounds.every((bg) => contrast(c, bg) >= min)) return c;
  }
  return target;
}

/** White or ink, whichever reads better on `bg`. */
export const textOn = (bg, ink = SURFACES.light.ink) => (contrast("#ffffff", bg) >= contrast(ink, bg) ? "#ffffff" : ink);

/**
 * Accent tokens for one picked color, each { light, dark }:
 * lead (text-safe accent), lead2 (tint), fill (the picked color itself, used as a background),
 * onLead (white or ink, whichever reads best on fill).
 */
export function highlightTokens(color, surfaces = SURFACES) {
  const out = { lead: {}, lead2: {}, fill: {}, onLead: {} };
  for (const [mode, s] of Object.entries(surfaces)) {
    const lead = ensureContrast(color, [s.bg, s.panel], mode === "light" ? "#000000" : "#ffffff");
    out.lead[mode] = lead;
    out.lead2[mode] = mode === "light" ? mix(lead, "#ffffff", 0.82) : mix(lead, s.bg, 0.7);
    out.fill[mode] = color;
    out.onLead[mode] = textOn(color, s.ink);
  }
  return out;
}

// Die icons are colored shapes on the sheet's panels. One whose color is this close to the panel
// (contrast below this) all but disappears, like a black setback die in dark mode, so it gets an
// outline. Bright, saturated dice a little above it still stand out by hue.
export const DIE_MIN = 1.7;

/** Which modes a die of this color needs an outline in: { light, dark }. */
export const dieEdges = (color, surfaces = SURFACES) => ({
  light: isHex(color) && contrast(color, surfaces.light.panel) < DIE_MIN,
  dark: isHex(color) && contrast(color, surfaces.dark.panel) < DIE_MIN,
});
