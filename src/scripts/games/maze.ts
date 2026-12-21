// "maze": the dark collage maze. Three small mazes built from paper-strip walls, lit only by a spotlight around the
// player (the cut-out). Walk to the exit, picking up stickers on the way (trophy 75, others 25), plus a time bonus per
// maze. Mazes come from a fixed seed, so everyone gets the same three (per screen orientation).
// Input: arrow keys / WASD (hold to keep walking); on touch or mouse, press and hold toward where you want to go
// (the player walks toward the pointer, sliding along walls). Steps move by transform only; the spotlight is one
// layer moved by transform. Reduced motion: steps and the light jump instead of gliding.
import type { Game, GameCtx, GameSticker } from './types';

const SIZES: [number, number][] = [[7, 5], [9, 6], [11, 7]]; // cols x rows in landscape; swapped in portrait
const PAR = [20, 32, 45]; // seconds; the time bonus is 4 points per second under par
const STICKERS_PER = [3, 4, 5];
const STEP_MS = 140;

const CSS = `
.gz { position: absolute; inset: 0; overflow: hidden; background: var(--bg); touch-action: none; user-select: none; -webkit-user-select: none; }
.gz-board { position: absolute; background: var(--bg-2); border-radius: 6px; }
.gz-wall { position: absolute; background: var(--paper); box-shadow: 0 2px 3px color-mix(in srgb, var(--shadow) 60%, transparent); border-radius: 1px; }
.gz-exit { position: absolute; display: grid; place-items: center; box-sizing: border-box; border: 2px dashed var(--accent); border-radius: 6px; color: var(--accent-ink); font: 12px var(--font-mono); letter-spacing: .06em; }
.gz-st { position: absolute; pointer-events: none; transition: opacity .25s, scale .25s; }
.gz-st.is-got { opacity: 0; scale: 1.5; }
.gz-me { position: absolute; left: 0; top: 0; pointer-events: none; transition: transform ${STEP_MS}ms linear; will-change: transform; }
.gz-me img { display: block; height: 100%; width: auto; margin: 0 auto; }
.gz-dark { position: absolute; left: 0; top: 0; width: 200vw; height: 200vh; pointer-events: none; transition: transform ${STEP_MS}ms linear; will-change: transform; }
.gz-msg { position: absolute; left: 14px; bottom: 18px; margin: 0; padding: 6px 12px; border-radius: 999px; background: var(--bg-2); color: var(--text); font: 13px var(--font-mono); white-space: nowrap; pointer-events: none; }
.gz-end { position: absolute; right: 14px; bottom: 14px; min-height: 40px; padding: 0 14px; border-radius: 999px; border: 1px solid var(--line); background: var(--bg-2); color: var(--text); font: 13px var(--font-mono); cursor: pointer; }
.gz-end:hover, .gz-end:focus-visible { border-color: var(--accent); outline: none; }
.gz.is-rm .gz-me, .gz.is-rm .gz-dark, .gz.is-rm .gz-st { transition: none; }
@media (prefers-reduced-motion: reduce) { .gz-me, .gz-dark, .gz-st { transition: none; } }
`;

// small seeded RNG (mulberry32), so the mazes are the same for everyone
const rng = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

interface Maze { cols: number; rows: number; right: boolean[]; down: boolean[]; stickers: { cell: number; s: GameSticker; pts: number }[]; tilt: number[] }

function makeMaze(cols: number, rows: number, seed: number, pool: GameSticker[], count: number): Maze {
  const R = rng(seed), n = cols * rows;
  const right = new Array(n).fill(true), down = new Array(n).fill(true), seen = new Array(n).fill(false);
  // recursive backtracker (iterative)
  const stack = [0]; seen[0] = true;
  while (stack.length) {
    const c = stack[stack.length - 1], x = c % cols, y = (c / cols) | 0;
    const opts: number[] = [];
    if (x > 0 && !seen[c - 1]) opts.push(c - 1);
    if (x < cols - 1 && !seen[c + 1]) opts.push(c + 1);
    if (y > 0 && !seen[c - cols]) opts.push(c - cols);
    if (y < rows - 1 && !seen[c + cols]) opts.push(c + cols);
    if (!opts.length) { stack.pop(); continue; }
    const nx = opts[(R() * opts.length) | 0];
    if (nx === c + 1) right[c] = false; else if (nx === c - 1) right[nx] = false;
    else if (nx === c + cols) down[c] = false; else down[nx] = false;
    seen[nx] = true; stack.push(nx);
  }
  // stickers go in dead ends (not the start or the exit), then in random cells if there aren't enough
  const walls = (c: number) => {
    const x = c % cols, y = (c / cols) | 0;
    return (right[c] ? 1 : 0) + (x === 0 || right[c - 1] ? 1 : 0) + (down[c] ? 1 : 0) + (y === 0 || down[c - cols] ? 1 : 0);
  };
  const cells = Array.from({ length: n }, (_, i) => i).filter((c) => c !== 0 && c !== n - 1);
  const shuffle = (a: number[]) => { for (let i = a.length - 1; i > 0; i--) { const j = (R() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const ends = shuffle(cells.filter((c) => walls(c) === 3)), rest = shuffle(cells.filter((c) => walls(c) < 3));
  const picks = ends.concat(rest).slice(0, count);
  const stickers = picks.map((cell, i) => { const s = pool[i % pool.length]; return { cell, s, pts: s.kind === 'trophy' ? 75 : 25 }; });
  const tilt = Array.from({ length: 4 * n }, () => (R() - .5) * 1.6);
  return { cols, rows, right, down, stickers, tilt };
}

const game: Game = {
  id: 'maze',
  name: 'Dark Maze',
  blurb: 'Find the exit with only a spotlight. Grab stickers on the way. Arrows / WASD, or hold toward a direction.',
  start(ctx: GameCtx) {
    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = document.createElement('div');
    wrap.className = 'gz' + (ctx.reducedMotion ? ' is-rm' : '');
    ctx.root.append(style, wrap);
    // a sticker pool with a trophy in every maze
    const pool = ctx.stickers.slice().sort((a, b) => (a.kind === 'trophy' ? -1 : 0) - (b.kind === 'trophy' ? -1 : 0));
    const portrait = innerHeight > innerWidth;

    let mi = 0, mz: Maze, px = 0, py = 0, got = new Set<number>(), score = 0, t0 = 0, busy = false, cell = 40, ox = 0, oy = 0;
    let me: HTMLElement, dark: HTMLElement, msg: HTMLElement, stEls = new Map<number, HTMLElement>();
    let stepTimer = 0, nextTimer = 0, clock = 0, resizeTimer = 0;
    let heldDir: [number, number] | null = null, pointer: { x: number; y: number } | null = null;
    const keysDown: string[] = [];

    function newMaze() {
      const [c, r] = SIZES[mi];
      const [cols, rows] = portrait ? [r, c] : [c, r];
      mz = makeMaze(cols, rows, 4041 + mi * 97 + (portrait ? 1 : 0), pool, STICKERS_PER[mi]);
      px = 0; py = 0; got = new Set(); busy = false; t0 = performance.now();
      layout();
    }

    // draw the current maze to fit the viewport (also on resize)
    function layout() {
      const W = innerWidth, H = innerHeight, top = 64, bottom = 64;
      cell = Math.max(24, Math.floor(Math.min((W - 24) / mz.cols, (H - top - bottom) / mz.rows)));
      const bw = cell * mz.cols, bh = cell * mz.rows;
      ox = Math.round((W - bw) / 2); oy = Math.round(top + (H - top - bottom - bh) / 2);
      const t = Math.max(5, Math.round(cell * .13));
      const html: string[] = [`<div class="gz-board" style="left:${ox}px;top:${oy}px;width:${bw}px;height:${bh}px"></div>`];
      html.push(`<div class="gz-exit" style="left:${ox + (mz.cols - 1) * cell + t}px;top:${oy + (mz.rows - 1) * cell + t}px;width:${cell - 2 * t}px;height:${cell - 2 * t}px">exit</div>`);
      // walls as paper strips: merge each straight run into one strip
      const strip = (x: number, y: number, w: number, h: number, k: number) =>
        html.push(`<div class="gz-wall" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;rotate:${mz.tilt[k % mz.tilt.length].toFixed(2)}deg"></div>`);
      const hWall = (x: number, y: number) => y === 0 || y === mz.rows || mz.down[(y - 1) * mz.cols + x];
      const vWall = (x: number, y: number) => x === 0 || x === mz.cols || mz.right[y * mz.cols + x - 1];
      let k = 0;
      for (let y = 0; y <= mz.rows; y++) for (let x = 0; x < mz.cols; x++) {
        if (!hWall(x, y) || (x > 0 && hWall(x - 1, y))) continue;
        let e = x; while (e + 1 < mz.cols && hWall(e + 1, y)) e++;
        strip(ox + x * cell - t / 2, oy + y * cell - t / 2, (e - x + 1) * cell + t, t, k++);
      }
      for (let x = 0; x <= mz.cols; x++) for (let y = 0; y < mz.rows; y++) {
        if (!vWall(x, y) || (y > 0 && vWall(x, y - 1))) continue;
        let e = y; while (e + 1 < mz.rows && vWall(x, e + 1)) e++;
        strip(ox + x * cell - t / 2, oy + y * cell - t / 2, t, (e - y + 1) * cell + t, k++ * 7);
      }
      wrap.innerHTML = html.join('');
      stEls = new Map();
      for (const s of mz.stickers) {
        const im = document.createElement('img');
        const sz = cell * .62, h = sz * Math.min(1, s.s.h / s.s.w), w = sz * Math.min(1, s.s.w / s.s.h);
        im.className = 'gz-st' + (got.has(s.cell) ? ' is-got' : '');
        im.src = s.s.src; im.alt = ''; im.draggable = false;
        im.style.cssText = `left:${ox + (s.cell % mz.cols + .5) * cell - w / 2}px;top:${oy + (((s.cell / mz.cols) | 0) + .5) * cell - h / 2}px;width:${w}px;height:${h}px;rotate:${((s.cell * 37) % 30) - 15}deg`;
        wrap.appendChild(im); stEls.set(s.cell, im);
      }
      me = document.createElement('div');
      me.className = 'gz-me';
      me.style.cssText = `width:${cell}px;height:${cell * .9}px`;
      me.innerHTML = `<img src="${ctx.me}" alt="" draggable="false">`;
      dark = document.createElement('div');
      dark.className = 'gz-dark';
      const R = Math.max(80, cell * 2.1);
      dark.style.background = `radial-gradient(circle ${R}px at 50% 50%, transparent 0, transparent 40%, var(--bg) 100%)`;
      msg = document.createElement('p');
      msg.className = 'gz-msg'; msg.setAttribute('aria-live', 'polite');
      msg.textContent = `maze ${mi + 1} of ${SIZES.length} · stickers ${got.size}/${mz.stickers.length}`;
      const end = document.createElement('button');
      end.type = 'button'; end.className = 'gz-end'; end.textContent = 'end run';
      end.addEventListener('click', () => ctx.end(score));
      end.addEventListener('pointerdown', (e) => e.stopPropagation());
      wrap.append(me, dark, msg, end);
      place(true);
    }

    function place(instant = false) {
      const cx = ox + (px + .5) * cell, cy = oy + (py + .5) * cell;
      if (instant) { me.style.transition = dark.style.transition = 'none'; }
      me.style.transform = `translate3d(${cx - cell / 2}px,${cy - cell * .5}px,0)`;
      dark.style.transform = `translate3d(${cx - innerWidth}px,${cy - innerHeight}px,0)`;
      if (instant) { void me.offsetWidth; me.style.transition = dark.style.transition = ''; }
    }

    const open = (x: number, y: number, dx: number, dy: number) => {
      const c = y * mz.cols + x;
      if (dx === 1) return x < mz.cols - 1 && !mz.right[c];
      if (dx === -1) return x > 0 && !mz.right[c - 1];
      if (dy === 1) return y < mz.rows - 1 && !mz.down[c];
      if (dy === -1) return y > 0 && !mz.down[c - mz.cols];
      return false;
    };

    function step(dx: number, dy: number) {
      if (busy || !open(px, py, dx, dy)) return false;
      px += dx; py += dy;
      place();
      const c = py * mz.cols + px;
      const s = mz.stickers.find((x) => x.cell === c);
      if (s && !got.has(c)) {
        got.add(c); score += s.pts; ctx.score(score);
        stEls.get(c)?.classList.add('is-got');
        msg.textContent = `+${s.pts} · stickers ${got.size}/${mz.stickers.length}`;
      }
      if (px === mz.cols - 1 && py === mz.rows - 1) {
        busy = true;
        const secs = (performance.now() - t0) / 1000;
        const bonus = Math.max(0, Math.round((PAR[mi] - secs) * 4));
        score += bonus; ctx.score(score);
        msg.textContent = `out! ${bonus ? `+${bonus} time bonus` : 'no time bonus'}`;
        nextTimer = window.setTimeout(() => {
          if (mi + 1 >= SIZES.length) { ctx.end(score); return; }
          mi++; newMaze();
        }, 900);
      }
      return true;
    }

    // where to go from the pointer: toward it along the bigger axis, or the other axis if that one's walled
    function pointerDir(): [number, number] | null {
      if (!pointer) return null;
      const dx = pointer.x - (ox + (px + .5) * cell), dy = pointer.y - (oy + (py + .5) * cell);
      if (Math.abs(dx) < cell * .5 && Math.abs(dy) < cell * .5) return null;
      const h: [number, number] = [Math.sign(dx), 0], v: [number, number] = [0, Math.sign(dy)];
      const [a, b] = Math.abs(dx) >= Math.abs(dy) ? [h, v] : [v, h];
      if (open(px, py, a[0], a[1])) return a;
      if ((b[0] || b[1]) && open(px, py, b[0], b[1]) && Math.abs(b[0] ? dx : dy) > cell * .3) return b;
      return a;
    }
    function walk() {
      const d = pointer ? pointerDir() : heldDir;
      if (d) step(d[0], d[1]);
      stepTimer = (pointer || heldDir) ? window.setTimeout(walk, STEP_MS) : 0;
    }
    const startWalking = () => { if (!stepTimer) walk(); };

    const KEYS: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
      a: [-1, 0], d: [1, 0], w: [0, -1], s: [0, 1], A: [-1, 0], D: [1, 0], W: [0, -1], S: [0, 1],
    };
    const norm = (k: string) => (k.length === 1 ? k.toLowerCase() : k);
    const onKeyDown = (e: KeyboardEvent) => {
      const d = KEYS[e.key];
      if (!d || e.target instanceof HTMLInputElement) return;
      e.preventDefault();
      if (e.repeat) return;
      const k = norm(e.key);
      if (!keysDown.includes(k)) keysDown.push(k);
      heldDir = d;
      clearTimeout(stepTimer); stepTimer = 0;
      startWalking();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const i = keysDown.indexOf(norm(e.key));
      if (i < 0) return;
      keysDown.splice(i, 1);
      const last = keysDown[keysDown.length - 1];
      heldDir = last ? KEYS[last] : null;
    };
    const onDown = (e: PointerEvent) => {
      if (e.button > 0) return;
      try { wrap.setPointerCapture(e.pointerId); } catch { /* fine without */ }
      pointer = { x: e.clientX, y: e.clientY };
      clearTimeout(stepTimer); stepTimer = 0;
      startWalking();
    };
    const onMove = (e: PointerEvent) => { if (pointer) pointer = { x: e.clientX, y: e.clientY }; };
    const onUp = () => { pointer = null; };
    const onResize = () => { clearTimeout(resizeTimer); resizeTimer = window.setTimeout(layout, 120); };
    const onBlur = () => { keysDown.length = 0; heldDir = null; pointer = null; };

    newMaze();
    ctx.score(0);
    const tickClock = () => { if (!busy) ctx.time?.(Math.floor((performance.now() - t0) / 1000)); };
    tickClock();
    clock = window.setInterval(tickClock, 500);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerup', onUp);
    wrap.addEventListener('pointercancel', onUp);

    return () => {
      clearTimeout(stepTimer); clearTimeout(nextTimer); clearTimeout(resizeTimer); clearInterval(clock);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      ctx.time?.(null);
      wrap.remove(); style.remove();
    };
  },
};

export default game;
