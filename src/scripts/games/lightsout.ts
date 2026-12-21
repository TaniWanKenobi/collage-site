// Lights Out: 30 s in the dark. Stickers pop up in random spots for a moment and fade; tap or click them before they
// go. Normal +1, trophy +3 (rarer, shorter), a tap on nothing −1. It speeds up over time. The spotlight follows the
// pointer (the same radial-gradient-at-a-variable the 404's own dark uses: one viewport-sized layer, no huge
// transformed square to hold in memory). Stickers are buttons, so Tab + Enter works.
// Reduced motion: fades only, no pop.
import type { Game, GameCtx } from './types';

const ROUND = 30_000;

const game: Game = {
  id: 'lightsout',
  name: 'Lights Out',
  blurb: 'Tap the stickers that pop up in the dark. Trophies are +3, a miss is −1.',
  start(ctx: GameCtx) {
    const { root, reducedMotion: rm } = ctx;
    const coarse = matchMedia('(pointer: coarse)').matches;
    root.classList.add('lo');
    const field = document.createElement('div');
    field.className = 'lo-field';
    const dark = document.createElement('div');
    dark.className = 'lo-dark';
    if (coarse) dark.classList.add('is-coarse');
    root.append(field, dark);

    let score = 0, alive = true, spawnT = 0, tickT = 0;
    const t0 = performance.now();
    const timeouts = new Set<number>();
    const later = (fn: () => void, ms: number) => { const id = window.setTimeout(() => { timeouts.delete(id); fn(); }, ms); timeouts.add(id); };
    const set = (n: number) => { score = Math.max(0, n); ctx.score(score); };

    const light = (x: number, y: number) => { dark.style.setProperty('--mx', x + 'px'); dark.style.setProperty('--my', y + 'px'); };
    light(innerWidth / 2, innerHeight / 2);
    const onMove = (e: PointerEvent) => light(e.clientX, e.clientY);
    addEventListener('pointermove', onMove, { passive: true });

    const normal = ctx.stickers.filter((s) => s.kind !== 'trophy');
    const trophy = ctx.stickers.find((s) => s.kind === 'trophy') ?? ctx.stickers[0];

    function spawn() {
      if (!alive) return;
      const p = Math.min(1, (performance.now() - t0) / ROUND); // 0 → 1 over the round
      const isTrophy = Math.random() < 0.16;
      const st = isTrophy ? trophy : normal[(Math.random() * normal.length) | 0];
      const size = Math.round(Math.min(150, Math.max(coarse ? 84 : 72, Math.min(innerWidth, innerHeight) * (coarse ? 0.2 : 0.14))) * (isTrophy ? 0.85 : 1));
      const W = innerWidth, H = innerHeight, top = 64;
      const x = 12 + Math.random() * Math.max(1, W - size - 24);
      const y = top + Math.random() * Math.max(1, H - size - top - 12);
      const life = (1350 - 600 * p) * (isTrophy ? 0.6 : 1);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lo-st' + (rm ? ' is-rm' : '');
      b.setAttribute('aria-label', isTrophy ? 'trophy, 3 points' : 'sticker, 1 point');
      b.style.cssText = `left:${x}px;top:${y}px;width:${size}px;--r:${(Math.random() * 40 - 20).toFixed(0)}deg`;
      const img = document.createElement('img');
      img.src = st.src; img.alt = ''; img.draggable = false;
      b.append(img);
      let hit = false;
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation(); e.preventDefault();
        if (hit || !alive) return;
        hit = true;
        whack(b, isTrophy);
      });
      b.addEventListener('click', (e) => { // keyboard (Enter / Space): pointer taps are handled on pointerdown
        e.stopPropagation();
        if (hit || !alive || e.detail !== 0) return;
        hit = true;
        whack(b, isTrophy);
      });
      field.append(b);
      requestAnimationFrame(() => b.classList.add('is-on'));
      later(() => { if (!hit) { b.classList.remove('is-on'); b.classList.add('is-gone'); later(() => b.remove(), 300); } }, life);
      const gap = 820 - 470 * p + Math.random() * 180;
      spawnT = window.setTimeout(spawn, gap);
    }

    function whack(b: HTMLElement, isTrophy: boolean) {
      set(score + (isTrophy ? 3 : 1));
      b.classList.remove('is-on');
      b.classList.add('is-hit');
      const pop = document.createElement('span');
      pop.className = 'gm-pop mono';
      pop.textContent = isTrophy ? '+3' : '+1';
      pop.style.left = b.style.left; pop.style.top = b.style.top;
      field.append(pop);
      later(() => { b.remove(); pop.remove(); }, 450);
    }

    const onMiss = (e: PointerEvent) => {
      if (!alive || e.button > 0) return;
      light(e.clientX, e.clientY);
      if (score === 0) return;
      set(score - 1);
      const pop = document.createElement('span');
      pop.className = 'gm-pop is-bad mono';
      pop.textContent = '−1';
      pop.style.left = e.clientX - 10 + 'px'; pop.style.top = e.clientY - 20 + 'px';
      field.append(pop);
      later(() => pop.remove(), 450);
    };
    root.addEventListener('pointerdown', onMiss);

    ctx.score(0);
    ctx.time?.(ROUND / 1000);
    tickT = window.setInterval(() => {
      const left = ROUND - (performance.now() - t0);
      ctx.time?.(left / 1000);
      if (left <= 0) { alive = false; ctx.end(score); }
    }, 200);
    spawnT = window.setTimeout(spawn, 300);

    return () => {
      alive = false;
      clearTimeout(spawnT); clearInterval(tickT);
      timeouts.forEach(clearTimeout); timeouts.clear();
      removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerdown', onMiss);
      root.classList.remove('lo');
      field.remove(); dark.remove();
    };
  },
};

export default game;
