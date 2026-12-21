// "breakout" (Scrap Breaker): bounce the cassette off a ruler to break the rows of paper scraps. Where it hits the
// ruler sets the angle (centre = straight up, ends = up to 60°). Clearing a wall brings a new one, a little faster.
// Three lives; score = scraps broken. A ball lost right next to the ruler says "so close".
// Input: the ruler follows the pointer (mouse move, or drag anywhere on touch); ← → / A D move it; tap, click or Space
// launches. The ball moves in small substeps so it can't tunnel through a scrap. rAF only during the round.
// Reduced motion: scraps fade instead of tumbling, no ruler squash, no spin.
import type { Game, GameCtx } from './types';

const TINT = ['var(--paper)', '#efe3c8', '#e4ecf2', '#f2dede', '#e6efdc'];

const CSS = `
.sb { position: absolute; inset: 0; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; }
.sb-brick { position: absolute; box-sizing: border-box; color: #0000; box-shadow: 0 2px 3px color-mix(in srgb, var(--shadow, #000) 50%, transparent); clip-path: polygon(0 6%, 12% 0, 40% 5%, 68% 0, 100% 4%, 98% 52%, 100% 96%, 70% 100%, 38% 94%, 10% 100%, 1% 92%, 2% 46%); transition: transform .35s ease-in, opacity .35s ease-in; }
.sb-brick.is-hit { opacity: 0; }
.sb.is-rm .sb-brick { transition: opacity .2s; }
.sb-ruler { position: absolute; left: 0; top: 0; will-change: transform; }
.sb-ruler-in { position: absolute; inset: 0; border-radius: 3px;
  background: repeating-linear-gradient(90deg, #0000 0 9px, color-mix(in srgb, #000 45%, transparent) 9px 10px) 0 0 / 100% 40% no-repeat, #e8cf7a;
  box-shadow: 0 3px 6px color-mix(in srgb, var(--shadow, #000) 55%, transparent); }
.sb-ball { position: absolute; left: 0; top: 0; pointer-events: none; will-change: transform; }
.sb-ball img { display: block; width: 100%; height: auto; }
.sb-lives { position: absolute; right: 14px; bottom: 10px; display: flex; gap: 6px; pointer-events: none; }
.sb-lives img { width: 26px; height: auto; transition: opacity .3s; }
.sb-lives img.is-gone { opacity: .2; }
.sb-best { position: absolute; left: 14px; bottom: 10px; margin: 0; color: var(--muted); font-size: 12px; pointer-events: none; }
.sb-best.is-new { color: var(--accent-ink); }
.sb-hint { position: absolute; left: 0; right: 0; margin: 0; text-align: center; color: var(--muted); font-size: 14px; pointer-events: none; }
`;

interface Brick { x: number; y: number; w: number; h: number; el: HTMLElement; live: boolean }

const game: Game = {
  id: 'breakout',
  name: 'Scrap Breaker',
  blurb: 'Move the ruler to bounce the cassette and break the paper scraps. Three lives.',
  start(ctx: GameCtx) {
    const rm = ctx.reducedMotion;
    const cas = ctx.stickers.find((s) => s.kind === 'cassette') ?? ctx.stickers[0];
    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = document.createElement('div');
    wrap.className = 'sb' + (rm ? ' is-rm' : '');
    const ruler = document.createElement('div');
    ruler.className = 'sb-ruler';
    ruler.innerHTML = '<div class="sb-ruler-in"></div>';
    const ball = document.createElement('div');
    ball.className = 'sb-ball';
    ball.innerHTML = `<img src="${cas.src}" alt="" draggable="false">`;
    const lives = document.createElement('div');
    lives.className = 'sb-lives';
    for (let i = 0; i < 3; i++) { const im = document.createElement('img'); im.src = cas.src; im.alt = ''; lives.append(im); }
    const bestEl = document.createElement('p');
    bestEl.className = 'sb-best mono';
    const hint = document.createElement('p');
    hint.className = 'sb-hint mono';
    wrap.append(ruler, ball, lives, bestEl, hint);
    ctx.root.append(style, wrap);

    let best = 0;
    try { best = Number(localStorage.getItem('nf-game-best:breakout') || 0); } catch { /* blocked */ }

    let W = innerWidth, H = innerHeight;
    let pw = 120, ph = 16, py = H - 64, px = W / 2, target = W / 2;
    let r = 16, bw = 40, bx = 0, by = 0, vx = 0, vy = 0, spin = 0, ang = 0;
    let speed = 400, wall = 0, score = 0, life = 3, stuck = true, alive = true, raf = 0, last = performance.now();
    let bricks: Brick[] = [], left = 0, keyDir = 0, autoT = 0, endT = 0, wallT = 0;
    const timers = new Set<number>();
    const later = (fn: () => void, ms: number) => { const id = window.setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };

    const showBest = () => {
      const beat = best > 0 && score > best;
      bestEl.textContent = beat ? 'new best!' : `best ${best}`;
      bestEl.classList.toggle('is-new', beat);
    };
    function sizes() {
      W = innerWidth; H = innerHeight;
      pw = Math.round(Math.min(150, Math.max(90, W * 0.2)));
      py = H - 64;
      r = Math.round(Math.min(18, Math.max(13, Math.min(W, H) * 0.022)));
      bw = r * 2.5;
      ruler.style.width = pw + 'px'; ruler.style.height = ph + 'px';
      ball.style.width = bw + 'px';
      hint.style.top = py - 90 + 'px';
      px = Math.min(W - pw / 2, Math.max(pw / 2, px)); target = px;
    }
    function buildWall() {
      for (const b of bricks) b.el.remove();
      bricks = [];
      const cols = W < 600 ? 6 : 9, rows = Math.min(7, 4 + wall);
      const aw = Math.min(W - 24, 780), gap = 6, top = 74;
      const w = (aw - gap * (cols - 1)) / cols, hh = Math.min(26, Math.max(18, (H * 0.36 - top) / rows - gap));
      const x0 = (W - aw) / 2;
      for (let rr = 0; rr < rows; rr++) for (let c = 0; c < cols; c++) {
        const el = document.createElement('div');
        el.className = 'sb-brick';
        const x = x0 + c * (w + gap), y = top + rr * (hh + gap);
        el.style.cssText = `left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;width:${w.toFixed(1)}px;height:${hh.toFixed(1)}px;background:${TINT[(rr * 3 + c * 7 + wall) % TINT.length]};rotate:${(((rr * 31 + c * 17) % 7) - 3) * 0.5}deg`;
        wrap.append(el);
        bricks.push({ x, y, w, h: hh, el, live: true });
      }
      left = bricks.length;
      speed = Math.min(Math.max(300, Math.min(W, H) * 0.62), 470) * (1 + 0.12 * wall);
    }
    function park() {
      stuck = true;
      bx = px; by = py - r - 1; vx = vy = 0;
      hint.textContent = 'tap or Space to launch';
      hint.style.opacity = '1';
      clearTimeout(autoT);
      autoT = window.setTimeout(launch, 2500);
    }
    function launch() {
      if (!alive || !stuck) return;
      clearTimeout(autoT);
      stuck = false;
      const a = (Math.random() - 0.5) * 0.7;
      vx = speed * Math.sin(a); vy = -speed * Math.cos(a);
      hint.style.opacity = '0';
    }
    function floatUp(text: string, x: number, y: number, bad = false) {
      const pop = document.createElement('span');
      pop.className = 'gm-pop mono' + (bad ? ' is-bad' : '');
      pop.textContent = text;
      pop.style.left = x - 10 + 'px'; pop.style.top = y - 12 + 'px';
      wrap.append(pop);
      later(() => pop.remove(), 450);
    }
    function breakBrick(b: Brick) {
      b.live = false; left--; score++;
      ctx.score(score); showBest();
      b.el.classList.add('is-hit');
      if (!rm) b.el.style.transform = `translate(${(Math.random() - 0.5) * 30}px, 40px) rotate(${(Math.random() - 0.5) * 50}deg) scale(.7)`;
      later(() => b.el.remove(), 400);
      floatUp('+1', b.x + b.w / 2, b.y + b.h + 12);
      if (left === 0) {
        wall++;
        stuck = true; vx = vy = 0;
        hint.textContent = 'wall cleared! a faster one…';
        hint.style.opacity = '1';
        wallT = window.setTimeout(() => { if (!alive) return; buildWall(); park(); }, 900);
      }
    }
    function squash() {
      if (rm) return;
      (ruler.firstElementChild as HTMLElement).animate([{ scale: '1.08 0.7' }, { scale: '1 1' }], { duration: 180, easing: 'ease-out' });
    }

    function sub(h: number) {
      bx += vx * h; by += vy * h;
      if (bx < r) { bx = r; vx = Math.abs(vx); }
      else if (bx > W - r) { bx = W - r; vx = -Math.abs(vx); }
      if (by < 60 + r) { by = 60 + r; vy = Math.abs(vy); }
      // the ruler
      if (vy > 0 && by + r >= py && by - r < py + ph && bx > px - pw / 2 - r * 0.7 && bx < px + pw / 2 + r * 0.7) {
        const off = Math.max(-1, Math.min(1, (bx - px) / (pw / 2)));
        // a little scatter, and never quite straight up, so the ball can't loop forever through one gap
        let a = off * 1.05 + (Math.random() - 0.5) * 0.1;
        if (Math.abs(a) < 0.12) a = a < 0 ? -0.12 : 0.12;
        vx = speed * Math.sin(a); vy = -speed * Math.cos(a);
        by = py - r;
        spin = off * 12;
        squash();
        return;
      }
      // one scrap per substep
      for (const b of bricks) {
        if (!b.live) continue;
        const cx = Math.max(b.x, Math.min(bx, b.x + b.w)), cy = Math.max(b.y, Math.min(by, b.y + b.h));
        const dx = bx - cx, dy = by - cy;
        if (dx * dx + dy * dy >= r * r) continue;
        // bounce off the side we came through
        const pen = [bx + r - b.x, b.x + b.w - (bx - r), by + r - b.y, b.y + b.h - (by - r)];
        const m = Math.min(...pen);
        if (m === pen[0] && vx > 0) vx = -vx;
        else if (m === pen[1] && vx < 0) vx = -vx;
        else if (m === pen[2] && vy > 0) vy = -vy;
        else if (m === pen[3] && vy < 0) vy = -vy;
        else vy = -vy;
        breakBrick(b);
        break;
      }
    }

    function tick(t: number) {
      const dt = Math.min(0.033, Math.max(0.001, (t - last) / 1000));
      last = t;
      if (keyDir) target = px + keyDir * 700 * dt;
      px = Math.min(W - pw / 2, Math.max(pw / 2, target));
      if (stuck) { bx = px; by = py - r - 1; }
      else {
        const n = Math.max(1, Math.ceil((speed * dt) / (r * 0.5)));
        for (let i = 0; i < n && !stuck; i++) sub(dt / n);
        if (by - r > H) {
          // lost it
          const gap = Math.max(0, Math.abs(bx - px) - pw / 2);
          life--;
          (lives.children[2 - life] as HTMLElement | undefined)?.classList.add('is-gone');
          if (gap < 30) floatUp('so close!', Math.min(W - 80, Math.max(20, bx)), py - 30, true);
          if (life <= 0) {
            alive = false; raf = 0;
            ruler.style.transform = `translate(${(px - pw / 2).toFixed(1)}px, ${py}px)`;
            endT = window.setTimeout(() => ctx.end(score), 700);
            return;
          }
          park();
        }
      }
      if (!stuck) { spin *= 0.98; ang = (ang + spin * dt * 60) % 360; }
      ruler.style.transform = `translate(${(px - pw / 2).toFixed(1)}px, ${py}px)`;
      const bh = bw * cas.h / cas.w;
      ball.style.transform = `translate(${(bx - bw / 2).toFixed(1)}px, ${(by - bh / 2).toFixed(1)}px)` + (rm ? '' : ` rotate(${ang.toFixed(1)}deg)`);
      raf = requestAnimationFrame(tick);
    }

    const onMove = (e: PointerEvent) => { if (alive) target = e.clientX; };
    const onDown = (e: PointerEvent) => {
      if (!alive || e.button > 0) return;
      e.preventDefault();
      target = e.clientX;
      if (stuck && left > 0) launch();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!alive) return;
      if (e.key === 'ArrowLeft' || e.key === 'a') { keyDir = -1; e.preventDefault(); }
      else if (e.key === 'ArrowRight' || e.key === 'd') { keyDir = 1; e.preventDefault(); }
      else if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'Enter') { e.preventDefault(); if (stuck && left > 0) launch(); }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if ((e.key === 'ArrowLeft' || e.key === 'a') && keyDir < 0) keyDir = 0;
      if ((e.key === 'ArrowRight' || e.key === 'd') && keyDir > 0) keyDir = 0;
    };
    const onBlur = () => { keyDir = 0; };
    let rsT = 0;
    const onResize = () => {
      clearTimeout(rsT);
      rsT = window.setTimeout(() => {
        const oldW = W;
        sizes();
        // re-lay the remaining scraps for the new width (score and progress kept)
        if (Math.abs(oldW - W) > 40) {
          const done = bricks.filter((b) => !b.live).length;
          buildWall();
          bricks.slice(0, done).forEach((b) => { b.live = false; b.el.remove(); left--; });
        }
      }, 120);
    };

    sizes();
    buildWall();
    park();
    showBest();
    ctx.score(0);
    ctx.time?.(null);
    wrap.addEventListener('pointerdown', onDown);
    wrap.addEventListener('pointermove', onMove);
    addEventListener('keydown', onKey);
    addEventListener('keyup', onKeyUp);
    addEventListener('blur', onBlur);
    addEventListener('resize', onResize);
    raf = requestAnimationFrame((t) => { last = t; tick(t); });

    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(autoT); clearTimeout(endT); clearTimeout(wallT); clearTimeout(rsT);
      timers.forEach(clearTimeout); timers.clear();
      wrap.removeEventListener('pointerdown', onDown);
      wrap.removeEventListener('pointermove', onMove);
      removeEventListener('keydown', onKey);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', onBlur);
      removeEventListener('resize', onResize);
      wrap.remove(); style.remove();
    };
  },
};

export default game;
