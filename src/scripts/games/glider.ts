// Paper Plane (one-button flyer): a folded paper plane drifts down; tap for a hop, hold to keep climbing
// (pointer, Space, ↑ or W). Strips of tape come in from the right with a gap to fly through. Score = gaps passed.
// The gaps narrow and the strips speed up a little with every gap. Forgiving on purpose: soft gravity, capped fall
// speed, the hitbox is smaller than the plane, the plane waits in the air until the first tap, and the ceiling only
// stops you. Styles are inline; motion is transform / opacity only; rAF runs only during the round.
// The flyer is the user's cut-out (ctx.me), falling back to a folded-paper plane if there's no image.
// Reduced motion: the plane doesn't tilt and the score pops fade in place.
import type { Game, GameCtx } from './types';
import grey from '../../assets/tape/grey.webp?url';
import cream from '../../assets/tape/cream.webp?url';
import purple from '../../assets/tape/purple.webp?url';

const TAPES = [cream, grey, purple];
// a simple folded-paper plane (UI shape, not an illustration): body, the near wing's fold, and a crease
const PLANE = `<svg viewBox="0 0 60 36" width="100%" height="100%" aria-hidden="true">
<path d="M2 16 L58 4 L20 22 Z" fill="#f7f3ea" stroke="#9c927f" stroke-width="1.2" stroke-linejoin="round"/>
<path d="M20 22 L58 4 L26 34 Z" fill="#e6ddcb" stroke="#9c927f" stroke-width="1.2" stroke-linejoin="round"/>
<path d="M20 22 L24 28" stroke="#9c927f" stroke-width="1"/></svg>`;

interface Wall { x: number; gapY: number; gap: number; top: HTMLElement; bot: HTMLElement; passed: boolean }

const game: Game = {
  id: 'glider',
  name: 'Paper Plane',
  blurb: 'Tap or hold to fly up through the gaps in the tape.',
  start(ctx: GameCtx) {
    const { root, reducedMotion: rm } = ctx;
    let W = innerWidth, H = innerHeight;
    const small = H < 640 || W < 520;
    // the flyer is the user's cut-out (288x530) when the page passes it in, else the folded-paper plane
    const meFly = !!ctx.me;
    const PH = meFly ? (small ? 84 : 104) : (small ? 48 : 60) * 0.6;
    const PW = meFly ? Math.round(PH * 288 / 530) : (small ? 48 : 60);
    // hitbox as fractions of the flyer box (forgiving: the middle only)
    const HB = meFly ? { x0: 0.22, x1: 0.78, y0: 0.14, y1: 0.86 } : { x0: 0.18, x1: 0.86, y0: 0.22, y1: 0.8 };
    // a taller flyer gets taller gaps, so the game is as hard as with the plane
    const extra = meFly ? PH * (HB.y1 - HB.y0) - 36 * 0.58 : 0;
    const T = small ? 50 : 60; // strip thickness
    const TOP = 52; // below the HUD
    const best = Number(readBest('glider'));

    const plane = document.createElement('div');
    plane.style.cssText = `position:absolute;left:0;top:0;width:${PW}px;height:${PH}px;z-index:2;will-change:transform;`;
    if (meFly) {
      const im = document.createElement('img');
      im.src = ctx.me; im.alt = ''; im.draggable = false;
      // a sticker-style white edge so the photo reads on the dark page (a static filter, never animated)
      im.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;pointer-events:none;user-select:none;filter:drop-shadow(1.5px 0 0 #fff) drop-shadow(-1.5px 0 0 #fff) drop-shadow(0 1.5px 0 #fff) drop-shadow(0 -1.5px 0 #fff);';
      plane.append(im);
    } else plane.innerHTML = PLANE;
    const bestEl = label(`best ${best}`);
    bestEl.style.top = '58px';
    const hint = label('tap or hold to fly');
    hint.style.top = '58%';
    root.append(plane, bestEl, hint);

    const px = Math.round(Math.max(60, W * 0.22));
    let py = H * 0.42, vy = 0;
    let held = false, started = false, alive = true, raf = 0, endT = 0, last = performance.now();
    let score = 0, dist = 0, nextAt = 0;
    const walls: Wall[] = [];

    const G = 0.0011; // gravity, px/ms²
    const LIFT = 0.0027; // upward push while held
    const HOP = -0.3; // a tap's kick
    const speed = () => Math.min(0.34, 0.19 + score * 0.004) * Math.max(0.75, Math.min(1, W / 1000));
    const gapFor = () => extra + Math.max(Math.min(150, H * 0.26), Math.min(260, H * 0.4) - score * 4);
    const spacing = () => Math.max(250, Math.min(360, W * 0.34));

    const strip = (len: number, img: string, flip: boolean) => {
      // a vertical strip of tape: a horizontal tape image rotated 90° inside a T-wide box
      const box = document.createElement('div');
      box.style.cssText = `position:absolute;left:0;top:0;width:${T}px;height:${len}px;`;
      const tape = document.createElement('div');
      tape.style.cssText = `position:absolute;left:${T / 2 - len / 2}px;top:${len / 2 - T / 2}px;width:${len}px;height:${T}px;background:url(${img}) center/100% 100% no-repeat;transform:rotate(${flip ? -90 : 90}deg);`;
      box.append(tape);
      return box;
    };

    function addWall() {
      const gap = gapFor();
      const prev = walls.length ? walls[walls.length - 1].gapY : H * 0.5;
      const lo = TOP + 30 + gap / 2, hi = H - 30 - gap / 2;
      // keep each gap within reach of the last one
      const reach = H * 0.32;
      const gy = Math.max(lo, Math.min(hi, prev + (Math.random() * 2 - 1) * reach));
      const img = TAPES[walls.length % TAPES.length];
      const topLen = Math.max(0, gy - gap / 2), botLen = Math.max(0, H - (gy + gap / 2));
      const top = strip(topLen + 20, img, false), bot = strip(botLen + 20, img, true);
      root.append(top, bot);
      walls.push({ x: W + 10, gapY: gy, gap, top, bot, passed: false });
    }

    const putWall = (w: Wall) => {
      w.top.style.transform = `translate(${w.x.toFixed(1)}px,${-20}px)`;
      w.bot.style.transform = `translate(${w.x.toFixed(1)}px,${(w.gapY + w.gap / 2).toFixed(1)}px)`;
    };
    const putPlane = () => {
      // the cut-out leans forward into the flight and tips with the climb / fall
      const a = rm ? 0 : meFly ? 12 + Math.max(-18, Math.min(28, vy * 60)) : Math.max(-22, Math.min(35, vy * 70));
      plane.style.transform = `translate(${px}px,${py.toFixed(1)}px) rotate(${a.toFixed(1)}deg)`;
    };
    putPlane();

    function pop(text: string, x: number, y: number, bad = false) {
      const p = document.createElement('span');
      p.className = 'gm-pop mono' + (bad ? ' is-bad' : '');
      p.textContent = text;
      p.style.left = x + 'px'; p.style.top = y + 'px';
      root.append(p);
      setTimeout(() => p.remove(), 450);
    }

    function crash() {
      alive = false;
      plane.animate([{ opacity: 1 }, { opacity: 0.35 }, { opacity: 1 }, { opacity: 0.35 }], { duration: 500 });
      // the cut-out tumbles a little on a crash (transform only, skipped for reduced motion)
      if (meFly && !rm) plane.firstElementChild?.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(-35deg) translateY(10px)' }], { duration: 500, easing: 'ease-in', fill: 'forwards' });
      endT = window.setTimeout(() => ctx.end(score), 700);
    }

    function press() {
      if (!alive) return;
      held = true;
      if (!started) { started = true; hint.remove(); nextAt = 0; }
      vy = Math.min(vy, HOP);
    }
    const release = () => { held = false; };

    function tick(t: number) {
      const dt = Math.min(32, Math.max(1, t - last));
      last = t;
      if (!alive) { raf = 0; return; }
      if (!started) {
        // bob in place until the first tap
        py = H * 0.42 + Math.sin(t / 300) * (rm ? 0 : 6);
        putPlane();
        raf = requestAnimationFrame(tick);
        return;
      }
      vy += (held ? G - LIFT : G) * dt;
      vy = Math.max(-0.42, Math.min(0.42, vy));
      py += vy * dt;
      if (py < TOP) { py = TOP; vy = Math.max(0, vy); }
      const sp = speed();
      dist += sp * dt;
      if (dist >= nextAt) { addWall(); nextAt = dist + spacing(); }
      // a forgiving hitbox: the middle of the plane
      const hx0 = px + PW * HB.x0, hx1 = px + PW * HB.x1, hy0 = py + PH * HB.y0, hy1 = py + PH * HB.y1;
      if (hy1 >= H - 4) { py = H - 4 - PH * HB.y1; putPlane(); crash(); return; }
      for (let i = walls.length - 1; i >= 0; i--) {
        const w = walls[i];
        w.x -= sp * dt;
        putWall(w);
        const gTop = w.gapY - w.gap / 2, gBot = w.gapY + w.gap / 2;
        if (hx1 > w.x + 4 && hx0 < w.x + T - 4 && (hy0 < gTop || hy1 > gBot)) { putPlane(); crash(); return; }
        if (!w.passed && hx0 > w.x + T) {
          w.passed = true;
          score++;
          ctx.score(score);
          if (score > best && best > 0) { bestEl.textContent = 'new best!'; bestEl.style.color = 'var(--accent-ink)'; }
          const close = Math.min(hy0 - gTop, gBot - hy1) < 10;
          pop(close ? 'close!' : '+1', px + PW * 0.3, py - 22);
        }
        if (w.x < -T - 10) { w.top.remove(); w.bot.remove(); walls.splice(i, 1); }
      }
      putPlane();
      raf = requestAnimationFrame(tick);
    }

    const onDown = (e: PointerEvent) => { if (e.button > 0) return; e.preventDefault(); press(); };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W')) return;
      e.preventDefault();
      if (!e.repeat) press();
    };
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') release(); };
    const onResize = () => { W = innerWidth; H = innerHeight; };
    root.addEventListener('pointerdown', onDown);
    addEventListener('pointerup', release);
    addEventListener('pointercancel', release);
    addEventListener('blur', release);
    addEventListener('keydown', onKeyDown);
    addEventListener('keyup', onKeyUp);
    addEventListener('resize', onResize);
    ctx.score(0);
    ctx.time?.(null);
    raf = requestAnimationFrame(tick);

    return () => {
      alive = false;
      clearTimeout(endT);
      if (raf) cancelAnimationFrame(raf);
      root.removeEventListener('pointerdown', onDown);
      removeEventListener('pointerup', release);
      removeEventListener('pointercancel', release);
      removeEventListener('blur', release);
      removeEventListener('keydown', onKeyDown);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('resize', onResize);
      plane.remove(); bestEl.remove(); hint.remove();
      walls.forEach((w) => { w.top.remove(); w.bot.remove(); });
    };
  },
};

function readBest(id: string) { try { return localStorage.getItem(`nf-game-best:${id}`) || '0'; } catch { return '0'; } }
function label(text: string) {
  const el = document.createElement('p');
  el.className = 'mono';
  el.textContent = text;
  el.style.cssText = 'position:absolute;left:0;right:0;margin:0;text-align:center;color:var(--muted);font-size:13px;pointer-events:none;';
  return el;
}

export default game;
