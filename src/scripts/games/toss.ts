// Sticker Toss: 30 s. The cut-out stands at the top with its hand out; a sticker waits at the bottom. Drag it and
// fling it up into the hand (the 404's fling: release velocity from the last ~80 ms of the drag, capped at 4 px/ms,
// air drag, walls bounce ×0.65). A hit scores 1 + the streak (up to +4 extra); a miss resets the streak. After a few
// hits the cut-out starts to sway. Keyboard: ← / → slides the waiting sticker, Space throws it straight up.
// Reduced motion: no spin, and the cut-out doesn't sway (it hops to a new spot after each hit instead).
import type { Game, GameCtx, GameSticker } from './types';

const ROUND = 30_000;
// the open hand in the cut-out image, as fractions of the image box (tanishq-grape-cut-def, 288 × 530)
const HAND = { x0: 0.06, x1: 0.46, y0: 0.29, y1: 0.55 };

interface Fly { el: HTMLImageElement; x: number; y: number; vx: number; vy: number; a: number; va: number; s: number; done: boolean }

const game: Game = {
  id: 'toss',
  name: 'Sticker Toss',
  blurb: 'Fling stickers up into my hand. Hits in a row score more.',
  start(ctx: GameCtx) {
    const { root, reducedMotion: rm } = ctx;
    let W = innerWidth, H = innerHeight;
    root.classList.add('ts');

    // the target: the cut-out, and a dashed ring on its hand
    const me = document.createElement('div');
    me.className = 'ts-me';
    const meImg = document.createElement('img');
    meImg.src = ctx.me; meImg.alt = ''; meImg.draggable = false;
    const ring = document.createElement('div');
    ring.className = 'ts-ring';
    me.append(meImg, ring);
    const shelf = document.createElement('div');
    shelf.className = 'ts-shelf';
    root.append(me, shelf);

    let meH = 0, meW = 0, meX = 0, meY = 64;
    const layout = () => {
      W = innerWidth; H = innerHeight;
      meH = Math.round(Math.min(H * 0.42, 340));
      meW = Math.round(meH * 288 / 530);
      me.style.width = meW + 'px';
      ring.style.cssText = `left:${HAND.x0 * 100}%;top:${HAND.y0 * 100}%;width:${(HAND.x1 - HAND.x0) * 100}%;height:${(HAND.y1 - HAND.y0) * 100}%`;
    };
    layout();
    let home = W / 2 - meW * 0.3; // so the hand (left part of the image) sits near the middle
    meX = home;
    const putMe = () => { me.style.transform = `translate(${meX.toFixed(1)}px, ${meY}px)`; };
    putMe();

    const stSize = () => Math.round(Math.max(64, Math.min(110, Math.min(W, H) * 0.15)));
    let score = 0, streak = 0, hits = 0, alive = true, raf = 0, last = performance.now();
    const t0 = performance.now();
    const flies: Fly[] = [];
    const timeouts = new Set<number>();
    const later = (fn: () => void, ms: number) => { const id = window.setTimeout(() => { timeouts.delete(id); fn(); }, ms); timeouts.add(id); };

    // ---- the waiting sticker ----
    let ready: Fly | null = null;
    let held = false, samples: { t: number; x: number; y: number }[] = [], ox = 0, oy = 0, pid = -1;
    const put = (f: Fly) => { f.el.style.transform = `translate(${f.x.toFixed(1)}px, ${f.y.toFixed(1)}px) rotate(${f.a.toFixed(1)}deg)`; };
    const pick = (): GameSticker => ctx.stickers[(Math.random() * ctx.stickers.length) | 0];
    function load() {
      if (!alive || ready) return;
      const st = pick(), s = stSize();
      const el = document.createElement('img');
      el.className = 'ts-st';
      el.src = st.src; el.alt = ''; el.draggable = false;
      el.style.width = s + 'px';
      const f: Fly = { el, x: W / 2 - s / 2, y: H - s - 22, vx: 0, vy: 0, a: rm ? 0 : Math.random() * 20 - 10, va: 0, s, done: false };
      put(f);
      root.append(el);
      if (!rm && el.animate) el.animate([{ opacity: 0, translate: '0 30px' }, { opacity: 1, translate: '0 0' }], { duration: 220, easing: 'ease-out' });
      el.addEventListener('pointerdown', (e) => {
        if (!alive || ready !== f || e.button > 0) return;
        e.preventDefault();
        held = true; pid = e.pointerId;
        ox = e.clientX - f.x; oy = e.clientY - f.y;
        samples = [{ t: e.timeStamp, x: e.clientX, y: e.clientY }];
        el.classList.add('is-held');
      });
      ready = f;
    }
    const onMove = (e: PointerEvent) => {
      if (!held || !ready || e.pointerId !== pid) return;
      ready.x = e.clientX - ox; ready.y = e.clientY - oy; put(ready);
      samples.push({ t: e.timeStamp, x: e.clientX, y: e.clientY });
      while (samples.length > 2 && e.timeStamp - samples[0].t > 80) samples.shift();
    };
    const onUp = (e: PointerEvent) => {
      if (!held || !ready || e.pointerId !== pid) return;
      held = false;
      const f = ready;
      f.el.classList.remove('is-held');
      const a = samples[0], b = samples[samples.length - 1], dt = Math.max(1, b.t - a.t);
      let vx = (b.x - a.x) / dt, vy = (b.y - a.y) / dt;
      if (e.timeStamp - b.t > 90 || Math.hypot(vx, vy) < 0.3) {
        // a slow drop: back to the tray
        f.x = W / 2 - f.s / 2; f.y = H - f.s - 22; put(f); return;
      }
      vx = Math.max(-4, Math.min(4, vx)); vy = Math.max(-4, Math.min(4, vy));
      throwIt(f, vx, vy);
    };
    function throwIt(f: Fly, vx: number, vy: number) {
      f.vx = vx; f.vy = vy; f.va = rm ? 0 : Math.max(-0.4, Math.min(0.4, vx * 0.08 + (Math.random() - 0.5) * 0.1));
      flies.push(f);
      ready = null;
      later(load, 250);
    }
    const onKey = (e: KeyboardEvent) => {
      if (!alive || !ready || held) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        ready.x = Math.max(8, Math.min(W - ready.s - 8, ready.x + (e.key === 'ArrowLeft' ? -24 : 24))); put(ready);
      } else if (e.key === ' ' || e.key === 'ArrowUp') {
        e.preventDefault();
        throwIt(ready, 0, -Math.min(3.2, 0.9 + H / 600));
      }
    };

    function pop(text: string, x: number, y: number, bad = false) {
      const p = document.createElement('span');
      p.className = 'gm-pop mono' + (bad ? ' is-bad' : '');
      p.textContent = text;
      p.style.left = x + 'px'; p.style.top = y + 'px';
      root.append(p);
      later(() => p.remove(), 500);
    }
    function finish(f: Fly, hit: boolean) {
      f.done = true;
      f.el.classList.add(hit ? 'is-in' : 'is-out');
      later(() => f.el.remove(), 320);
      if (hit) {
        hits++;
        const add = 1 + Math.min(streak, 4);
        streak++;
        score += add;
        ctx.score(score);
        pop(streak > 1 ? `+${add} ×${streak}` : `+${add}`, f.x + f.s / 2, f.y);
        if (rm && hits % 2 === 0) { home = 16 + Math.random() * Math.max(1, W - meW - 32); meX = home; putMe(); }
      } else if (streak) {
        streak = 0;
        pop('streak lost', Math.min(W - 110, Math.max(8, f.x)), Math.max(70, Math.min(H - 60, f.y)), true);
      }
    }

    function tick(t: number) {
      const dt = Math.min(32, Math.max(1, t - last)), k = dt / 16.67;
      last = t;
      const left = ROUND - (t - t0);
      ctx.time?.(left / 1000);
      // after 3 hits the cut-out sways, faster as hits climb
      if (!rm && hits >= 3) {
        const amp = Math.min(W * 0.3, 40 + hits * 10), sp = 0.0008 + Math.min(hits, 15) * 0.00007;
        meX = Math.max(8, Math.min(W - meW - 8, home + Math.sin((t - t0) * sp) * amp));
        putMe();
      }
      // the hand's box on screen, padded a bit
      const hx0 = meX + HAND.x0 * meW, hx1 = meX + HAND.x1 * meW, hy0 = meY + HAND.y0 * meH, hy1 = meY + HAND.y1 * meH;
      for (const f of flies) {
        if (f.done) continue;
        f.x += f.vx * dt; f.y += f.vy * dt; f.a += f.va * dt;
        const fr = Math.pow(0.965, k);
        f.vx *= fr; f.vy *= fr; f.va *= Math.pow(0.95, k);
        if (f.x < 0) { f.x = 0; f.vx = Math.abs(f.vx) * 0.65; f.va *= -0.7; }
        else if (f.x + f.s > W) { f.x = W - f.s; f.vx = -Math.abs(f.vx) * 0.65; f.va *= -0.7; }
        put(f);
        const cx = f.x + f.s / 2, cy = f.y + f.s / 2, pad = f.s * 0.2;
        if (cx > hx0 - pad && cx < hx1 + pad && cy > hy0 - pad && cy < hy1 + pad) finish(f, true);
        else if (f.y + f.s < 0 || f.y > H || Math.abs(f.vx) + Math.abs(f.vy) < 0.05) finish(f, false);
      }
      for (let i = flies.length - 1; i >= 0; i--) if (flies[i].done) flies.splice(i, 1);
      if (left <= 0) { alive = false; raf = 0; ctx.end(score); return; }
      raf = requestAnimationFrame(tick);
    }

    const onResize = () => { layout(); home = Math.min(home, W - meW - 8); meX = home; putMe(); if (ready && !held) { ready.x = W / 2 - ready.s / 2; ready.y = H - ready.s - 22; put(ready); } };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp);
    addEventListener('pointercancel', onUp);
    addEventListener('keydown', onKey);
    addEventListener('resize', onResize);
    ctx.score(0);
    load();
    raf = requestAnimationFrame((t) => { last = t; tick(t); });

    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      timeouts.forEach(clearTimeout); timeouts.clear();
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      removeEventListener('keydown', onKey);
      removeEventListener('resize', onResize);
      root.classList.remove('ts');
      root.replaceChildren();
    };
  },
};

export default game;
