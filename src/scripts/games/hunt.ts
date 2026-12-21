// "hunt": a one-page sticker hunt. 8 stickers are hidden around a dark page and only show under the spotlight, which
// follows the pointer (the finger on touch). Tap each one. The faster you find all 8, the better:
// score = max(0, 999 − seconds × 10), shown live in the HUD as it ticks down.
// Keyboard: arrows move the light (hold to keep moving), Enter / Space taps at the light's centre.
// One dark layer, moved by transform only; found stickers lift above the dark. Reduced motion: no pop on a find.
import type { Game, GameCtx } from './types';

const COUNT = 8;

const CSS = `
.gh { position: absolute; inset: 0; overflow: hidden; background: var(--bg-2); touch-action: none; user-select: none; -webkit-user-select: none; cursor: crosshair; }
.gh-big { position: absolute; left: 50%; top: 50%; translate: -50% -50%; margin: 0; font-weight: 800; font-size: clamp(140px, 30vw, 380px); line-height: 1; letter-spacing: -.06em; color: var(--accent); font-family: var(--font-display); opacity: .55; pointer-events: none; }
.gh-st { position: absolute; translate: -50% -50%; cursor: pointer; -webkit-user-drag: none; }
.gh-st.is-found { z-index: 3; pointer-events: none; }
.gh-dark { position: absolute; z-index: 2; left: 0; top: 0; width: 200vw; height: 200vh; pointer-events: none; will-change: transform; }
.gh-msg { position: absolute; z-index: 4; left: 50%; bottom: 18px; translate: -50% 0; margin: 0; padding: 6px 12px; border-radius: 999px; background: var(--bg-2); color: var(--text); font: 13px var(--font-mono); white-space: nowrap; pointer-events: none; }
`;

const game: Game = {
  id: 'hunt',
  name: 'Sticker Hunt',
  blurb: '8 stickers hide in the dark. Sweep the light around and tap them, fast.',
  start(ctx: GameCtx) {
    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = document.createElement('div');
    wrap.className = 'gh';
    wrap.innerHTML = '<p class="gh-big" aria-hidden="true">404</p>';
    ctx.root.append(style, wrap);

    // scatter the stickers (as % of the viewport, so a resize keeps them on screen), not overlapping, clear of the HUD
    const W = innerWidth, H = innerHeight;
    const size = Math.round(Math.max(44, Math.min(68, Math.min(W, H) * .085)));
    const spots: { x: number; y: number }[] = [];
    for (let tries = 0; spots.length < COUNT && tries < 4000; tries++) {
      const x = 24 + size / 2 + Math.random() * (W - 48 - size), y = 72 + size / 2 + Math.random() * (H - 140 - size);
      const gap = tries < 2000 ? size * 1.6 : size * 1.05;
      if (spots.every((s) => Math.hypot(s.x - x, s.y - y) > gap)) spots.push({ x, y });
    }
    const els: HTMLImageElement[] = spots.map((p, i) => {
      const s = ctx.stickers[i % ctx.stickers.length];
      const im = document.createElement('img');
      im.className = 'gh-st';
      im.src = s.src; im.alt = ''; im.draggable = false;
      const w = s.w >= s.h ? size : size * s.w / s.h;
      im.style.cssText = `left:${(p.x / W * 100).toFixed(2)}%;top:${(p.y / H * 100).toFixed(2)}%;width:${w.toFixed(0)}px;rotate:${(Math.random() * 60 - 30).toFixed(0)}deg`;
      wrap.appendChild(im);
      return im;
    });
    const dark = document.createElement('div');
    dark.className = 'gh-dark';
    const R = Math.round(Math.max(80, Math.min(130, Math.min(W, H) * .16)));
    dark.style.background = `radial-gradient(circle ${R}px at 50% 50%, transparent 0, transparent 45%, var(--bg) 100%)`;
    const msg = document.createElement('p');
    msg.className = 'gh-msg'; msg.setAttribute('aria-live', 'polite');
    wrap.append(dark, msg);

    let lx = W / 2, ly = H / 2, found = 0, over = false, clock = 0, endTimer = 0;
    const t0 = performance.now();
    const light = (x: number, y: number) => { lx = x; ly = y; dark.style.transform = `translate3d(${x - innerWidth}px,${y - innerHeight}px,0)`; };
    const pts = () => Math.max(0, 999 - Math.floor((performance.now() - t0) / 100));
    const say = () => { msg.textContent = `found ${found} / ${els.length}`; };
    light(lx, ly); say();

    function find(im: HTMLImageElement) {
      if (over || im.classList.contains('is-found')) return;
      im.classList.add('is-found');
      found++; say();
      if (!ctx.reducedMotion && im.animate) im.animate([{ scale: '1' }, { scale: '1.45' }, { scale: '1' }], { duration: 320, easing: 'ease-out' });
      if (found >= els.length) {
        over = true;
        const s = pts();
        clearInterval(clock); ctx.score(s);
        msg.textContent = `all ${els.length} in ${((performance.now() - t0) / 1000).toFixed(1)} s`;
        endTimer = window.setTimeout(() => ctx.end(s), 700);
      }
    }
    const onMove = (e: PointerEvent) => light(e.clientX, e.clientY);
    const onDown = (e: PointerEvent) => {
      light(e.clientX, e.clientY);
      const t = e.target as HTMLElement;
      if (t.classList.contains('gh-st')) find(t as HTMLImageElement);
    };
    const onKey = (e: KeyboardEvent) => {
      const step = e.repeat ? 22 : 14;
      const d: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (d[e.key]) {
        e.preventDefault();
        const [kx, ky] = d[e.key];
        light(Math.max(0, Math.min(innerWidth, lx + kx * step)), Math.max(0, Math.min(innerHeight, ly + ky * step)));
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        // tap at the light's centre: the nearest unfound sticker within reach
        let best: HTMLImageElement | null = null, bd = size * .7;
        for (const im of els) {
          if (im.classList.contains('is-found')) continue;
          const r = im.getBoundingClientRect(), dd = Math.hypot(r.left + r.width / 2 - lx, r.top + r.height / 2 - ly);
          if (dd < bd) { bd = dd; best = im; }
        }
        if (best) find(best);
      }
    };
    const tick = () => { if (!over) { ctx.score(pts()); ctx.time?.(Math.floor((performance.now() - t0) / 1000)); } };

    ctx.score(999);
    tick();
    clock = window.setInterval(tick, 250);
    wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);

    return () => {
      clearInterval(clock); clearTimeout(endTimer);
      window.removeEventListener('keydown', onKey);
      ctx.time?.(null);
      wrap.remove(); style.remove();
    };
  },
};

export default game;
