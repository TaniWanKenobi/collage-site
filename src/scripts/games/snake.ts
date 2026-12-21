// "snake" (Tape Snake): a strip of tape crawls over a grid and eats stickers to grow. Hitting itself or the edge ends
// it. Trophies are worth 3 and wander off after a while; books and cassettes are 1. Speed ramps up gently with length.
// Input: swipe on touch (or drag with the mouse), arrows / WASD on the keyboard. Up to two turns are queued, so quick
// double turns aren't lost. Steps glide with a CSS transform transition (none with reduced motion). One timer drives
// the steps; no rAF.
import type { Game, GameCtx, GameSticker } from './types';

const CSS = `
.ts { position: absolute; inset: 0; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; }
.ts-board { position: absolute; box-sizing: border-box; border-radius: 8px; border: 2px solid color-mix(in srgb, var(--text) 22%, transparent);
  background: radial-gradient(circle, color-mix(in srgb, var(--text) 13%, transparent) 1.2px, #0000 1.6px) 0 0 / var(--c) var(--c), color-mix(in srgb, var(--text) 3%, transparent); }
.ts-seg { position: absolute; left: 0; top: 0; pointer-events: none; will-change: transform; transition: transform var(--step) linear; }
.ts-seg i { position: absolute; inset: 12%; background: #ead79a; box-shadow: 0 2px 3px color-mix(in srgb, var(--shadow, #000) 45%, transparent);
  background-image: repeating-linear-gradient(90deg, #0000 0 5px, color-mix(in srgb, #fff 22%, transparent) 5px 7px); }
.ts-hd { position: absolute; inset: 0; }
/* each piece reaches over to the one ahead of it, so the tape reads as one strip */
.ts-seg[data-to=r] i { right: -14%; } .ts-seg[data-to=l] i { left: -14%; } .ts-seg[data-to=d] i { bottom: -14%; } .ts-seg[data-to=u] i { top: -14%; }
.ts-seg.is-head i { inset: 4%; border-radius: 3px 40% 40% 3px; background-color: #e2c66f; }
.ts-seg.is-head b { position: absolute; width: 16%; height: 16%; border-radius: 50%; background: #333; right: 22%; }
.ts-seg.is-head b:nth-child(2) { top: 24%; } .ts-seg.is-head b:nth-child(3) { bottom: 24%; }
.ts-food { position: absolute; left: 0; top: 0; display: grid; place-items: center; pointer-events: none; transition: opacity .25s; }
.ts-food img { width: 88%; height: 88%; object-fit: contain; }
.ts-food.is-gone { opacity: 0; }
.ts.is-dead .ts-seg i { background-color: #e9a296; }
.ts.is-rm .ts-seg { transition: none; }
.ts-best { position: absolute; left: 14px; bottom: 10px; margin: 0; color: var(--muted); font-size: 12px; pointer-events: none; }
.ts-best.is-new { color: var(--accent-ink); }
.ts-hint { position: absolute; left: 0; right: 0; bottom: 34px; margin: 0; text-align: center; color: var(--muted); font-size: 13px; pointer-events: none; transition: opacity .3s; }
`;

type P = [number, number];
const DIRS: Record<string, P> = {
  ArrowUp: [0, -1], w: [0, -1], W: [0, -1], ArrowDown: [0, 1], s: [0, 1], S: [0, 1],
  ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0], ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
};

const game: Game = {
  id: 'snake',
  name: 'Tape Snake',
  blurb: 'Steer the tape to eat stickers. Trophies are worth 3. Don’t hit yourself or the edge. Swipe or arrow keys.',
  start(ctx: GameCtx) {
    const rm = ctx.reducedMotion;
    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = document.createElement('div');
    wrap.className = 'ts' + (rm ? ' is-rm' : '');
    const board = document.createElement('div');
    board.className = 'ts-board';
    const bestEl = document.createElement('p');
    bestEl.className = 'ts-best mono';
    const hint = document.createElement('p');
    hint.className = 'ts-hint mono';
    hint.textContent = matchMedia('(pointer: coarse)').matches ? 'swipe to steer' : 'arrow keys / WASD (or drag) to steer';
    wrap.append(board, bestEl, hint);
    ctx.root.append(style, wrap);

    let best = 0;
    try { best = Number(localStorage.getItem('nf-game-best:snake') || 0); } catch { /* blocked */ }

    // grid fitted to the viewport (fixed for the round; a resize rescales the cells)
    const portrait = innerHeight > innerWidth;
    // portrait: 13 columns and as many rows as fit the screen's shape (19 to 24)
    const cols = portrait ? 13 : 21;
    const rows = portrait ? Math.max(19, Math.min(24, Math.floor((innerHeight - 108) / Math.floor((innerWidth - 20) / 13)))) : 13;
    let c = 30, ox = 0, oy = 0;
    function layout() {
      const W = innerWidth, H = innerHeight, top = 64, bottom = 44;
      c = Math.max(14, Math.floor(Math.min((W - 20) / cols, (H - top - bottom) / rows)));
      ox = Math.round((W - c * cols) / 2); oy = Math.round(top + (H - top - bottom - c * rows) / 2);
      board.style.cssText = `left:${ox - 2}px;top:${oy - 2}px;width:${c * cols + 4}px;height:${c * rows + 4}px;--c:${c}px;background-position:${c / 2}px ${c / 2}px`;
      for (let i = 0; i < segEls.length; i++) segEls[i].style.width = segEls[i].style.height = c + 'px';
      if (foodEl) { foodEl.style.width = foodEl.style.height = c + 'px'; foodEl.style.transform = at(food); }
      draw();
    }
    const at = (p: P) => `translate(${ox + p[0] * c}px, ${oy + p[1] * c}px)`;

    const my = (rows / 2) | 0;
    let body: P[] = [[4, my], [3, my], [2, my]]; // head first
    let dir: P = [1, 0];
    const queue: P[] = [];
    let score = 0, eaten = 0, alive = true, stepMs = 170, stepT = 0, endT = 0, started = false;
    let food: P = [0, 0], foodKind: GameSticker = ctx.stickers[0], foodEl: HTMLElement | null = null, foodTTL = 0;
    const segEls: HTMLElement[] = [];
    wrap.style.setProperty('--step', (rm ? 0 : stepMs) + 'ms');

    const showBest = () => {
      const beat = best > 0 && score > best;
      bestEl.textContent = beat ? 'new best!' : `best ${best}`;
      bestEl.classList.toggle('is-new', beat);
    };
    function seg(i: number, p?: P) {
      while (segEls.length <= i) {
        const el = document.createElement('div');
        el.className = 'ts-seg';
        el.innerHTML = '<span class="ts-hd"><i></i></span>';
        el.style.width = el.style.height = c + 'px';
        // a new tail piece appears in place, without gliding in from the corner
        if (p) { el.style.transition = 'none'; el.style.transform = at(p); }
        wrap.append(el);
        if (p) { void el.offsetWidth; el.style.transition = ''; }
        segEls.push(el);
      }
      return segEls[i];
    }
    function draw() {
      body.forEach((p, i) => {
        const el = seg(i, p);
        if (i === 0) {
          if (!el.classList.contains('is-head')) { el.classList.add('is-head'); el.innerHTML = '<span class="ts-hd"><i></i><b></b><b></b></span>'; }
          const deg = dir[0] === 1 ? 0 : dir[0] === -1 ? 180 : dir[1] === 1 ? 90 : -90;
          (el.firstElementChild as HTMLElement).style.rotate = deg + 'deg';
        }
        else {
          const q = body[i - 1];
          el.dataset.to = q[0] > p[0] ? 'r' : q[0] < p[0] ? 'l' : q[1] > p[1] ? 'd' : 'u';
        }
        el.style.transform = at(p);
      });
    }

    function placeFood() {
      const taken = new Set(body.map((p) => p[0] + ',' + p[1]));
      const free: P[] = [];
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (!taken.has(x + ',' + y)) free.push([x, y]);
      if (!free.length) return;
      food = free[(Math.random() * free.length) | 0];
      // a trophy now and then, but not first
      const trophy = eaten > 1 && Math.random() < 0.2;
      const pool = ctx.stickers.filter((s) => (s.kind === 'trophy') === trophy);
      foodKind = pool.length ? pool[(Math.random() * pool.length) | 0] : ctx.stickers[0];
      foodTTL = trophy ? 40 : 0; // steps before a trophy wanders off
      foodEl?.remove();
      const el = document.createElement('div');
      el.className = 'ts-food';
      el.style.width = el.style.height = c + 'px';
      el.style.transform = at(food);
      el.innerHTML = `<img src="${foodKind.src}" alt="" draggable="false">`;
      (el.firstElementChild as HTMLElement).style.rotate = ((Math.random() - 0.5) * 30).toFixed(0) + 'deg';
      wrap.append(el);
      foodEl = el;
      if (!rm) (el.firstElementChild as HTMLElement).animate([{ scale: 0.3, opacity: 0 }, { scale: 1.15, opacity: 1 }, { scale: 1 }], { duration: 260, easing: 'ease-out' });
    }

    function floatUp(text: string, p: P, bad = false) {
      const pop = document.createElement('span');
      pop.className = 'gm-pop mono' + (bad ? ' is-bad' : '');
      pop.textContent = text;
      pop.style.left = ox + p[0] * c + 'px'; pop.style.top = oy + p[1] * c - c * 0.7 + 'px';
      wrap.append(pop);
      window.setTimeout(() => pop.remove(), 450);
    }

    function die(near: boolean) {
      alive = false;
      wrap.classList.add('is-dead');
      if (near) floatUp('so close!', body[0], true);
      if (!rm) segEls[0]?.animate([{ translate: '0 0' }, { translate: '-4px 0' }, { translate: '4px 0' }, { translate: '0 0' }], { duration: 240 });
      endT = window.setTimeout(() => ctx.end(score), 800);
    }

    function step() {
      if (!alive) return;
      // take the next queued turn that isn't a reversal
      while (queue.length) {
        const q = queue.shift()!;
        if (q[0] !== -dir[0] || q[1] !== -dir[1]) { if (q[0] !== dir[0] || q[1] !== dir[1]) { dir = q; break; } }
      }
      const head: P = [body[0][0] + dir[0], body[0][1] + dir[1]];
      const grow = head[0] === food[0] && head[1] === food[1];
      const hitsWall = head[0] < 0 || head[1] < 0 || head[0] >= cols || head[1] >= rows;
      // the tail moves away this step unless we grow, so it's not in the way
      const hitsSelf = body.some((p, i) => (grow || i < body.length - 1) && p[0] === head[0] && p[1] === head[1]);
      if (hitsWall || hitsSelf) { draw(); die(score > 0 && score >= best - 2 && best > 0); return; }
      body.unshift(head);
      if (grow) {
        const pts = foodKind.kind === 'trophy' ? 3 : 1;
        score += pts; eaten++;
        ctx.score(score); showBest();
        floatUp('+' + pts, head);
        const fe = foodEl;
        fe?.classList.add('is-gone');
        window.setTimeout(() => fe?.remove(), 260);
        foodEl = null;
        if (!rm) (seg(0).firstElementChild as HTMLElement).animate([{ scale: 1.3 }, { scale: 1 }], { duration: 200, easing: 'ease-out' });
        stepMs = Math.max(80, 170 - eaten * 3.5);
        wrap.style.setProperty('--step', (rm ? 0 : stepMs) + 'ms');
        placeFood();
      } else {
        body.pop();
        if (foodTTL > 0 && --foodTTL === 0) placeFood();
      }
      draw();
      stepT = window.setTimeout(step, stepMs);
    }

    function turn(d: P) {
      if (!alive) return;
      if (queue.length < 2) queue.push(d);
      if (!started) { started = true; hint.style.opacity = '0'; clearTimeout(stepT); step(); }
    }

    const onKey = (e: KeyboardEvent) => {
      const d = DIRS[e.key];
      if (!d) return;
      e.preventDefault();
      turn(d);
    };
    // swipe: turn as soon as the finger has moved far enough, then keep reading from that point
    let sx = 0, sy = 0, swiping = false;
    const onDown = (e: PointerEvent) => { if (e.button > 0) return; e.preventDefault(); swiping = true; sx = e.clientX; sy = e.clientY; };
    const onMove = (e: PointerEvent) => {
      if (!swiping) return;
      const dx = e.clientX - sx, dy = e.clientY - sy, m = Math.max(18, c * 0.6);
      if (Math.abs(dx) < m && Math.abs(dy) < m) return;
      turn(Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)]);
      sx = e.clientX; sy = e.clientY;
    };
    const onUp = () => { swiping = false; };
    let rsT = 0;
    const onResize = () => { clearTimeout(rsT); rsT = window.setTimeout(layout, 100); };

    layout();
    placeFood();
    showBest();
    ctx.score(0);
    ctx.time?.(null);
    // it starts crawling by itself after a beat, or on the first turn
    stepT = window.setTimeout(() => { started = true; hint.style.opacity = '0'; step(); }, 1200);
    addEventListener('keydown', onKey);
    wrap.addEventListener('pointerdown', onDown);
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
    addEventListener('resize', onResize);

    return () => {
      alive = false;
      clearTimeout(stepT); clearTimeout(endT); clearTimeout(rsT);
      removeEventListener('keydown', onKey);
      wrap.removeEventListener('pointerdown', onDown);
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      removeEventListener('resize', onResize);
      wrap.remove(); style.remove();
    };
  },
};

export default game;
