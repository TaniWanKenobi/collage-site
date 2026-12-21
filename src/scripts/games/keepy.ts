// Keepy-uppy: gravity switches on and the cassette falls; tap or click it to bounce it back up. Where you hit it pushes
// it sideways (hit its left side, it goes right), the walls bounce it like the 404's flings (×0.65) and the air drags a
// little. Score = taps before it lands. Gravity grows a touch with every tap. Keyboard: Space / ↑ bounces it while it's
// in the lower part of the screen. rAF runs only during the round. Reduced motion: no spin.
import type { Game, GameCtx } from './types';

const game: Game = {
  id: 'keepy',
  name: 'Keepy-uppy',
  blurb: 'Tap the cassette to keep it in the air. Don’t let it hit the floor.',
  start(ctx: GameCtx) {
    const { root, reducedMotion: rm } = ctx;
    const st = ctx.stickers.find((s) => s.kind === 'cassette') ?? ctx.stickers[0];
    const floor = document.createElement('div');
    floor.className = 'kp-floor';
    const el = document.createElement('img');
    el.className = 'kp-st';
    el.src = st.src; el.alt = ''; el.draggable = false;
    const hint = document.createElement('p');
    hint.className = 'kp-hint mono';
    hint.textContent = 'tap it!';
    root.append(floor, el, hint);

    let W = innerWidth, H = innerHeight;
    const size = () => Math.round(Math.min(150, Math.max(96, Math.min(W, H) * 0.2)));
    let w = size(), hgt = Math.round(w * st.h / st.w);
    el.style.width = w + 'px';
    const floorY = () => H - 28; // the floor line
    let x = W / 2 - w / 2, y = H * 0.22, vx = 0, vy = 0, a = 0, va = 0;
    let g = 0.0011, taps = 0, alive = true, raf = 0, endT = 0, last = performance.now();

    const put = () => { el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${a.toFixed(1)}deg)`; };
    put();

    function bounce(px: number) {
      // jump to about 55% of the screen's height whatever the gravity
      vy = -Math.sqrt(2 * g * H * 0.55);
      const off = (px - (x + w / 2)) / (w / 2); // -1 (left edge) … 1 (right edge)
      vx = Math.max(-0.9, Math.min(0.9, vx * 0.4 - off * 0.45 + (Math.random() - 0.5) * 0.08));
      if (!rm) va = -off * 0.5 + (Math.random() - 0.5) * 0.2;
      taps++;
      g = Math.min(0.0024, 0.0011 + taps * 0.00005);
      ctx.score(taps);
      if (taps === 1) hint.remove();
      const pop = document.createElement('span');
      pop.className = 'gm-pop mono';
      pop.textContent = String(taps);
      pop.style.left = x + w / 2 - 8 + 'px'; pop.style.top = y - 10 + 'px';
      root.append(pop);
      setTimeout(() => pop.remove(), 450);
    }

    const onDown = (e: PointerEvent) => {
      if (!alive || e.button > 0) return;
      e.preventDefault();
      // generous hit box (fingers are fat): the sticker plus a margin
      const m = Math.max(18, w * 0.25);
      if (e.clientX > x - m && e.clientX < x + w + m && e.clientY > y - m && e.clientY < y + hgt + m && vy > -0.6) bounce(e.clientX);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!alive || !(e.key === ' ' || e.key === 'ArrowUp')) return;
      e.preventDefault();
      if (y + hgt > H * 0.6 && vy > 0) bounce(x + w / 2 + (Math.random() - 0.5) * w * 0.4);
    };
    const onResize = () => { W = innerWidth; H = innerHeight; w = size(); hgt = Math.round(w * st.h / st.w); el.style.width = w + 'px'; };

    function tick(t: number) {
      const dt = Math.min(32, Math.max(1, t - last)), k = dt / 16.67;
      last = t;
      vy += g * dt;
      vx *= Math.pow(0.995, k);
      va *= Math.pow(0.97, k);
      x += vx * dt; y += vy * dt; a += va * dt;
      if (x < 0) { x = 0; vx = Math.abs(vx) * 0.65; va *= -0.7; }
      else if (x + w > W) { x = W - w; vx = -Math.abs(vx) * 0.65; va *= -0.7; }
      if (y < 56) { y = 56; vy = Math.abs(vy) * 0.5; }
      if (y + hgt >= floorY()) {
        y = floorY() - hgt; put();
        alive = false; raf = 0;
        el.classList.add('is-down');
        endT = window.setTimeout(() => ctx.end(taps), 600); // a beat to see it land
        return;
      }
      put();
      raf = requestAnimationFrame(tick);
    }

    root.addEventListener('pointerdown', onDown);
    addEventListener('keydown', onKey);
    addEventListener('resize', onResize);
    ctx.score(0);
    ctx.time?.(null);
    // a short hang in the air before gravity takes it
    const startT = window.setTimeout(() => { last = performance.now(); raf = requestAnimationFrame(tick); }, 500);

    return () => {
      alive = false;
      clearTimeout(startT); clearTimeout(endT);
      if (raf) cancelAnimationFrame(raf);
      root.removeEventListener('pointerdown', onDown);
      removeEventListener('keydown', onKey);
      removeEventListener('resize', onResize);
      floor.remove(); el.remove(); hint.remove();
    };
  },
};

export default game;
