// "merge" (Sticker Jar): drop stickers into a jar from the top; two of the same tier that touch merge into the next,
// bigger tier (6 tiers: book, cassette, trophy, then the same three bigger on new paper colours, and the cut-out as the
// top tier; two cut-outs clear each other for a big bonus). Score = merges weighted by tier. You lose when the pile
// stays above the dashed line for a moment.
// Physics: circles only (circle-circle + the jar's walls and floor), a few substeps and solver passes per frame, in
// "jar units" (jar width = 1) so a resize only changes the pixel scale.
// Input: aim with the pointer (move, or drag on touch) and release / click to drop; keys ← → aim, Space / ↓ / Enter
// drop. rAF runs only during the round. Reduced motion: no pops or squash, the float-ups only fade.
import type { Game, GameCtx } from './types';

const R = [0.055, 0.075, 0.1, 0.13, 0.165, 0.205]; // tier radii, jar units
const PTS = [0, 1, 3, 6, 10, 15]; // points for making tier i
const CLEAR_PTS = 30; // two top-tier stickers meeting
const TINT = ['#f1e6cf', '#d9e8f5', '#f6dccb', '#dff0d8', '#eadcf3', '#f7efb5'];
const G = 2.4; // gravity, jar units / s²
const LINE = 0.1; // the overflow line, jar units below the rim
const DROP_GAP = 420; // ms between drops

const CSS = `
.sj { position: absolute; inset: 0; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; cursor: crosshair; }
.sj-jar { position: absolute; box-sizing: border-box; border: 3px solid color-mix(in srgb, var(--text) 35%, transparent); border-top: 0; border-radius: 0 0 22px 22px; background: color-mix(in srgb, var(--text) 4%, transparent); }
.sj-line { position: absolute; left: 0; right: 0; border-top: 2px dashed color-mix(in srgb, var(--accent) 55%, transparent); transition: opacity .2s; }
.sj-line.is-hot { border-top-color: #e98a7a; }
.sj-guide { position: absolute; left: 0; top: 0; width: 0; border-left: 2px dotted color-mix(in srgb, var(--text) 22%, transparent); pointer-events: none; will-change: transform; }
.sj-b { position: absolute; left: 0; top: 0; pointer-events: none; will-change: transform; }
.sj-in { position: absolute; inset: 0; box-sizing: border-box; border-radius: 50%; border: 2px solid color-mix(in srgb, #000 18%, transparent); box-shadow: 0 3px 6px color-mix(in srgb, var(--shadow, #000) 55%, transparent); display: grid; place-items: center; overflow: hidden; }
.sj-in img { width: 76%; height: 76%; object-fit: contain; pointer-events: none; }
.sj-in.is-me img { width: 92%; height: 92%; object-position: 50% 15%; }
.sj-next { position: absolute; display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 12px; pointer-events: none; }
.sj-next .sj-in { position: relative; inset: auto; width: 28px; height: 28px; }
.sj-best { position: absolute; left: 14px; bottom: 10px; margin: 0; color: var(--muted); font-size: 12px; pointer-events: none; }
.sj-best.is-new { color: var(--accent-ink); }
.sj-msg { position: absolute; left: 0; right: 0; margin: 0; text-align: center; color: #e98a7a; font-size: 13px; pointer-events: none; opacity: 0; transition: opacity .2s; }
.sj-msg.is-on { opacity: 1; }
`;

interface Ball { x: number; y: number; vx: number; vy: number; t: number; a: number; born: number; el: HTMLElement; inner: HTMLElement; dead?: boolean }

const game: Game = {
  id: 'merge',
  name: 'Sticker Jar',
  blurb: 'Aim and drop stickers into the jar. Two of a kind merge into a bigger one. Don’t let it overflow.',
  start(ctx: GameCtx) {
    const rm = ctx.reducedMotion;
    const pick = (k: string) => ctx.stickers.find((s) => s.kind === k) ?? ctx.stickers[0];
    const IMG = [pick('book').src, pick('cassette').src, pick('trophy').src, pick('book').src, pick('cassette').src, ctx.me];

    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = document.createElement('div');
    wrap.className = 'sj';
    const jar = document.createElement('div');
    jar.className = 'sj-jar';
    const line = document.createElement('div');
    line.className = 'sj-line';
    const guide = document.createElement('div');
    guide.className = 'sj-guide';
    const next = document.createElement('div');
    next.className = 'sj-next mono';
    const bestEl = document.createElement('p');
    bestEl.className = 'sj-best mono';
    const msg = document.createElement('p');
    msg.className = 'sj-msg mono';
    msg.textContent = 'too full!';
    jar.append(line);
    wrap.append(jar, guide, next, msg, bestEl);
    ctx.root.append(style, wrap);

    let best = 0;
    try { best = Number(localStorage.getItem('nf-game-best:merge') || 0); } catch { /* blocked */ }
    const showBest = () => {
      const beat = best > 0 && score > best;
      bestEl.textContent = beat ? `new best!` : `best ${best}`;
      bestEl.classList.toggle('is-new', beat);
    };

    // geometry (pixels): jar left/top, width (= the unit), height in units
    let jx = 0, jy = 0, s = 400, hU = 1.4;
    function layout() {
      const W = innerWidth, H = innerHeight;
      s = Math.min(W - 24, 440);
      const bottom = H - 34, maxH = bottom - 150;
      let jh = Math.min(maxH, s * 1.55);
      if (jh < s * 1.1) { s = Math.max(220, jh / 1.1); jh = Math.min(maxH, s * 1.55); }
      hU = jh / s;
      jx = Math.round((W - s) / 2); jy = Math.round(bottom - jh);
      jar.style.cssText = `left:${jx - 3}px;top:${jy}px;width:${s + 6}px;height:${jh + 3}px`;
      line.style.top = LINE * s + 'px';
      next.style.cssText = `right:${W - jx - s}px;top:${jy - 112}px`;
      msg.style.top = jy + LINE * s + 6 + 'px';
      guide.style.height = jh + 'px';
      for (const b of balls) size(b);
    }

    const balls: Ball[] = [];
    let score = 0, merges = 0, aim = 0.5, held = 0, nextT = 0, alive = true, raf = 0, last = performance.now(), endT = 0;
    let lastDrop = 0, danger = 0, drops = 0, dragging = false, dropT = 0;

    const disc = (t: number) => {
      const inner = document.createElement('div');
      inner.className = 'sj-in' + (t === 5 ? ' is-me' : '');
      inner.style.background = TINT[t];
      const im = document.createElement('img');
      im.src = IMG[t]; im.alt = ''; im.draggable = false;
      inner.append(im);
      return inner;
    };
    function size(b: Ball) {
      const d = R[b.t] * 2 * s;
      b.el.style.width = b.el.style.height = d.toFixed(1) + 'px';
    }
    function put(b: Ball) {
      const r = R[b.t] * s;
      b.el.style.transform = `translate(${(jx + b.x * s - r).toFixed(1)}px, ${(jy + b.y * s - r).toFixed(1)}px) rotate(${(b.a * 57.3).toFixed(1)}deg)`;
    }
    function add(t: number, x: number, y: number, vx = 0, vy = 0): Ball {
      const el = document.createElement('div');
      el.className = 'sj-b';
      const inner = disc(t);
      el.append(inner);
      const b: Ball = { x, y, vx, vy, t, a: (Math.random() - 0.5) * 0.6, born: performance.now(), el, inner };
      size(b); put(b);
      wrap.append(el);
      balls.push(b);
      return b;
    }
    function randTier() {
      if (drops < 3) return drops === 2 ? 1 : 0;
      const r = Math.random();
      return r < 0.45 ? 0 : r < 0.8 ? 1 : 2;
    }
    function showNext() {
      next.replaceChildren(document.createTextNode('next'), disc(nextT));
    }
    // the held sticker sits above the rim and follows the aim
    let holder: Ball | null = null;
    function newHeld() {
      held = nextT; nextT = randTier(); showNext();
      const el = document.createElement('div');
      el.className = 'sj-b';
      const inner = disc(held);
      el.append(inner);
      holder = { x: aim, y: -R[held] - 0.03, vx: 0, vy: 0, t: held, a: 0, born: 0, el, inner };
      size(holder);
      clampAim(); placeHolder();
      wrap.append(el);
      if (!rm) inner.animate([{ scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 160, easing: 'ease-out' });
    }
    function clampAim() { const r = R[held]; aim = Math.min(1 - r, Math.max(r, aim)); }
    function placeHolder() {
      if (!holder) return;
      holder.x = aim; put(holder);
      guide.style.transform = `translate(${(jx + aim * s - 1).toFixed(1)}px, ${jy}px)`;
    }
    function drop() {
      if (!alive || !holder) return;
      const now = performance.now();
      if (now - lastDrop < DROP_GAP) return;
      lastDrop = now; drops++;
      holder.el.remove();
      add(held, aim, holder.y, 0, 0.4);
      holder = null;
      guide.style.opacity = '0';
      dropT = window.setTimeout(() => { if (alive) { newHeld(); guide.style.opacity = '1'; } }, DROP_GAP);
    }

    function floatUp(text: string, x: number, y: number) {
      const pop = document.createElement('span');
      pop.className = 'gm-pop mono';
      pop.textContent = text;
      pop.style.left = jx + x * s - 10 + 'px'; pop.style.top = jy + y * s - 16 + 'px';
      wrap.append(pop);
      setTimeout(() => pop.remove(), 450);
    }
    function merge(a: Ball, b: Ball) {
      a.dead = b.dead = true;
      a.el.remove(); b.el.remove();
      const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      merges++;
      if (a.t === 5) {
        score += CLEAR_PTS;
        floatUp('+' + CLEAR_PTS + ' clear!', x, y);
      } else {
        const t = a.t + 1;
        const n = add(t, x, y, (a.vx + b.vx) / 2, Math.min(a.vy, b.vy) - 0.25);
        n.born = 0; // a merged sticker counts as settled for the line check
        score += PTS[t];
        floatUp('+' + PTS[t], x, y - R[t]);
        if (!rm) n.inner.animate([{ scale: 0.6 }, { scale: 1.18 }, { scale: 1 }], { duration: 260, easing: 'ease-out' });
      }
      ctx.score(score);
      showBest();
    }

    function step(h: number) {
      for (const b of balls) {
        b.vy += G * h;
        b.vx *= 0.998;
        b.x += b.vx * h; b.y += b.vy * h;
      }
      for (let it = 0; it < 3; it++) {
        for (let i = 0; i < balls.length; i++) {
          const a = balls[i];
          if (a.dead) continue;
          for (let j = i + 1; j < balls.length; j++) {
            const b = balls[j];
            if (b.dead) continue;
            const dx = b.x - a.x, dy = b.y - a.y, rr = R[a.t] + R[b.t];
            if (dx > rr || dx < -rr || dy > rr || dy < -rr) continue;
            const d2 = dx * dx + dy * dy;
            if (d2 >= rr * rr) continue;
            if (a.t === b.t) { merge(a, b); break; }
            const d = Math.sqrt(d2) || 1e-4, nx = dx / d, ny = dy / d, ov = rr - d;
            const ma = R[a.t] * R[a.t], mb = R[b.t] * R[b.t], mt = ma + mb;
            a.x -= nx * ov * mb / mt; a.y -= ny * ov * mb / mt;
            b.x += nx * ov * ma / mt; b.y += ny * ov * ma / mt;
            const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
            if (vn < 0) {
              const jn = -(1.1 * vn) / (1 / ma + 1 / mb);
              a.vx -= jn / ma * nx; a.vy -= jn / ma * ny;
              b.vx += jn / mb * nx; b.vy += jn / mb * ny;
              // a little friction along the contact so piles settle
              const tx = -ny, ty = nx, vt = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty;
              a.vx += vt * 0.05 * tx; a.vy += vt * 0.05 * ty;
              b.vx -= vt * 0.05 * tx; b.vy -= vt * 0.05 * ty;
            }
          }
        }
        for (let i = balls.length - 1; i >= 0; i--) if (balls[i].dead) balls.splice(i, 1);
        for (const b of balls) {
          const r = R[b.t];
          if (b.x < r) { b.x = r; if (b.vx < 0) b.vx *= -0.2; }
          else if (b.x > 1 - r) { b.x = 1 - r; if (b.vx > 0) b.vx *= -0.2; }
          if (b.y > hU - r) { b.y = hU - r; if (b.vy > 0) b.vy *= -0.15; b.vx *= 0.97; }
        }
      }
      for (const b of balls) b.a += (b.vx * h) / R[b.t];
    }

    function tick(t: number) {
      const dt = Math.min(0.033, Math.max(0.001, (t - last) / 1000));
      last = t;
      for (let k = 0; k < 3; k++) step(dt / 3);
      let over = false;
      for (const b of balls) {
        put(b);
        if (b.y - R[b.t] < LINE && t - b.born > 1200 && Math.abs(b.vy) < 0.6) over = true;
      }
      danger = over ? danger + dt : Math.max(0, danger - dt * 2);
      line.classList.toggle('is-hot', danger > 0);
      msg.classList.toggle('is-on', danger > 0.5);
      if (!rm) line.style.opacity = danger > 0 ? String(0.55 + 0.45 * Math.abs(Math.sin(t / 120))) : '1';
      if (danger > 2) {
        alive = false; raf = 0;
        holder?.el.remove(); holder = null;
        msg.textContent = 'overflow!';
        msg.classList.add('is-on');
        endT = window.setTimeout(() => ctx.end(score), 800);
        return;
      }
      raf = requestAnimationFrame(tick);
    }

    // input
    const toAim = (clientX: number) => { aim = (clientX - jx) / s; clampAim(); placeHolder(); };
    const onMove = (e: PointerEvent) => { if (!alive) return; if (e.pointerType === 'mouse' || dragging) toAim(e.clientX); };
    const onDown = (e: PointerEvent) => {
      if (!alive || e.button > 0) return;
      e.preventDefault();
      dragging = true;
      toAim(e.clientX);
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (e.type === 'pointerup') { toAim(e.clientX); drop(); }
    };
    const onKey = (e: KeyboardEvent) => {
      if (!alive) return;
      if (e.key === 'ArrowLeft' || e.key === 'a') { aim -= 0.04; clampAim(); placeHolder(); e.preventDefault(); }
      else if (e.key === 'ArrowRight' || e.key === 'd') { aim += 0.04; clampAim(); placeHolder(); e.preventDefault(); }
      else if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 's') { e.preventDefault(); if (!e.repeat) drop(); }
    };
    let rsT = 0;
    const onResize = () => { clearTimeout(rsT); rsT = window.setTimeout(() => { layout(); if (holder) { size(holder); placeHolder(); } }, 80); };

    layout();
    nextT = randTier();
    newHeld();
    showBest();
    ctx.score(0);
    ctx.time?.(null);
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
    addEventListener('keydown', onKey);
    addEventListener('resize', onResize);
    raf = requestAnimationFrame((t) => { last = t; tick(t); });

    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(endT); clearTimeout(rsT); clearTimeout(dropT);
      wrap.removeEventListener('pointerdown', onDown);
      wrap.removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      removeEventListener('keydown', onKey);
      removeEventListener('resize', onResize);
      wrap.remove(); style.remove();
    };
  },
};

export default game;
