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
  return { m, url: c.toDataURL('image/png') };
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
  return { m, url: c.toDataURL('image/png') };
}

export function initBlurSprites(world) {
  if (!world) return;
  const state = { made: [], skipped: [], ms: 0 };
  window.__blurSprites = state;
  let gen = 0;
  function undo() {
    state.made.forEach((r) => { r.helper.remove(); r.el.style.boxShadow = r.prev.boxShadow; r.el.style.filter = r.prev.filter; r.el.style.backgroundImage = r.prev.backgroundImage; });
    state.made = []; state.skipped = [];
  }
  async function run() {
    const my = ++gen, t0 = performance.now();
    undo();
    const jobs = [];
    world.querySelectorAll('*').forEach((el) => {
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
        if (only && bg && bare && cs.backgroundSize === '100% 100%' && W && H && cs.position !== 'static') {
          const list = fs.map((f) => parseShadow(f.slice(12, -1)));
          jobs.push(async () => { const r = await shadowedImage(el, cs, list, bg[1]); return r && { el, r, set: { filter: 'none', backgroundImage: 'none' } }; });
        } else state.skipped.push(name + ' filter ' + cs.filter.slice(0, 40));
      }
      if (cs.textShadow !== 'none') state.skipped.push(name + ' text-shadow');
    });
    for (const job of jobs) {
      const o = await job();
      if (my !== gen) return;
      if (!o) continue;
      const cs = getComputedStyle(o.el);
      const h = helper(o.el, cs, o.r.m, o.r.url);
      const prev = { boxShadow: o.el.style.boxShadow, filter: o.el.style.filter, backgroundImage: o.el.style.backgroundImage };
      o.el.prepend(h);
      Object.assign(o.el.style, o.set);
      state.made.push({ el: o.el, helper: h, prev });
    }
    state.ms = Math.round(performance.now() - t0);
  }
  const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1));
  const go = () => idle(() => { run(); }, { timeout: 1500 });
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  window.addEventListener('theme:change', go);
}
