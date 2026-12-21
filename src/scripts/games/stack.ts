// Tape Tower (timing-stack): a paper scrap slides back and forth above the tower; tap (or Space / Enter) to drop it.
// The part hanging past the scrap below is cut off and falls, so the next scrap is narrower. A drop within a few px
// is "perfect": it snaps into place, keeps its width and scores +1 extra; three perfects in a row grow it back a bit.
// Score = floors + perfect bonuses. Missing the tower completely ends the round (with a short freeze on the missed
// scrap and how far off it was). The rules live in stack-sim.ts, which the leaderboard Worker re-runs from the daily
// seed and the tap times, so this file only draws: the sim's logical field (FW units wide) is scaled to the screen.
// Two taped marker lines show where you pass your best and today's #10 (or the next rank above you).
// Styles are inline (no 404.css rules), motion is transform / opacity only, and rAF runs only during the round.
// Reduced motion: no squash, no tumbling offcuts (they just drop), no camera easing.
import type { Game, GameCtx } from './types';
import cream from '../../assets/tape/cream.webp?url';
import { FW, StackSim, daySeed, utcDay, type Drop } from './stack-sim';

const PAPERS = ['#f3ead8', '#e6d2ad', '#dcd2ec', '#f7f3ea', '#d6e4d2', '#f1d9cf'];

interface Bit { el: HTMLElement; x: number; y: number; vy: number; a: number; va: number; hold: number }
interface Mark { el: HTMLElement; text: HTMLElement; score: number; key: string; name: string; passed: boolean; hidden: boolean; vis: boolean; y: number }

const game: Game = {
  id: 'stack',
  name: 'Tape Tower',
  blurb: 'Tap to drop each scrap on the tower. Overhang gets cut off.',
  start(ctx: GameCtx) {
    const { root, reducedMotion: rm } = ctx;
    const W = innerWidth, H = innerHeight;
    // logical units -> px: the field is FW wide, centred, a bit bigger on wide screens
    const s = Math.min(W / FW, 1.3, (H - 140) / 520);
    const ox = (W - FW * s) / 2;
    const BH = 28; // scrap height, logical
    const baseY = (H - 70) / s; // the desk line, logical (world y grows down, like the screen)
    const best = Number(readBest('stack'));
    const sim = new StackSim(ctx.seed ?? daySeed(utcDay()));
    const taps: number[] = [];

    const world = document.createElement('div');
    world.style.cssText = `position:absolute;left:0;top:0;width:${FW}px;height:100%;transform-origin:0 0;will-change:transform;`;
    const desk = document.createElement('div');
    desk.style.cssText = `position:absolute;left:${-ox / s}px;width:${W / s}px;height:3px;background:color-mix(in srgb, var(--text) 30%, transparent);`;
    const bestEl = label(best > 0 ? `best ${best}` : 'first try');
    bestEl.style.top = '58px';
    const hint = label('tap to drop');
    hint.style.top = '42%';
    root.append(world, bestEl, hint);
    world.append(desk);

    const scrap = (w: number, i: number, tape: boolean) => {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${BH}px;`;
      const inner = document.createElement('div');
      inner.style.cssText = `position:absolute;inset:0;background:${PAPERS[i % PAPERS.length]};border-radius:2px;box-shadow:0 2px 0 rgba(0,0,0,.18);transform-origin:50% 100%;`;
      el.append(inner);
      if (tape && w > 34) {
        const t = document.createElement('div');
        const tw = Math.min(54, w * 0.5);
        t.style.cssText = `position:absolute;left:50%;bottom:-7px;width:${tw}px;height:13px;z-index:1;margin-left:${-tw / 2}px;background:url(${cream}) center/100% 100% no-repeat;opacity:.9;transform:rotate(${(i % 2 ? -1 : 1) * (2 + (i * 7) % 5)}deg);`;
        el.append(t);
      }
      return el;
    };
    const put = (el: HTMLElement, x: number, y: number, a = 0) => {
      el.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)${a ? ` rotate(${a.toFixed(1)}deg)` : ''}`;
    };

    const floorY = (i: number) => baseY - (i + 1) * BH;
    const floorEls: HTMLElement[] = [];
    const base = scrap(sim.floors[0].w, 0, false);
    world.append(base);
    floorEls.push(base);
    put(base, sim.floors[0].x, floorY(0));
    desk.style.transform = `translateY(${baseY}px)`;

    let raf = 0, endT = 0, t0 = performance.now(), last = t0;
    let cam = 0, camT = 0, mEl: HTMLElement;
    let frozen = 0; // performance.now() until which the camera and offcuts hold still (the near-miss freeze)
    const bits: Bit[] = [];

    // ---- marker lines: your best, and today's #10 / the next rank above you (from the shell's board) ----
    // A line sits on the floor whose landing passes that score if every drop from now on scores 1 (so perfects pull it
    // closer); landing past it pops "new best!" / "passed <name>!".
    const marks: Mark[] = [];
    const markFloor = (t: number) => sim.floors.length - 1 + (t + 1 - sim.score);
    function markEl(kind: string) {
      const el = document.createElement('div');
      const col = kind === 'best' ? 'var(--accent)' : '#e9b872';
      el.style.cssText = `position:absolute;left:${(8 - ox) / s}px;top:0;width:${(W - 16) / s}px;height:0;border-top:${2 / s}px dashed ${col};opacity:.85;pointer-events:none;transition:opacity .3s;`;
      const tape = document.createElement('div');
      tape.style.cssText = `position:absolute;left:${6 / s}px;top:${-9 / s}px;width:${30 / s}px;height:${14 / s}px;background:url(${cream}) center/100% 100% no-repeat;opacity:.85;transform:rotate(-6deg);`;
      const text = document.createElement('span');
      text.className = 'mono';
      text.style.cssText = `position:absolute;right:${4 / s}px;bottom:${3 / s}px;font-size:${12 / s}px;color:${col};white-space:nowrap;`;
      el.append(tape, text);
      world.append(el);
      return { el, text };
    }
    function setMark(key: string, score: number, text: string, name: string) {
      let m = marks.find((x) => x.key === key);
      if (!m) { m = { ...markEl(key), score, key, name, passed: false, y: 0, vis: true, hidden: false }; marks.push(m); }
      m.hidden = false;
      if (m.score !== score) m.passed = false;
      m.score = score; m.name = name;
      m.text.textContent = text;
      m.y = floorY(markFloor(score));
      put(m.el, 0, m.y);
      showMark(m);
    }
    // a line only shows once it's below the HUD (it scrolls into view as the tower grows)
    const showMark = (m: Mark) => {
      const vis = !m.passed && !m.hidden && m.y * s + cam > 96;
      if (vis !== m.vis) { m.vis = vis; m.el.style.opacity = vis ? '.85' : '0'; }
    };
    function refreshMarks() {
      const tg = ctx.target?.(sim.score);
      if (best > 0 && sim.score <= best) setMark('best', best, tg && tg.score === best ? `your best ${best} · ${tg.label.replace(/\s+\d+$/, '')}` : `your best ${best}`, '');
      if (tg && tg.score > 0 && tg.score !== best) setMark('rival', tg.score, tg.label, tg.name);
      else { const m = marks.find((x) => x.key === 'rival'); if (m) { m.hidden = true; showMark(m); } }
    }
    function crossMarks(sx: number, sy: number) {
      for (const m of marks) {
        if (m.passed || sim.score <= m.score) continue;
        m.passed = true;
        pop(m.key === 'best' ? 'new best!' : `passed ${m.name}!`, sx, sy - 26, false, true);
        m.vis = false;
        if (rm) { m.el.style.opacity = '0'; continue; }
        const tf = m.el.style.transform;
        m.el.animate([{ transform: `${tf} scaleY(1)`, opacity: 1 }, { transform: `${tf} scaleY(4)`, opacity: 1 }, { transform: tf, opacity: 0 }], { duration: 420, easing: 'ease-out' })
          .onfinish = () => { if (m.passed) m.el.style.opacity = '0'; };
      }
    }

    function next() {
      const i = sim.floors.length;
      mEl = scrap(sim.mw, i, true);
      world.append(mEl);
      put(mEl, sim.posAt(performance.now() - t0), floorY(i));
      camT = Math.max(0, ((i + 1) * BH - (baseY - (H * 0.42) / s)) * s);
      if (rm) cam = camT;
    }

    function pop(text: string, x: number, y: number, bad = false, big = false) {
      const p = document.createElement('span');
      p.className = 'gm-pop mono' + (bad ? ' is-bad' : '') + (big ? ' is-big' : '');
      p.textContent = text;
      p.style.left = x + 'px'; p.style.top = y + 'px';
      p.style.transform = 'translateX(-50%)';
      root.append(p);
      setTimeout(() => p.remove(), big ? 1500 : 450);
      return p;
    }

    function cut(x: number, w: number, y: number, i: number, side: number, hold = 0) {
      const el = scrap(w, i, false);
      world.append(el);
      bits.push({ el, x, y, vy: 0, a: 0, va: rm ? 0 : side * (0.05 + ((i * 37) % 11) / 180), hold });
      put(el, x, y);
      return el;
    }

    function setScore() {
      ctx.score(sim.score);
      if (sim.score > best && best > 0) { bestEl.textContent = 'new best!'; bestEl.style.color = 'var(--accent-ink)'; }
    }

    const toPx = (x: number, y: number) => [ox + x * s, y * s + cam] as const;

    function onDrop(d: Drop) {
      const y = floorY(d.i);
      const [sx, sy0] = toPx(d.at + sim.mw / 2, y);
      const sy = sy0 - 8;
      if (d.kind === 'miss') {
        // a clean miss: freeze on the scrap with how far off it was, then it falls and the round ends
        mEl.remove();
        const hold = rm ? 500 : 650;
        const el = cut(d.x, d.w, y, d.i, d.x < sim.top.x ? -1 : 1, performance.now() + hold);
        el.style.outline = '2px solid #e98a7a';
        el.style.outlineOffset = '2px';
        const px = Math.max(1, Math.round(d.off * s));
        const [cx] = toPx(d.x + d.w / 2, y);
        const lab = pop(d.off < 14 ? `${px}px off` : 'missed', cx, sy - 6, true, true);
        lab.style.animationDelay = `${hold - 200}ms`;
        frozen = performance.now() + hold;
        endT = window.setTimeout(() => ctx.end(sim.score, { taps }), hold + 650);
        return;
      }
      if (d.kind === 'perfect') {
        if (d.grew) { mEl.style.width = sim.mw + 'px'; }
        pop(d.streak > 1 ? `perfect ×${d.streak}` : 'perfect!', sx, sy);
      } else {
        for (const [x, w] of d.cuts) cut(x, w, y, d.i, x < d.x ? -1 : 1);
        mEl.style.width = d.w + 'px';
        const t = mEl.children[1] as HTMLElement | undefined;
        if (t && d.w < 40) t.remove();
        else if (t) { const tw = Math.min(54, d.w * 0.5); t.style.width = tw + 'px'; t.style.marginLeft = -tw / 2 + 'px'; }
        const px = Math.round(d.off * s);
        pop(px <= 12 ? `+1 · ${px}px off` : '+1', sx, sy);
      }
      put(mEl, d.x, y);
      if (!rm) (mEl.firstChild as HTMLElement).animate(
        [{ transform: 'scale(1.06, .72)' }, { transform: 'scale(.98, 1.08)' }, { transform: 'none' }],
        { duration: 220, easing: 'ease-out' },
      );
      floorEls.push(mEl);
      setScore();
      crossMarks(sx, sy);
      // drop floors that have scrolled far below the screen
      floorEls.forEach((el, k) => { if (el.isConnected && floorY(k) * s + camT > H + 60) el.remove(); });
      next();
      refreshMarks();
    }

    function drop(stamp?: number) {
      if (!sim.alive) return;
      hint.remove();
      const now = performance.now();
      const at = stamp && stamp > t0 && stamp <= now ? stamp : now;
      const t = Math.max((taps[taps.length - 1] ?? -1) + 1, Math.round(at - t0));
      taps.push(t);
      onDrop(sim.drop(t));
    }

    function tick(now: number) {
      const dt = Math.min(32, Math.max(1, now - last));
      last = now;
      if (sim.alive) put(mEl, sim.posAt(now - t0), floorY(sim.floors.length));
      if (now >= frozen) {
        cam += (camT - cam) * (rm ? 1 : Math.min(1, dt * 0.008));
        world.style.transform = `translate(${ox.toFixed(1)}px,${cam.toFixed(1)}px) scale(${s})`;
        for (const m of marks) if (!m.passed) showMark(m);
        for (let j = bits.length - 1; j >= 0; j--) {
          const b = bits[j];
          if (now < b.hold) continue;
          b.vy += (0.0022 / s) * dt;
          b.y += b.vy * dt; b.a += b.va * dt;
          put(b.el, b.x, b.y, b.a);
          if (b.y * s + cam > H + 80) { b.el.remove(); bits.splice(j, 1); }
        }
      }
      raf = sim.alive || bits.length ? requestAnimationFrame(tick) : 0;
    }

    const onDown = (e: PointerEvent) => { if (e.button > 0) return; e.preventDefault(); drop(e.timeStamp); };
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !(e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowDown')) return;
      e.preventDefault();
      drop(e.timeStamp);
    };
    root.addEventListener('pointerdown', onDown);
    addEventListener('keydown', onKey);
    ctx.score(0);
    ctx.time?.(null);
    world.style.transform = `translate(${ox.toFixed(1)}px,0px) scale(${s})`;
    t0 = last = performance.now();
    next();
    refreshMarks();
    const offTarget = ctx.onTargets?.(() => refreshMarks());
    raf = requestAnimationFrame(tick);

    return () => {
      sim.alive = false;
      clearTimeout(endT);
      if (raf) cancelAnimationFrame(raf);
      offTarget?.();
      root.removeEventListener('pointerdown', onDown);
      removeEventListener('keydown', onKey);
      world.remove(); bestEl.remove(); hint.remove();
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
