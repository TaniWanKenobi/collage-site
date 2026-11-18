// The pixel maths behind the theme recolouring of the collage's baked images (pure: no DOM). Shared by the
// browser (scripts/theme-images.ts, a canvas per switch) and the build-time bake of the default theme
// (scripts/bake-theme-default.mjs, sharp), so the files painted on first load and a live switch give the same pixels.
// What each recolour does is described in theme-images.ts.
import { rgbOf, type Theme } from './theme-vars';

export const PHOTO = { R: 2, PAD: { l: 30, r: 30, t: 10, b: 50 }, CSS_H: 470, SHADOW: { dy: 18, sigma: 13 } }; // same as bake-photo-outline.mjs

/* ---- OKLab (to keep the photo's lightness while taking the theme's hue) ---- */
const lin = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const gam = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
export function toLab([r, g, b]: number[]) {
  const R_ = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R_ + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R_ + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R_ + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export function toRgb([L, a, b]: number[]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193263 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
    .map((c) => Math.max(0, Math.min(255, Math.round(gam(Math.max(0, Math.min(1, c)))))));
}

// The original ramp's three stops (measured from tanishq-grape.png): onyx, grape, lime-tint highlight.
const ORIG = [[21, 28, 24], [89, 81, 127], [212, 249, 149]].map(toLab);

// chroma multipliers per stop; midFromBg takes the mid-tones' hue from the page instead of the surface;
// lightRot turns the highlight hue (degrees in OKLab a/b; positive = towards yellow for greens)
export type Tune = { dark: number; mid: number; light: number; midFromBg?: boolean; lightRot?: number };
const PHOTO_TUNE: Record<string, Tune> = {
  // shadows and mid-tones in the page's purple, highlights a quiet, warmer (olive, not mint) green: on the purple
  // page the low-chroma green still reads as green (complementary contrast), it just doesn't shout
  olive: { dark: 1, mid: 0.6, light: 0.6, midFromBg: true, lightRot: 25 },
};
// Every other theme gets the same idea without the hue turn: shadows and mid-tones take the page's hue (so the
// photo sits in the page), highlights the accent at 60% chroma (it still reads as the accent next to the page).
const DEFAULT_TUNE: Tune = { dark: 1, mid: 0.6, light: 0.6, midFromBg: true };
export const tuneFor = (spec: string) => PHOTO_TUNE[spec] || DEFAULT_TUNE;

/** A 256-entry RGB lookup: original OKLab L (0..1 scaled to 0..255) -> theme colour. */
export function ramp(t: Theme, light: boolean, tune: Tune = DEFAULT_TUNE) {
  const hue = [light ? t.ink : t.bg, tune.midFromBg ? t.bg : t.surface, t.accent].map((h) => toLab(rgbOf(h)));
  if (tune.lightRot) {
    const r = (-tune.lightRot * Math.PI) / 180, [, a, b] = hue[2];
    hue[2] = [hue[2][0], a * Math.cos(r) - b * Math.sin(r), a * Math.sin(r) + b * Math.cos(r)];
  }
  // each stop: original lightness, theme a/b (chroma scaled a little for the dark stop so it stays near-neutral)
  const mul = [tune.dark, tune.mid, tune.light];
  const stops = ORIG.map((o, i) => [o[0], hue[i][1] * mul[i], hue[i][2] * mul[i]]);
  const lut = new Uint8ClampedArray(256 * 3);
  for (let k = 0; k < 256; k++) {
    const L = k / 255;
    let c: number[];
    if (L <= stops[0][0]) c = [L, stops[0][1], stops[0][2]];
    else if (L >= stops[2][0]) c = [L, stops[2][1], stops[2][2]];
    else {
      const [a, b] = L < stops[1][0] ? [stops[0], stops[1]] : [stops[1], stops[2]];
      const f = (L - a[0]) / (b[0] - a[0]);
      c = [L, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
    }
    lut.set(toRgb(c), k * 3);
  }
  return lut;
}

/** Map every pixel (RGBA, `px.length / 4` of them) through a lightness lookup, in place. */
export function lightnessMap(px: Uint8Array | Uint8ClampedArray, lut: Uint8ClampedArray, skipClear = true) {
  const cache = new Map<number, number>();
  for (let i = 0; i < px.length; i += 4) {
    if (skipClear && !px[i + 3]) continue;
    const key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
    let k = cache.get(key);
    if (k === undefined) { k = Math.round(Math.max(0, Math.min(1, toLab([px[i], px[i + 1], px[i + 2]])[0])) * 255); cache.set(key, k); }
    px[i] = lut[k * 3]; px[i + 1] = lut[k * 3 + 1]; px[i + 2] = lut[k * 3 + 2];
  }
}

/** Map card: each pixel's place between the baked water and land lightness -> theme bg-2 (water) .. surface (land). */
export function mapLut(t: Theme, light: boolean) {
  const Lw = toLab([14, 22, 13])[0], Ll = toLab([44, 66, 27])[0]; // the baked water and land (measured)
  const water = toLab(rgbOf(t.bg2)), land = toLab(rgbOf(t.surface));
  // keep at least .12 OKLab lightness between water and land so the coastline reads
  const gap = 0.12, dir = light ? -1 : 1; // land darker than water on light themes, lighter on dark ones
  if ((land[0] - water[0]) * dir < gap) land[0] = Math.max(0, Math.min(1, water[0] + dir * gap));
  const lut = new Uint8ClampedArray(256 * 3);
  for (let k = 0; k < 256; k++) {
    const f = (k / 255 - Lw) / (Ll - Lw); // 0 = water, 1 = land, beyond = brighter details
    const fc = Math.max(0, Math.min(1, f));
    lut.set(toRgb([water[0] + (land[0] - water[0]) * f, water[1] + (land[1] - water[1]) * fc, water[2] + (land[2] - water[2]) * fc]), k * 3);
  }
  return lut;
}

// The book is a full-colour print (cream pages, black halftone) with one teal accent (cover edges, the wrist): only
// that teal is recoloured, to the theme accent; everything else stays as printed. Pixels are weighted by how teal
// they are (OKLab hue near the teal's, chroma above the paper's), so the halftone edges blend.
const TEAL = toLab([24, 148, 170]); // measured
const TEAL_HUE = Math.atan2(TEAL[2], TEAL[1]);
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function recolourTeal(px: Uint8Array | Uint8ClampedArray, accent: string) {
  const A = toLab(rgbOf(accent));
  const cache = new Map<number, number[] | null>();
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    const key = (px[i] << 16) | (px[i + 1] << 8) | px[i + 2];
    let out = cache.get(key);
    if (out === undefined) {
      const [L, a, b] = toLab([px[i], px[i + 1], px[i + 2]]);
      const C = Math.hypot(a, b);
      let dh = Math.abs(Math.atan2(b, a) - TEAL_HUE); if (dh > Math.PI) dh = 2 * Math.PI - dh;
      const w = smooth(0.03, 0.07, C) * (1 - smooth(0.35, 0.7, dh));
      if (w < 0.01) out = null;
      else {
        const k = C / Math.hypot(TEAL[1], TEAL[2]); // keep the pixel's share of the teal's strength
        const tgt = [L + (A[0] - TEAL[0]) * 0.6, A[1] * k, A[2] * k];
        out = toRgb([L + (tgt[0] - L) * w, a + (tgt[1] - a) * w, b + (tgt[2] - b) * w]);
      }
      cache.set(key, out);
    }
    if (out) { px[i] = out[0]; px[i + 1] = out[1]; px[i + 2] = out[2]; }
  }
}

/** A cut-out sticker (trophy, cassette, book), in place: the book's teal only, the others the photo's gradient map. */
export function recolourSticker(px: Uint8Array | Uint8ClampedArray, src: string, t: Theme, light: boolean, tune: Tune) {
  if (/book/.test(src)) recolourTeal(px, t.accent);
  else lightnessMap(px, ramp(t, light, tune));
}
