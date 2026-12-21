// Desk Dash (endless runner), THE 404 game: the cut-out runs along a ruler. Tap / click / Space / ↑ jumps; hold it for
// a higher jump. Stickers sit on the ruler; jump them. Trophies float above it: run or jump into them for +10.
// Score = distance + pickups. The rules live in runner-sim.ts (a fixed-step, seeded sim), which the leaderboard Worker
// re-runs from the daily seed and the input log (press / release times), so this file only draws: the sim's logical
// units are scaled to the screen, and positions between sim steps are extrapolated for smooth motion.
// Hooks: little flags on the ruler at your best and today's #10 (or the next rank above you) that scroll in as you get
// close and pop when passed; "close!" when you clear a sticker by a few units; on death a short freeze on the sticker
// you hit, with how close you came to the next flag. Styles inline; transform / opacity only; rAF only during the round.
// Reduced motion: no running bob, no rolling stickers, no squash; pops and flags fade in place.
import type { Game, GameCtx, GameSticker } from './types';
import { AHEAD, GEM, RH, ROCK, RW, RunnerSim, type SimEvent } from './runner-sim';
import { daySeed, utcDay } from './seed';

interface Mark { el: HTMLElement; text: HTMLElement; key: 'best' | 'rival'; score: number; name: string; passed: boolean; hidden: boolean; x: number }

const game: Game = {
  id: 'runner',
  name: 'Desk Dash',
  blurb: 'Tap, Space or ↑ to jump the stickers. Hold to jump higher. Esc quits.',
  start(ctx: GameCtx) {
    const { root, reducedMotion: rm } = ctx;
    const W = innerWidth, H = innerHeight;
    const best = Number(readBest('runner'));
    const pick = (k: GameSticker['kind']) => ctx.stickers.find((s) => s.kind === k) ?? ctx.stickers[0];
    const rocks = [pick('book'), pick('cassette')];
    const gemSt = pick('trophy');
    const sim = new RunnerSim(ctx.seed ?? daySeed(utcDay(), 'runner'));
    const log: number[] = [];

    // logical units -> px: the runner is ~17% of the screen's height, but at least 500 units of course are in view
    // (phones) and never more than the course laid out ahead (very wide screens)
    const groundY = Math.round(H * (H < 700 ? 0.7 : 0.74));
    const rhPx = Math.max(84, Math.min(130, H * 0.17));
    const k = Math.max(W / (AHEAD - 300), Math.min(rhPx / RH, W / 500));
    const px = Math.round(Math.max(24, W * 0.12));
    const RHp = RH * k, RWp = RW * k;
    const sx = (x: number, d: number) => px + (x - d) * k; // world x -> screen x
    const sy = (y: number) => groundY - y * k; // height above the ruler -> screen y

    // the ruler: a paper strip with tick marks, scrolled by transform (one 40 px period wraps)
    const ruler = document.createElement('div');
    ruler.style.cssText = `position:absolute;left:0;top:${groundY}px;width:${W + 80}px;height:20px;will-change:transform;` +
      'background:repeating-linear-gradient(90deg,#7a6f5c 0 1px,transparent 1px 10px) top left/100% 6px no-repeat,' +
      'repeating-linear-gradient(90deg,#7a6f5c 0 2px,transparent 2px 40px) top left/100% 11px no-repeat,#e9dcbc;' +
      'box-shadow:0 3px 0 rgba(0,0,0,.2);border-radius:2px;';
    const me = document.createElement('img');
    me.src = ctx.me; me.alt = ''; me.draggable = false;
    me.style.cssText = `position:absolute;left:0;top:0;width:${RWp}px;height:${RHp}px;object-fit:contain;transform-origin:50% 100%;will-change:transform;z-index:2;`;
    const bestEl = label(best > 0 ? `best ${best}` : 'first run');
    bestEl.style.top = '104px'; // under the shell's "passed <name>!" stamp
    const hint = label('tap, Space or ↑ to jump · hold for higher · Esc quits');
    hint.style.top = `${groundY + 34}px`;
    root.append(ruler, me, bestEl, hint);

    // ---- stickers: one element per sim thing, made as it scrolls into view ----
    const els = new Map<number, { el: HTMLElement; spin: boolean }>();
    function elFor(id: number) {
      let e = els.get(id);
      if (e) return e;
      const o = sim.things.find((x) => x.id === id)!;
      const st = o.kind === 'gem' ? gemSt : rocks[o.look] ?? rocks[0];
      const el = document.createElement('img');
      el.src = st.src; el.alt = ''; el.draggable = false;
      const box = (o.kind === 'gem' ? GEM : ROCK) * k;
      el.style.cssText = `position:absolute;left:0;top:0;width:${box}px;height:${box}px;object-fit:contain;will-change:transform;border-radius:50%;`;
      root.insertBefore(el, me);
      // a sticker that's part of a stack doesn't roll
      const stacked = o.kind === 'rock' && sim.things.some((x) => x.kind === 'rock' && x !== o && Math.abs(x.x - o.x) < 10);
      e = { el, spin: o.kind === 'rock' && !stacked && !rm };
      els.set(id, e);
      return e;
    }

    // ---- the flags: your best, and today's #10 / the next rank above you (from the shell's board) ----
    const marks: Mark[] = [];
    function markEl(key: Mark['key']) {
      const col = key === 'best' ? 'var(--accent)' : '#e9b872';
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;left:0;top:${groundY - 46}px;width:2px;height:46px;background:${col};transform-origin:50% 100%;opacity:0;pointer-events:none;will-change:transform;z-index:1;`;
      const text = document.createElement('span');
      text.className = 'mono';
      text.style.cssText = `position:absolute;left:2px;top:0;padding:3px 7px 3px 6px;background:#f3ead8;color:#2b2620;border-left:4px solid ${col};font-size:11px;line-height:1.2;white-space:nowrap;box-shadow:0 2px 0 rgba(0,0,0,.18);clip-path:polygon(0 0,100% 0,calc(100% - 6px) 50%,100% 100%,0 100%);padding-right:14px;`;
      el.append(text);
      root.insertBefore(el, me);
      return { el, text };
    }
    function setMark(key: Mark['key'], score: number, text: string, name: string) {
      let m = marks.find((x) => x.key === key);
      if (!m) { m = { ...markEl(key), key, score, name, passed: false, hidden: false, x: -1e9 }; marks.push(m); }
      if (m.score !== score) { m.passed = false; m.el.style.opacity = '0'; }
      m.hidden = false; m.score = score; m.name = name;
      m.text.textContent = text;
    }
    function refreshMarks() {
      const s = sim.score;
      if (best > 0 && s <= best) setMark('best', best, `your best ${best}`, '');
      const tg = ctx.target?.(s);
      const r = marks.find((x) => x.key === 'rival');
      if (tg && tg.score > 0 && tg.score !== best) setMark('rival', tg.score, tg.label, tg.name);
      else if (r) { r.hidden = true; r.el.style.opacity = '0'; }
    }
    function drawMarks(d: number) {
      for (const m of marks) {
        if (m.passed || m.hidden) continue;
        if (sim.score > m.score) { passMark(m); continue; }
        // the flag stands where the runner's middle will be when the score passes it (trophies pull it closer)
        const x = sx(sim.distFor(m.score), d) + RWp / 2;
        const vis = x < W + 20;
        m.el.style.opacity = vis ? '1' : '0';
        if (vis) m.el.style.transform = `translateX(${x.toFixed(1)}px)`;
        m.x = x;
      }
    }
    function passMark(m: Mark) {
      m.passed = true;
      if (m.key === 'best') pop('new best!', m.x, groundY - RHp - 40, false, true);
      if (rm) { m.el.style.opacity = '0'; return; }
      const tf = m.el.style.transform;
      m.el.animate([{ transform: `${tf} scale(1)`, opacity: 1 }, { transform: `${tf} rotate(-14deg) scale(1.35)`, opacity: 1, offset: 0.35 }, { transform: `${tf} rotate(-60deg) scale(1)`, opacity: 0 }],
        { duration: 520, easing: 'ease-out' }).onfinish = () => { if (m.passed) m.el.style.opacity = '0'; };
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

    // ---- drawing ----
    const meAt = (jy: number) => `translate(${px}px,${(sy(jy) - RHp + 2).toFixed(1)}px)`;
    let lastT = 0;
    function draw(T: number, frozen = false) {
      // between sim steps: extrapolate so the motion stays smooth at any frame rate
      const ahead = frozen ? 0 : Math.max(0, Math.min(16, T - sim.t));
      const d = sim.dist + sim.speed * ahead;
      const jy = sim.onGround ? 0 : Math.max(0, sim.jy + sim.vy * ahead);
      ruler.style.transform = `translateX(${(-((d * k) % 40)).toFixed(1)}px)`;
      let extra = '';
      if (!rm && !frozen) {
        if (sim.onGround) { const b = Math.sin(T / 85); extra = ` translateY(${(-Math.abs(b) * 4).toFixed(1)}px) rotate(${(b * 2).toFixed(1)}deg)`; }
        else extra = ` rotate(${Math.max(-8, Math.min(8, -sim.vy * 12)).toFixed(1)}deg)`;
      }
      me.style.transform = meAt(jy) + extra;
      const live = new Set<number>();
      for (const o of sim.things) {
        const x = sx(o.x, d);
        if (x > W + 40) break;
        if ((o.done && o.kind === 'gem') || x + o.w * k < -40) continue;
        live.add(o.id);
        const { el, spin } = elFor(o.id);
        const bob = o.kind === 'gem' && !rm ? Math.sin(T / 220 + o.x * 0.01) * 4 : 0;
        const rot = spin ? ((o.x - d) / (ROCK / 2)) * 57.3 % 360 : 0;
        el.style.transform = `translate(${x.toFixed(1)}px,${(sy(o.y + o.h) + bob).toFixed(1)}px)${rot ? ` rotate(${rot.toFixed(1)}deg)` : ''}`;
      }
      for (const [id, e] of els) if (!live.has(id) && !e.el.dataset.going) { e.el.remove(); els.delete(id); }
      drawMarks(d);
    }

    // ---- what the sim did: pops, pickups, the hit ----
    let shown = -1, raf = 0, endT = 0;
    function drain() {
      const evs = sim.events.splice(0);
      for (const ev of evs) handle(ev);
      const s = sim.score;
      if (s !== shown) {
        shown = s;
        ctx.score(s);
        if (s > best && best > 0) { bestEl.textContent = 'new best!'; bestEl.style.color = 'var(--accent-ink)'; }
        refreshMarks();
      }
    }
    function handle(ev: SimEvent) {
      if (ev.type === 'jump') {
        if (!rm) me.animate([{ transform: meAt(Math.max(0, sim.jy)) + ' scale(1.08,.86)' }, { transform: meAt(Math.max(0, sim.jy)) }], { duration: 120 });
      } else if (ev.type === 'close') {
        pop('close!', px + RWp / 2, sy(sim.jy) - RHp - 26);
      } else if (ev.type === 'gem') {
        const e = els.get(ev.id);
        const x = sx(ev.x, sim.dist) + (GEM * k) / 2;
        pop('+10', x, sy(ev.y + GEM) - 12);
        if (e) {
          e.el.dataset.going = '1';
          const gone = () => { e.el.remove(); els.delete(ev.id); };
          if (rm) gone();
          else e.el.animate([{ opacity: 1, scale: '1' }, { opacity: 0, scale: '1.4', translate: '0 -30px' }], { duration: 260, fill: 'forwards' }).onfinish = gone;
        }
      } else if (ev.type === 'hit') die(ev.id);
    }

    function die(id: number) {
      // freeze on the sticker you hit, with how close the next flag was; then the tumble and the end screen
      cancelAnimationFrame(raf); raf = 0;
      draw(sim.t, true);
      const hit = els.get(id)?.el;
      if (hit) { hit.style.outline = '3px solid #e98a7a'; hit.style.outlineOffset = '2px'; }
      const s = sim.score;
      // the closest thing you were about to pass: your best, or the next rival up
      const nx = ctx.next?.(s);
      const gapBest = best > 0 && s <= best ? best - s + 1 : Infinity, gapNext = nx ? nx.score - s + 1 : Infinity;
      const short = Math.min(gapBest, gapNext) > 40 ? 'ouch!'
        : gapBest <= gapNext ? `${gapBest} short of your best` : `${gapNext} short of ${nx!.name}`;
      const hold = rm ? 500 : 600;
      const o = sim.things.find((x) => x.id === id);
      const lx = o ? sx(o.x, sim.dist) + (ROCK * k) / 2 : px + RWp;
      const lab = pop(short, Math.min(W - 90, Math.max(90, lx)), sy((o?.y ?? 0) + ROCK) - 34, true, true);
      lab.style.animationDelay = `${hold - 200}ms`;
      endT = window.setTimeout(() => {
        me.style.transition = 'transform .4s cubic-bezier(.3,1.4,.6,1)';
        me.style.transform = meAt(Math.max(0, sim.jy)) + (rm ? '' : ' rotate(-80deg)');
        endT = window.setTimeout(() => ctx.end(s, { taps: log }), 420);
      }, hold);
    }

    // ---- time: ms since the round started; a long gap (a hidden tab) pauses instead of skipping ahead ----
    let t0 = performance.now(), lastFrame = t0;
    function tick(now: number) {
      if (!sim.alive) return;
      const gap = now - lastFrame;
      if (gap > 100) t0 += gap - 16;
      lastFrame = now;
      lastT = now - t0;
      sim.advance(lastT);
      drain();
      if (!sim.alive) return;
      draw(lastT);
      raf = requestAnimationFrame(tick);
    }
    // an input's time: its own timestamp, but never before the sim's current step nor far past the last frame
    const at = (stamp: number) => {
      const now = performance.now();
      const s = stamp > 0 && stamp <= now ? stamp : now;
      return Math.max(sim.t, Math.min(Math.round(s - t0), Math.round(lastT) + 34));
    };
    function press(stamp: number) {
      if (!sim.alive || sim.held) return;
      const t = at(stamp);
      sim.advance(t);
      if (sim.alive && sim.press()) { log.push(t); hint.remove(); }
      drain();
    }
    function release(stamp: number) {
      if (!sim.alive || !sim.held) return;
      const t = at(stamp);
      sim.advance(t);
      if (sim.alive && sim.release()) log.push(t);
      drain();
    }

    const onDown = (e: PointerEvent) => { if (e.button > 0) return; e.preventDefault(); press(e.timeStamp); };
    const onUp = (e: Event) => release(e.timeStamp);
    const onBlur = () => release(performance.now());
    const isJump = (key: string) => key === ' ' || key === 'ArrowUp' || key === 'w' || key === 'W';
    const onKeyDown = (e: KeyboardEvent) => { if (!isJump(e.key)) return; e.preventDefault(); if (!e.repeat) press(e.timeStamp); };
    const onKeyUp = (e: KeyboardEvent) => { if (isJump(e.key)) release(e.timeStamp); };
    root.addEventListener('pointerdown', onDown);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
    addEventListener('blur', onBlur);
    addEventListener('keydown', onKeyDown);
    addEventListener('keyup', onKeyUp);
    ctx.score(0);
    ctx.time?.(null);
    refreshMarks();
    const offTarget = ctx.onTargets?.(() => refreshMarks());
    t0 = lastFrame = performance.now();
    draw(0);
    raf = requestAnimationFrame(tick);

    return () => {
      sim.alive = false;
      clearTimeout(endT);
      if (raf) cancelAnimationFrame(raf);
      offTarget?.();
      root.removeEventListener('pointerdown', onDown);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      removeEventListener('blur', onBlur);
      removeEventListener('keydown', onKeyDown);
      removeEventListener('keyup', onKeyUp);
      ruler.remove(); me.remove(); bestEl.remove(); hint.remove();
      els.forEach((e) => e.el.remove());
      marks.forEach((m) => m.el.remove());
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
