// Recolours the baked images on the home collage with the theme: the photo of me (.gr-me,
// components/collage/MePhoto.astro), the map card (.mapcard, components/collage/MapScrap.astro) and the cut-out
// stickers (img.sticker-art: trophy, cassette, book). The pixel maths lives in theme-recolour.ts.
//
// Default theme: the pages ship that theme's bake (the *-def files: scripts/bake-theme-default.mjs, npm run
// bake:theme, same maths), so the first paint is already right and nothing is recoloured for it. ?theme=lime shows
// the original lime bakes (data-lime); any other theme is recoloured here from those originals. While that runs on
// load, the head script in Base.astro has set <html data-recolour> (global.css hides these images) and this clears
// it, so a page opened in another theme never shows the default theme's images first.
//
// Photo:
// The photo is a three-stop gradient map: dark (bg) -> grape (surface) -> lime, with a lime sticker outline and
// a soft drop shadow baked around it (scripts/bake-photo-outline.mjs -> tanishq-grape-cut.*). On a theme switch
// this redoes that bake in a canvas, once, from the un-outlined photo (tanishq-grape.png):
//  - each pixel's lightness picks a point on a new ramp whose three stops take the theme's hues (dark: bg on dark
//    themes, ink on light ones; mid: surface; light: accent) at the ORIGINAL stops' lightness (OKLab L), so the
//    face keeps its shading in any theme (a pale palette can't wash it out or invert it);
//  - the outline is the silhouette dilated 3px in the accent, the shadow the theme's shadow colour.
// The result is set as the img (and <source>) URL. Nothing runs per frame: the zoomed collage paints a plain image,
// as before. Results are cached per theme.
// Photo tuning (DEFAULT_TUNE, PHOTO_TUNE per preset): olive's greens are kept low in chroma and its shadows lean into the purple
// page. Simultaneous contrast does the rest: a muted, near-grey green next to a purple surround (its complement)
// reads as clearly green, so the photo still looks olive without being as loud as the background.
//
// Map card: a dark baked OpenStreetMap image (scripts/map/render-card.mjs): near-black water, dim lime land. Each
// pixel's place between the water and land lightness is mapped onto the theme's bg-2 (water) -> surface (land),
// with land pushed apart from water when the two theme colours are too close in lightness to read as a map.
import { onTheme, rgbOf, type Theme } from './theme-vars';
import { PHOTO, lightnessMap, ramp, mapLut, recolourSticker, tuneFor, type Tune } from './theme-recolour';
import { BAKED_SPEC } from './theme-baked';

const { R, PAD, CSS_H, SHADOW } = PHOTO;
/** the lime original of a default-theme bake's URL (…/tanishq-grape-cut-def.webp -> …/tanishq-grape-cut.webp) */
const limeOf = (u: string) => u.replace(/-def(\.\w+)$/, '$1');

let srcImg: Promise<HTMLImageElement> | null = null;
function loadSrc(limeCutUrl: string) {
  return (srcImg ??= new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im); im.onerror = rej;
    im.src = limeCutUrl.replace(/tanishq-grape-cut\.\w+$/, 'tanishq-grape.png');
  }));
}

async function toUrl(c: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/webp', 0.9));
  if (!blob) throw new Error('toBlob failed');
  return URL.createObjectURL(blob);
}

async function bake(t: Theme, light: boolean, cutUrl: string, tune: Tune): Promise<string> {
  const im = await loadSrc(cutUrl);
  const ph = CSS_H * R, pw = Math.round((im.naturalWidth / im.naturalHeight) * ph);
  const W = pw + (PAD.l + PAD.r) * R, H = ph + (PAD.t + PAD.b) * R, ox = PAD.l * R, oy = PAD.t * R;
  // 1. the photo, scaled up and gradient-mapped
  const p = document.createElement('canvas'); p.width = pw; p.height = ph;
  const pc = p.getContext('2d', { willReadFrequently: true })!;
  pc.imageSmoothingQuality = 'high';
  pc.drawImage(im, 0, 0, pw, ph);
  const d = pc.getImageData(0, 0, pw, ph);
  lightnessMap(d.data, ramp(t, light, tune));
  pc.putImageData(d, 0, 0);
  // 2. the outline: the silhouette at the 3x3 grid of ±3px shifts, filled with the accent
  const o = document.createElement('canvas'); o.width = W; o.height = H;
  const oc = o.getContext('2d')!, s = 3 * R;
  for (const dy of [-s, 0, s]) for (const dx of [-s, 0, s]) oc.drawImage(p, ox + dx, oy + dy);
  oc.globalCompositeOperation = 'source-in';
  oc.fillStyle = t.accent; oc.fillRect(0, 0, W, H);
  // 3. shadow (canvas shadowBlur is 2 x sigma), outline, photo
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const cc = c.getContext('2d')!;
  const [r, g, b] = rgbOf(t.shadow);
  cc.shadowColor = `rgba(${r},${g},${b},${light ? 0.4 : 0.65})`;
  cc.shadowBlur = 2 * SHADOW.sigma * R; cc.shadowOffsetY = SHADOW.dy * R;
  cc.drawImage(o, 0, 0);
  cc.shadowColor = 'transparent';
  cc.drawImage(p, ox, oy);
  return toUrl(c);
}

/** Resolves once the img shows its new source (an <img> keeps painting the old one until then). */
const shown = (img: HTMLImageElement) => img.decode().catch(() => {});

/** Which images a spec shows: the shipped default-theme bake, the lime originals, or a live recolour of those. */
const pick = (spec: string) => (spec === BAKED_SPEC ? 'def' : spec ? 'bake' : 'lime');

const cache = new Map<string, Promise<string>>();
let want = '';

async function apply(t: Theme, spec: string, light: boolean) {
  const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.gr-me img'));
  want = spec;
  for (const img of imgs) {
    // remember the shipped (default theme) sources once
    const pic = img.parentElement?.tagName === 'PICTURE' ? img.parentElement : null;
    const sources = pic ? Array.from(pic.querySelectorAll('source')) : [];
    if (!img.dataset.defSrc) { img.dataset.defSrc = img.getAttribute('src') || ''; sources.forEach((s) => (s.dataset.defSrcset = s.getAttribute('srcset') || '')); }
    const lime = img.dataset.lime || limeOf(img.dataset.defSrc);
    const how = pick(spec);
    if (how !== 'bake') {
      sources.forEach((s) => s.setAttribute('srcset', how === 'def' ? s.dataset.defSrcset || '' : limeOf(s.dataset.defSrcset || '')));
      img.src = how === 'def' ? img.dataset.defSrc : lime;
      await shown(img);
      continue;
    }
    if (!cache.has(spec)) cache.set(spec, bake(t, light, lime, tuneFor(spec)));
    let url: string;
    try { url = await cache.get(spec)!; } catch { cache.delete(spec); return; }
    if (want !== spec) return; // switched again while baking
    sources.forEach((s) => s.setAttribute('srcset', url));
    img.src = url;
    await shown(img);
  }
}

/* ---- map card ---- */
const mapCache = new Map<string, Promise<string>>();
let mapWant = '';
const imgCache = new Map<string, Promise<HTMLImageElement>>();
const loadImg = (u: string) => {
  if (!imgCache.has(u)) imgCache.set(u, new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = u; }));
  return imgCache.get(u)!;
};

async function bakeMap(t: Theme, light: boolean, src: string): Promise<string> {
  const im = await loadImg(src);
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const cc = c.getContext('2d', { willReadFrequently: true })!;
  cc.drawImage(im, 0, 0);
  const d = cc.getImageData(0, 0, c.width, c.height);
  lightnessMap(d.data, mapLut(t, light), false);
  cc.putImageData(d, 0, 0);
  return toUrl(c);
}

async function applyMap(t: Theme, spec: string, light: boolean) {
  const cards = Array.from(document.querySelectorAll<HTMLElement>('.mapcard'));
  mapWant = spec;
  for (const el of cards) {
    // from the style attribute: the inline `background:` shorthand holds a var(), so its longhands read back empty,
    // and the computed one is `none` while data-recolour hides it
    if (el.dataset.defBg === undefined) el.dataset.defBg = ((el.getAttribute('style') || '').match(/url\(["']?([^"')]+)/) || [])[1] || '';
    if (!el.dataset.defBg) continue;
    const how = pick(spec);
    if (how === 'def') { el.style.backgroundImage = `url("${el.dataset.defBg}")`; continue; }
    const src = limeOf(el.dataset.defBg);
    if (!src) continue;
    if (how === 'lime') { await loadImg(src).catch(() => {}); el.style.backgroundImage = `url("${src}")`; continue; }
    if (!mapCache.has(spec)) mapCache.set(spec, bakeMap(t, light, src));
    let u: string;
    try { u = await mapCache.get(spec)!; } catch { mapCache.delete(spec); return; }
    if (mapWant !== spec) return;
    el.style.backgroundImage = `url(${u})`;
  }
}

/* ---- cut-out stickers (trophy, cassette, book: .sticker-art) ---- */
// Same gradient map as the photo (same ramp and tuning), so they read as one set: each pixel keeps its lightness and
// alpha (their baked drop shadows included) and takes the theme's hue for that lightness. The book only has its teal
// recoloured (theme-recolour.ts recolourTeal).
const stickerCache = new Map<string, Promise<string>>();
let stickerWant = '';

async function bakeSticker(t: Theme, light: boolean, src: string, tune: Tune): Promise<string> {
  const im = await loadImg(src);
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const cc = c.getContext('2d', { willReadFrequently: true })!;
  cc.drawImage(im, 0, 0);
  const d = cc.getImageData(0, 0, c.width, c.height);
  recolourSticker(d.data, src, t, light, tune);
  cc.putImageData(d, 0, 0);
  return toUrl(c);
}

async function applyStickers(t: Theme, spec: string, light: boolean) {
  stickerWant = spec;
  await Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>('img.sticker-art')).map(async (img) => {
    if (!img.dataset.defSrc) img.dataset.defSrc = img.getAttribute('src') || '';
    const lime = img.dataset.lime || img.dataset.defSrc;
    const how = pick(spec);
    if (how !== 'bake') { img.src = how === 'def' ? img.dataset.defSrc : lime; return shown(img); }
    const key = spec + '|' + lime;
    if (!stickerCache.has(key)) stickerCache.set(key, bakeSticker(t, light, lime, tuneFor(spec)));
    let u: string;
    try { u = await stickerCache.get(key)!; } catch { stickerCache.delete(key); return; }
    if (stickerWant === spec) { img.src = u; await shown(img); }
  }));
}

onTheme((colors, d) => {
  const light = d.mode === 'light';
  void Promise.allSettled([apply(colors, d.spec, light), applyMap(colors, d.spec, light), applyStickers(colors, d.spec, light)])
    .then(() => { if (want === d.spec) document.documentElement.removeAttribute('data-recolour'); });
});
// theme.ts sends theme:change on load too, so a page opened with ?theme= is recoloured as well.
