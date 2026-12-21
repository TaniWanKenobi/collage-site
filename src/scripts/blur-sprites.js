import { CSS_VAR } from './theme-vars';
// ?core=1 (A/B): the zoom world's blur effects become bitmaps.
//
// Why: during a flight the world is rastered at the camera's zoom (each re-made layer, two rasters per re-make, several
// re-makes per flight; zoom-camera.js worldMoved). Chrome rasters a CSS blur in device pixels at that scale, so a
// `0 14px 30px` shadow seen at zoom 10 on a 1.25x screen is a ~190 px Gaussian, re-run for every 256 px tile it
// touches; a drop-shadow filter is a blur pass over its element's whole box. Measured (collage only, no pages, 6
// flights): removing the world's box-shadows / filters cut the in-flight frame overrun ~2.0 s -> ~0.6 s and GPU busy
// in flight 67% -> 42%, with the same number of tiles rastered. The blurs were the cost, not the tiles.
// A blur is smooth (no fine detail), so a bitmap of it magnified looks the same as the blur drawn at full scale, and an
// image costs the rasteriser the same at zoom 1 or 12. So each blurred box-shadow / drop-shadow is drawn once into a
// canvas at about screen resolution (2D canvas shadowBlur: same Gaussian as CSS, sigma = blur / 2) and shown as a
// background image on a helper element; the CSS blur is switched off on the element itself.
//   box-shadow (outer, blur >= BLUR_MIN): a ring image around the border box (the box itself cut out, as CSS clips an
//     outer shadow to outside the border box), on an absolutely placed first child, so it moves, turns and fades with
//     its element. Inset and unblurred shadows stay CSS (cheap at any scale).
//   filter: drop-shadow(...) on an element that only paints a stretched background image (the tape strips): the image
//     and its shadows are drawn into one bitmap at the image's own resolution.
// Skipped (left as CSS, listed in window.__blurSprites.skipped): elements with overflow clipping (the ring would be
// clipped), static ones (no box for the helper to sit in), text shadows / filters on text. Section pages are not
// touched: they are rastered at or below 1:1 in a flight. Redone on a theme change.
const BLUR_MIN = 3;
const K = 1.5; // bitmap px per CSS px for shadow rings (the overview shows ~1.34 device px per CSS px)
const MAX_DIM = 2048;
// Off the main thread at load (?bsy=0 to turn off): toDataURL() read each canvas back from the GPU and PNG-encoded it
// synchronously, and all the rings were made in one idle callback, so at load the main thread was blocked 0.4-0.7 s
// at a time (the read-back waits behind everything else the GPU is doing then). Now each ring gets its own idle
// slice and is encoded with toBlob() (asynchronous) into a blob: URL. Same canvas, same PNG: the same pixels on screen.
const BSY = !/[?&]bsy=0(&|$)/.test(location.search);
// ?bqi=0 turns off. The bakes here and in tagline-halo.js waited for an idle slice with a 1.5 s timeout, so with someone
// scrolling from the start they ran mid-scroll anyway, and each one's toBlob() read its canvas back from the GPU on the
// main thread, waiting behind the scroll's frames: 60-300 ms long frames each, ~15 of them in the first seconds after
// load (counted). They now also wait until there has been no input for QUIET_MS. Until a bake lands, the element keeps
// its CSS shadow / filter: the same pixels (a CPU-backed canvas, which needs no readback, draws different ones: max
// 85/255 per channel, measured), only dearer to re-raster in a flight.
const BQI = !/[?&]bqi=0(&|$)/.test(location.search), QUIET_MS = 1500;
let lastIn = -1e9;
if (BQI) ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart'].forEach((ev) => {
  window.addEventListener(ev, () => { lastIn = performance.now(); }, { passive: true, capture: true });
});
export function quietIdle(fn) {
  const ric = window.requestIdleCallback || ((f) => setTimeout(f, 1));
  const tick = () => ric(() => {
    const q = performance.now() - lastIn;
    if (BQI && q < QUIET_MS) { setTimeout(tick, QUIET_MS - q + 50); return; }
    fn();
  }, { timeout: 1500 });
  tick();
}
const idleSlice = () => new Promise((res) => quietIdle(res));
const urlOf = (c) => (BSY ? new Promise((res) => c.toBlob((b) => res(b ? URL.createObjectURL(b) : c.toDataURL('image/png')), 'image/png')) : c.toDataURL('image/png'));

// Top-level comma split (colours like rgba(...) / color(srgb ...) contain commas or slashes).
export function splitTop(s) {
  const out = []; let d = 0, a = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') d++; else if (c === ')') d--; else if (c === ',' && !d) { out.push(s.slice(a, i).trim()); a = i + 1; }
  }
  out.push(s.slice(a).trim());
  return out.filter(Boolean);
}
// "color(srgb r g b / a)" (how Chrome computes color-mix) -> rgba(), which every canvas accepts.
function canvasColor(c) {
  const m = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.e-]+))?\)$/.exec(c);
  if (!m) return c;
  const v = (x) => Math.round(Math.min(1, Math.max(0, parseFloat(x))) * 255);
  return `rgba(${v(m[1])}, ${v(m[2])}, ${v(m[3])}, ${m[4] == null ? 1 : parseFloat(m[4])})`;
}
// One computed shadow: "<color> <x>px <y>px <blur>px [<spread>px] [inset]".
export function parseShadow(s) {
  const inset = /\binset\b/.test(s);
  s = s.replace(/\binset\b/, '').trim();
  let color = 'black', rest = s;
  const fm = /^((?:rgba?|hsla?|color|lab|lch|oklab|oklch|hwb)\([^)]*\))\s*(.*)$/.exec(s);
  if (fm) { color = fm[1]; rest = fm[2]; } else {
    const tm = /^(.*?)\s*((?:rgba?|color)\([^)]*\))$/.exec(s);
    if (tm) { color = tm[2]; rest = tm[1]; }
  }
  const n = (rest.match(/-?[\d.]+(?=px)/g) || []).map(Number);
  return { color: canvasColor(color), x: n[0] || 0, y: n[1] || 0, blur: n[2] || 0, spread: n[3] || 0, inset };
}
function alphaOf(c) {
  const m = /rgba?\(([^)]*)\)/.exec(canvasColor(c));
  if (!m) return c === 'transparent' ? 0 : 1;
  const p = m[1].split(/[\s,/]+/).filter(Boolean);
  return p.length > 3 ? parseFloat(p[3]) : 1;
}
// Corner radii in px ({x, y} each, top-left, top-right, bottom-right, bottom-left), grown by `grow` (spread).
function radii(cs, w, h, grow) {
  return ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map((p) => {
    const v = cs[p].split(/\s+/), px = (t, ref) => (/%$/.test(t) ? parseFloat(t) / 100 * ref : parseFloat(t) || 0);
    const rx = px(v[0], w), ry = px(v[1] || v[0], h);
    return rx > 0 || ry > 0 ? { x: Math.max(0, rx + grow), y: Math.max(0, ry + grow) } : { x: 0, y: 0 };
  });
}
function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
}
// ?rbk=0 turns off. theme.ts loads after the page and sends theme:change once (~1 s in) even when the colours are the
// ones the page already shows; that re-baked every sprite and the tagline halo a second time (counted: each bitmap
// baked and encoded twice in the first seconds). A bake now runs again only if a theme colour actually changed.
const RBK = !/[?&]rbk=0(&|$)/.test(location.search);
export const themeKey = () => { const cs = getComputedStyle(document.documentElement); return Object.values(CSS_VAR).map((v) => cs.getPropertyValue(v).trim()).join(','); };
export function bakeOnce(run) {
  let key = null;
  return () => {
    if (RBK) { const k = themeKey(); if (k === key) return; key = k; }
    run();
  };
}
export function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}
function helper(el, cs, m, url) {
  const i = document.createElement('i');
  i.className = 'zsh';
  i.setAttribute('aria-hidden', 'true');
  const W = el.offsetWidth, H = el.offsetHeight;
  i.style.cssText = `position:absolute;display:block;left:${-(m + parseFloat(cs.borderLeftWidth || '0'))}px;top:${-(m + parseFloat(cs.borderTopWidth || '0'))}px;` +
    `width:${W + 2 * m}px;height:${H + 2 * m}px;margin:0;padding:0;border:0;pointer-events:none;` +
    `background:url("${url}") 0 0 / 100% 100% no-repeat`;
  return i;
}

function boxRing(el, cs, list) {
  const W = el.offsetWidth, H = el.offsetHeight;
  let m = 2;
  list.forEach((s) => { m = Math.max(m, Math.abs(s.x) + 1.5 * s.blur + Math.max(0, s.spread) + 2, Math.abs(s.y) + 1.5 * s.blur + Math.max(0, s.spread) + 2); });
  m = Math.ceil(m);
  const k = Math.min(K, MAX_DIM / (W + 2 * m), MAX_DIM / (H + 2 * m));
  const c = canvasOf((W + 2 * m) * k, (H + 2 * m) * k), ctx = c.getContext('2d');
  const kx = c.width / (W + 2 * m), ky = c.height / (H + 2 * m); // exact, so the ring lines up with the box
  ctx.scale(kx, ky);
  const FAR = W + H + 4 * m + 100; // shape drawn off the canvas, its shadow offset back on: only the shadow lands
  // CSS paints the first shadow on top: draw in reverse.
  list.slice().reverse().forEach((s) => {
    ctx.save();
    ctx.shadowColor = s.color; ctx.shadowBlur = s.blur * k; ctx.shadowOffsetX = (s.x + FAR) * kx; ctx.shadowOffsetY = s.y * ky;
    ctx.fillStyle = '#000';
    rrect(ctx, m - s.spread - FAR, m - s.spread, W + 2 * s.spread, H + 2 * s.spread, radii(cs, W, H, s.spread));
    ctx.fill();
    ctx.restore();
  });
  // Cut the border box out (an outer shadow never shows under its own box). Behind an opaque background the cut is
  // 1 px smaller, so the ring's edge, magnified at high zoom, stays hidden under the element.
  const opaque = alphaOf(cs.backgroundColor) >= 1, inset = opaque ? 1 : 0;
  ctx.globalCompositeOperation = 'destination-out';
  rrect(ctx, m + inset, m + inset, W - 2 * inset, H - 2 * inset, radii(cs, W, H, -inset));
  ctx.fill();
  return { m, url: urlOf(c) };
}

function loadImg(src) {
  return new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
}
async function shadowedImage(el, cs, list, src) {
  const im = await loadImg(src);
  if (!im || !im.naturalWidth) return null;
  const W = el.offsetWidth, H = el.offsetHeight;
  let m = 2;
  // drop-shadow()'s third length is the standard deviation (box-shadow's is the blur radius, 2 sigma).
  list.forEach((s) => { m = Math.max(m, Math.abs(s.x) + 3 * s.blur + 2, Math.abs(s.y) + 3 * s.blur + 2); });
  m = Math.ceil(m);
  // The image's own resolution (the strip stays as sharp as the original), within reason.
  const k = Math.max(K, Math.min(4, im.naturalWidth / W, MAX_DIM / (W + 2 * m), MAX_DIM / (H + 2 * m)));
  let c = canvasOf((W + 2 * m) * k, (H + 2 * m) * k), ctx = c.getContext('2d');
  const kx = c.width / (W + 2 * m), ky = c.height / (H + 2 * m);
  ctx.drawImage(im, m * kx, m * ky, W * kx, H * ky);
  // Each drop-shadow applies to everything before it (filter chain order).
  list.forEach((s) => {
    const n = canvasOf(c.width, c.height), nx = n.getContext('2d');
    nx.shadowColor = s.color; nx.shadowBlur = 2 * s.blur * k; nx.shadowOffsetX = s.x * kx; nx.shadowOffsetY = s.y * ky;
    nx.drawImage(c, 0, 0);
    c = n; ctx = nx;
  });
  return { m, url: urlOf(c) };
}

// ?psh=0 turns off. The 3D models' poster stills on the collage (img.m3d-poster, components/Model3D.astro) had a CSS
// drop-shadow filter. In lite mode (set by the page itself after slow frames, data-lite="slow-frames") the poster is
// what shows, for good, and a fast wheel zoom re-ran that blur at every new zoom scale. Measured (lite, fast wheel,
// 8 s): frames over 100 ms 16-20 with the filter, 2-5 without it; every other filter in the world together cost less.
// The shadow is baked here from the image's own alpha (a drop-shadow is a blurred, tinted, offset copy of the
// alpha), shadow only, onto a helper placed just before the image; the image itself is untouched (same pixels, same
// sharpness). The helper follows the poster's fade and hide rules (global.css .m3d-psh).
const PSH = !/[?&]psh=0(&|$)/.test(location.search);
async function posterShadow(img, list) {
  if (!img.complete || !img.naturalWidth) { try { await img.decode(); } catch (e) { return null; } }
  if (!img.naturalWidth) return null;
  const W = img.offsetWidth, H = img.offsetHeight, s = list[0];
  if (!W || !H) return null;
  // object-fit: contain: where the picture sits in its box
  const r = Math.min(W / img.naturalWidth, H / img.naturalHeight), dw = img.naturalWidth * r, dh = img.naturalHeight * r;
  const dx = (W - dw) / 2, dy = (H - dh) / 2;
  const m = Math.ceil(Math.max(2, Math.abs(s.x) + 3 * s.blur + 2, Math.abs(s.y) + 3 * s.blur + 2));
  const k = Math.min(K, MAX_DIM / (W + 2 * m), MAX_DIM / (H + 2 * m));
  const c = canvasOf((W + 2 * m) * k, (H + 2 * m) * k), ctx = c.getContext('2d');
  const kx = c.width / (W + 2 * m), ky = c.height / (H + 2 * m), FAR = c.width + 100;
  ctx.shadowColor = s.color; ctx.shadowBlur = 2 * s.blur * k; ctx.shadowOffsetX = s.x * kx + FAR; ctx.shadowOffsetY = s.y * ky;
  ctx.drawImage(img, (m + dx) * kx - FAR, (m + dy) * ky, dw * kx, dh * ky); // the picture lands off the canvas: shadow only
  return { m, url: urlOf(c), before: true };
}

// ?pph=0 turns off. The photo album's polaroids (li.pol, styles/photos.css) each had filter: drop-shadow(0 12px 24px):
// the next cost after the posters on a fast wheel zoom (lite, 8 s: frames over 100 ms 6-9 -> 3-5, freeze time
// 1.2-2.4 s -> 0.6 s with it off). A polaroid's silhouette is its opaque paper card plus the rotated tape strips over its
// edge (each with its own small drop-shadow), so the shadow is baked from exactly that: card rectangle + tape images at
// their transforms and opacities, shadow only, on a helper behind the card (z-index -1 inside the li's stacking
// context). Hover / focus still use the CSS shadow (photos.css .pol-baked): it grows there, and the helper fades out.
// A polaroid whose box changes size later (container queries) gets its CSS filter back until the next bake.
const PPH = !/[?&]pph=0(&|$)/.test(location.search);
const TSH = !/[?&]tsh=0(&|$)/.test(location.search);
const matOf = (t) => { const m = /matrix\(([^)]+)\)/.exec(t); return m ? m[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0]; };
async function polShadow(el, list) {
  const W = el.offsetWidth, H = el.offsetHeight, s = list[0];
  if (!W || !H) return null;
  const tapes = [];
  for (const t of el.querySelectorAll(':scope > .tape')) {
    const tc = getComputedStyle(t), bg = /^url\("?([^")]+)"?\)$/.exec(tc.backgroundImage);
    if (!bg || tc.display === 'none' || tc.visibility === 'hidden') continue;
    const im = await loadImg(bg[1]);
    if (!im) return null;
    const fs = tc.filter === 'none' ? [] : (tc.filter.match(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g) || []).map((f) => parseShadow(f.slice(12, -1)));
    const [ox, oy] = tc.transformOrigin.split(' ').map(parseFloat);
    tapes.push({ el: t, im, x: t.offsetLeft, y: t.offsetTop, w: t.offsetWidth, h: t.offsetHeight, mat: matOf(tc.transform), ox, oy, op: parseFloat(tc.opacity), fs });
  }
  let over = 0; tapes.forEach((t) => { over = Math.max(over, -t.x, -t.y, t.x + t.w - W, t.y + t.h - H, t.w); });
  const m = Math.ceil(Math.max(Math.abs(s.x), Math.abs(s.y)) + 3 * s.blur + 2 + over);
  const k = Math.min(K, MAX_DIM / (W + 2 * m), MAX_DIM / (H + 2 * m));
  const sil = canvasOf((W + 2 * m) * k, (H + 2 * m) * k), sx = sil.getContext('2d');
  const kx = sil.width / (W + 2 * m), ky = sil.height / (H + 2 * m);
  sx.setTransform(kx, 0, 0, ky, 0, 0);
  sx.fillStyle = '#000'; sx.fillRect(m, m, W, H); // the paper card (opaque)
  for (const t of tapes) {
    const [a, b, c, d, e, f] = t.mat;
    sx.save();
    sx.globalAlpha = t.op;
    // CSS: the filter runs in the strip's own space, then its transform (about transform-origin) places it
    t.fs.forEach((q) => { sx.shadowColor = q.color; sx.shadowBlur = 2 * q.blur * k; sx.shadowOffsetX = (a * q.x + c * q.y) * kx; sx.shadowOffsetY = (b * q.x + d * q.y) * ky; });
    sx.transform(1, 0, 0, 1, m + t.x + t.ox, m + t.y + t.oy);
    sx.transform(a, b, c, d, e, f);
    sx.drawImage(t.im, -t.ox, -t.oy, t.w, t.h);
    sx.restore();
  }
  const out = canvasOf(sil.width, sil.height), ox = out.getContext('2d'), FAR = out.width + 100;
  ox.shadowColor = s.color; ox.shadowBlur = 2 * s.blur * k; ox.shadowOffsetX = s.x * kx + FAR; ox.shadowOffsetY = s.y * ky;
  ox.drawImage(sil, -FAR, 0); // silhouette off the canvas: shadow only
  // ?tsh=0 turns off. Each tape strip's own small drop-shadow (global.css .tape) was a live filter too, one more
  // re-blurred surface per strip on every zoom frame. Baked here into one layer over the card, under the strips: each
  // strip drawn off the canvas at its transform and opacity, so only its shadow lands.
  let front = null;
  const ts = TSH ? tapes.filter((t) => t.fs.length === 1) : [];
  if (ts.length && ts.length === tapes.filter((t) => t.fs.length).length) {
    const fc = canvasOf(sil.width, sil.height), fx = fc.getContext('2d'), F2 = fc.width * 4 + 1000;
    fx.setTransform(kx, 0, 0, ky, 0, 0);
    for (const t of ts) {
      const [a, b, c, d, e, f] = t.mat, q = t.fs[0];
      fx.save();
      fx.globalAlpha = t.op;
      fx.shadowColor = q.color; fx.shadowBlur = 2 * q.blur * k;
      fx.shadowOffsetX = (a * q.x + c * q.y) * kx + F2 * kx; fx.shadowOffsetY = (b * q.x + d * q.y) * ky;
      fx.transform(1, 0, 0, 1, m + t.x + t.ox - F2, m + t.y + t.oy);
      fx.transform(a, b, c, d, e, f);
      fx.drawImage(t.im, -t.ox, -t.oy, t.w, t.h);
      fx.restore();
    }
    front = { url: urlOf(fc), tapes: ts.map((t) => t.el) };
  }
  return { m, url: urlOf(out), cls: 'pol-baked', z: -1, w: W, h: H, front };
}

export function initBlurSprites(world) {
  if (!world) return;
  const state = { made: [], skipped: [], ms: 0 };
  window.__blurSprites = state;
  let gen = 0, rebake = 0;
  // A baked polaroid whose box changed size: its CSS shadow comes back at once, and everything is re-baked once quiet.
  const ro = PPH && window.ResizeObserver ? new ResizeObserver((entries) => {
    let changed = false;
    for (const en of entries) {
      const r = state.made.find((x) => x.el === en.target);
      if (!r || !r.cls || (en.target.offsetWidth === r.w && en.target.offsetHeight === r.h)) continue;
      r.el.classList.remove(r.cls); r.helper.style.display = 'none'; changed = true;
    }
    if (changed && !rebake) { rebake = 1; quietIdle(() => { rebake = 0; run(); }); }
  }) : null;
  function undo() {
    if (ro) ro.disconnect();
    state.made.forEach((r) => { if (r.url && r.url.startsWith('blob:')) URL.revokeObjectURL(r.url); r.helper.remove(); if (r.cls) r.el.classList.remove(r.cls); r.el.style.boxShadow = r.prev.boxShadow; r.el.style.filter = r.prev.filter; r.el.style.backgroundImage = r.prev.backgroundImage; });
    state.made = []; state.skipped = [];
  }
  async function run() {
    const my = ++gen, t0 = performance.now();
    undo();
    const jobs = [];
    world.querySelectorAll('*').forEach((el) => {
      if (PPH && el.classList.contains('pol') && el.querySelector(':scope > .pol-link')) {
        const cs = getComputedStyle(el), fs = cs.filter.match(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g) || [];
        const paper = alphaOf(getComputedStyle(el.querySelector(':scope > .pol-link')).backgroundColor) >= 1;
        if (fs.length === 1 && cs.filter.replace(fs[0], '').trim() === '' && paper && el.offsetWidth) {
          const list = [parseShadow(fs[0].slice(12, -1))];
          jobs.push(async () => { const r = await polShadow(el, list); return r && { el, r, set: {} }; });
        }
        return;
      }
      if (el.closest('.zpage') || el.classList.contains('zsh') || el.closest('.zsh') || el instanceof SVGElement) return;
      const cs = getComputedStyle(el);
      const W = el.offsetWidth, H = el.offsetHeight;
      const name = el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
      if (cs.boxShadow !== 'none') {
        const all = splitTop(cs.boxShadow).map(parseShadow);
        const blur = all.filter((s) => !s.inset && s.blur >= BLUR_MIN), keep = splitTop(cs.boxShadow).filter((s, i) => !(all[i] && !all[i].inset && all[i].blur >= BLUR_MIN));
        if (blur.length) {
          const why = !W || !H ? 'no box' : cs.position === 'static' ? 'static' : cs.overflowX !== 'visible' || cs.overflowY !== 'visible' ? 'overflow' : cs.display === 'inline' ? 'inline' : '';
          if (why) state.skipped.push(name + ' box-shadow (' + why + ')');
          else jobs.push(() => { const r = boxRing(el, cs, blur); return { el, r, set: { boxShadow: keep.length ? keep.join(', ') : 'none' } }; });
        }
      }
      if (cs.filter !== 'none') {
        const fs = cs.filter.match(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g) || [];
        const only = fs.length && cs.filter.replace(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g, '').trim() === '';
        const bg = /^url\("?([^")]+)"?\)$/.exec(cs.backgroundImage);
        const bare = !el.children.length && !el.textContent.trim();
        if (PSH && only && fs.length === 1 && el instanceof HTMLImageElement && el.classList.contains('m3d-poster') && cs.objectFit === 'contain' && cs.position === 'absolute' && W && H) {
          const list = fs.map((f) => parseShadow(f.slice(12, -1)));
          jobs.push(async () => { const r = await posterShadow(el, list); return r && { el, r, set: { filter: 'none' } }; });
        } else if (only && bg && bare && cs.backgroundSize === '100% 100%' && W && H && cs.position !== 'static') {
          const list = fs.map((f) => parseShadow(f.slice(12, -1)));
          jobs.push(async () => { const r = await shadowedImage(el, cs, list, bg[1]); return r && { el, r, set: { filter: 'none', backgroundImage: 'none' } }; });
        } else state.skipped.push(name + ' filter ' + cs.filter.slice(0, 40));
      }
      if (cs.textShadow !== 'none') state.skipped.push(name + ' text-shadow');
    });
    for (const job of jobs) {
      if (BSY) { await idleSlice(); if (my !== gen) return; }
      const o = await job();
      if (o) o.r.url = await o.r.url;
      if (my !== gen) return;
      if (!o) continue;
      const cs = getComputedStyle(o.el);
      const h = helper(o.el, cs, o.r.m, o.r.url);
      const prev = { boxShadow: o.el.style.boxShadow, filter: o.el.style.filter, backgroundImage: o.el.style.backgroundImage };
      if (o.r.before) { // a sibling just under the image (an <img> has no children), in the same box
        h.classList.add('m3d-psh');
        h.style.left = (o.el.offsetLeft - o.r.m) + 'px'; h.style.top = (o.el.offsetTop - o.r.m) + 'px';
        o.el.before(h);
      } else o.el.prepend(h);
      if (o.r.z) h.style.zIndex = String(o.r.z);
      if (o.r.cls) {
        // No fade at bake time: the CSS filter goes off in the same frame the bitmap appears. (With the .pol filter
        // transition, a polaroid on a not-yet-shown page kept its live filter: that transition never ran to the end.)
        const tr = o.el.style.transition;
        o.el.style.transition = 'none';
        o.el.classList.add(o.r.cls);
        void getComputedStyle(o.el).filter;
        o.el.style.transition = tr;
        if (ro) ro.observe(o.el);
      }
      Object.assign(o.el.style, o.set);
      state.made.push({ el: o.el, helper: h, prev, url: o.r.url, cls: o.r.cls, w: o.r.w, h: o.r.h });
      if (o.r.front) {
        const fu = await o.r.front.url;
        if (my !== gen) return;
        const fh = helper(o.el, cs, o.r.m, fu);
        fh.style.zIndex = '2'; fh.classList.add('zsh-front');
        o.r.front.tapes[0].before(fh); // same z-index as the strips, earlier in the DOM: under them, over the card
        o.el.classList.add('pol-tapes-baked');
        state.made.push({ el: o.el, helper: fh, prev: { boxShadow: o.el.style.boxShadow, filter: o.el.style.filter, backgroundImage: o.el.style.backgroundImage }, url: fu, cls: 'pol-tapes-baked' });
      }
    }
    state.ms = Math.round(performance.now() - t0);
  }
  const once = bakeOnce(run);
  const go = () => quietIdle(once);
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  window.addEventListener('theme:change', go);
}
