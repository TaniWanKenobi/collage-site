// ?core=1 (A/B): the Tagline's halo (Tagline.astro: two drop-shadow(0 0 1px var(--bg)) filters on each span of the
// 118 px outlined line) as a bitmap per word.
//
// Why: the line is in view on every flight home, and a filter is a blur pass over the span's whole box in device
// pixels at the camera's zoom, re-run on every world re-raster (zoom-camera.js worldMoved). Measured (collage only, no
// pages, 3 runs): switching just that filter off cut the in-flight frame overrun a further ~25% on top of the other
// blur sprites (blur-sprites.js). The halo is smooth, so a bitmap of it magnified looks the same as the blur re-run.
// Same pixels: a drop-shadow chain is content over S1 over S2 (Si = the shadow of everything before it), so the bitmap
// holds S1 over S2 only, drawn from the same stroked glyphs (2D canvas strokeText, same font, letter-spacing and
// stroke width), and sits behind the live text (z-index -1 in the isolated span). The text itself stays live.
// Words are the fixed kinds list; each is drawn once and cached. Redone on a theme change (the halo is var(--bg)).
// Known difference: on hover the line's fill turns 14% accent, and the CSS filter then also haloed that faint fill;
// the bitmap halo is of the stroke only.
import { splitTop, parseShadow, canvasOf, bakeOnce, quietIdle } from './blur-sprites.js';

const K = 3; // bitmap px per CSS px (the halo is a 1 px-sigma blur: smooth, so magnifying it is invisible)
// ?bsy=0 turns off (see blur-sprites.js): the words not on screen yet are baked one per idle slice and encoded with
// toBlob() (asynchronous) instead of all at once with toDataURL(), which blocked the main thread for 0.25-0.4 s at load.
const BSY = !/[?&]bsy=0(&|$)/.test(location.search);
// ?hsy=0 turns off. The words on screen were baked with toDataURL(): a synchronous PNG encode on the main thread,
// 126-200 ms per word (measured; the drawing itself is 1-2 ms). Their bitmaps are now encoded with toBlob()
// (asynchronous) and swapped in when ready; until then the span keeps its CSS drop-shadow halo, the same pixels, so
// nothing changes on screen. All bakes here also wait for a quiet moment (blur-sprites.js quietIdle, ?bqi=0).
const HSY = !/[?&]hsy=0(&|$)/.test(location.search);

function bake(cs, text, list, asc, desc, async) {
  const sw = parseFloat(cs.webkitTextStrokeWidth) || 0;
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const probe = canvasOf(1, 1).getContext('2d');
  probe.font = font; probe.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
  const tw = probe.measureText(text).width;
  let m = sw + 2;
  list.forEach((s) => { m = Math.max(m, sw + Math.max(Math.abs(s.x), Math.abs(s.y)) + 3 * s.blur * list.length + 2); });
  m = Math.ceil(m);
  const W = tw + 2 * m, H = asc + desc + 2 * m;
  const draw = (ctx, dx) => {
    ctx.font = font; ctx.letterSpacing = probe.letterSpacing; ctx.textBaseline = 'alphabetic';
    ctx.lineWidth = sw; ctx.miterLimit = 4; ctx.lineJoin = 'miter'; ctx.strokeStyle = '#000';
    ctx.strokeText(text, m + dx, m + asc);
  };
  // C0 = the stroke; Si = shadow(C(i-1)); C(i) = C(i-1) over Si.
  let cur = canvasOf(W * K, H * K);
  { const x = cur.getContext('2d'); x.scale(K, K); draw(x, 0); }
  const shadows = [];
  list.forEach((s) => {
    const sh = canvasOf(cur.width, cur.height), sx = sh.getContext('2d');
    // The content drawn one canvas-width off to the left, its shadow offset back on: only the shadow lands.
    sx.shadowColor = s.color; sx.shadowBlur = 2 * s.blur * K; sx.shadowOffsetX = cur.width + s.x * K; sx.shadowOffsetY = s.y * K;
    sx.drawImage(cur, -cur.width, 0);
    shadows.push(sh);
    const next = canvasOf(cur.width, cur.height), nx = next.getContext('2d');
    nx.drawImage(sh, 0, 0); nx.drawImage(cur, 0, 0);
    cur = next;
  });
  // Bitmap = S1 over S2 over ... (the last shadow lowest).
  const out = canvasOf(cur.width, cur.height), ox = out.getContext('2d');
  for (let i = shadows.length - 1; i >= 0; i--) ox.drawImage(shadows[i], 0, 0);
  if (async) return new Promise((res) => out.toBlob((b) => res({ m, w: W, h: H, url: b ? URL.createObjectURL(b) : out.toDataURL('image/png') }), 'image/png'));
  return { m, w: W, h: H, url: out.toDataURL('image/png') };
}

export function initTaglineHalo(world) {
  if (!world) return;
  const state = { spans: 0, words: 0, ms: 0 };
  window.__taglineHalo = state;
  let cache = new Map(), done = [], gen = 0, pending = new Map();
  function undo() {
    gen++;
    if (BSY || HSY) cache.forEach((b) => { if (b.url.startsWith('blob:')) URL.revokeObjectURL(b.url); });
    done.forEach((d) => { d.mo.disconnect(); d.helper.remove(); Object.assign(d.span.style, d.prev); });
    done = []; cache = new Map(); pending = new Map();
  }
  function run() {
    const t0 = performance.now();
    undo();
    world.querySelectorAll('.tagline > span:not(.tagline-hint)').forEach((span) => {
      const cs = getComputedStyle(span);
      const fs = cs.filter.match(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g) || [];
      if (!fs.length || cs.filter.replace(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g, '').trim() !== '') return;
      const list = fs.map((f) => parseShadow(splitTop(f.slice(12, -1))[0]));
      const prev = { position: span.style.position, isolation: span.style.isolation, filter: span.style.filter };
      // (HSY) The filter stays until the bitmap is in: position/isolation alone change nothing on screen (the filter
      // already makes the span a stacking context), and the glyph position below must be measured with them set.
      Object.assign(span.style, HSY ? { position: 'relative', isolation: 'isolate' } : { position: 'relative', isolation: 'isolate', filter: 'none' });
      // Where the glyphs sit in the span: a 0x0 inline-block at the start sits with its bottom on the baseline.
      const p = document.createElement('b');
      p.style.cssText = 'display:inline-block;width:0;height:0;margin:0;padding:0;border:0;vertical-align:baseline';
      span.prepend(p);
      const x0 = p.offsetLeft, base = p.offsetTop;
      p.remove();
      const m = canvasOf(1, 1).getContext('2d');
      m.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const mt = m.measureText('Mg');
      const asc = Math.ceil(mt.fontBoundingBoxAscent), desc = Math.ceil(mt.fontBoundingBoxDescent);
      const helper = document.createElement('i');
      helper.className = 'zsh';
      helper.setAttribute('aria-hidden', 'true');
      const put = () => {
        const text = span.textContent;
        let b = cache.get(text);
        if (!b) { b = bake(cs, text, list, asc, desc); cache.set(text, b); state.words = cache.size; }
        helper.style.cssText = `position:absolute;display:block;z-index:-1;left:${x0 - b.m}px;top:${base - asc - b.m}px;` +
          `width:${b.w}px;height:${b.h}px;margin:0;padding:0;border:0;pointer-events:none;` +
          `background:url("${b.url}") 0 0 / 100% 100% no-repeat`;
        if (helper.parentNode !== span) span.prepend(helper);
      };
      // The verb's word is swapped with textContent (which drops the helper): put the right bitmap back before paint.
      const mo = new MutationObserver(() => { if (helper.parentNode !== span || span.textContent !== helper.dataset.t) { helper.dataset.t = span.textContent; mo.disconnect(); put(); mo.observe(span, { childList: true, characterData: true, subtree: true }); } });
      const swap = () => {
        span.style.filter = 'none';
        put();
        helper.dataset.t = span.textContent;
        mo.observe(span, { childList: true, characterData: true, subtree: true });
      };
      if (HSY && !cache.has(span.textContent)) {
        const my = gen, text = span.textContent;
        let p = pending.get(text);
        if (!p) { p = bake(cs, text, list, asc, desc, true); pending.set(text, p); }
        p.then((b) => {
          if (my !== gen) { if (b.url.startsWith('blob:') && pending.get(text) !== p) URL.revokeObjectURL(b.url); return; }
          if (!cache.has(text)) { cache.set(text, b); state.words = cache.size; }
          else if (cache.get(text) !== b && b.url.startsWith('blob:') && pending.get(text) === p) { pending.delete(text); URL.revokeObjectURL(b.url); }
          swap();
        });
      } else swap();
      done.push({ span, helper, mo, prev, cs, list, asc, desc });
      state.spans++;
    });
    // The other words, ahead of time, so a swap never draws mid-flight.
    const line = world.querySelector(".tagline"), d = done.find((x) => x.span.classList.contains("tagline-verb"));
    if (line && d && line.dataset.kinds) {
      let verbs = [];
      try { verbs = JSON.parse(line.dataset.kinds).map(([verb]) => verb); } catch (err) {}
      if (BSY) {
        // One word per idle slice; a word swapped in before its turn is baked on the spot by put(), as before.
        const my = gen;
        const nextWord = () => {
          if (my !== gen) return;
          const verb = verbs.shift();
          if (verb === undefined) return;
          if (cache.has(verb)) { nextWord(); return; }
          quietIdle(() => {
            if (my !== gen || cache.has(verb)) { nextWord(); return; }
            bake(d.cs, verb, d.list, d.asc, d.desc, true).then((b) => {
              if (my === gen && !cache.has(verb)) { cache.set(verb, b); state.words = cache.size; } else if (b.url.startsWith('blob:')) URL.revokeObjectURL(b.url);
              nextWord();
            });
          });
        };
        nextWord();
      } else verbs.forEach((verb) => { if (!cache.has(verb)) cache.set(verb, bake(d.cs, verb, d.list, d.asc, d.desc)); });
      state.words = cache.size;
    }
    state.ms = Math.round(performance.now() - t0);
  }
  const once = bakeOnce(run);
  const go = () => quietIdle(() => { if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(once); else once(); });
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  window.addEventListener('theme:change', go);
}
