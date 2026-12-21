// Motion for the "pill" section nav (?nav=pill, markup + CSS in components/PillNav.astro), ported from Fallen's
// ReviewTabBar.svelte (hackclub/fallen). Fallen uses Motion's spring (stiffness 600, damping 37, mass 1); here the
// same spring runs on nav-styles' integrator, on a rAF loop that runs only while the pill is moving.
// The bar follows the dot rail (tab 0 = Home, the overview): the current section is whichever .hud-dot has aria-current="true" (zoom-camera.js),
// and a tab click/drop clicks that section's dot, so the camera wiring is untouched.
import { own, listen, spring } from './nav-styles';

const K = 600, C = 37, M = 1;
const reduce = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function initPillNav(hud: HTMLElement) {
  const bar = document.getElementById('zm-pillbar');
  if (!bar) return;
  const tabs = Array.from(bar.querySelectorAll<HTMLElement>(':scope > .pb-tab'));
  const ghost = Array.from(bar.querySelectorAll<HTMLElement>('.pb-layer > .pb-tab'));
  const ind = bar.querySelector<HTMLElement>('.pb-ind')!;
  const layer = bar.querySelector<HTMLElement>('.pb-layer')!;
  const dots = Array.from(hud.querySelectorAll<HTMLElement>('.hud-dot'));

  const L = { x: 0, v: 0 }, W = { x: 0, v: 0 };
  let tL = 0, tW = 0, top = 0, h = 0, cur = -1;

  function paint() {
    const squish = reduce() ? 1 : 1 - Math.min(Math.abs(L.v) / 1100, 1) * 0.18;
    ind.style.cssText = `left:${L.x}px;width:${W.x}px;top:${top}px;height:${h}px;transform:scaleY(${squish})`;
    const right = Math.max(0, layer.offsetWidth - L.x - W.x), bottom = Math.max(0, layer.offsetHeight - top - h);
    layer.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${L.x}px round 999px)`;
  }

  let raf = 0, last = 0;
  const tick = (now: number) => {
    const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
    last = now;
    spring(L, tL, K, C, M, dt);
    spring(W, tW, K, C, M, dt);
    const done = Math.abs(L.x - tL) < 0.1 && Math.abs(L.v) < 2 && Math.abs(W.x - tW) < 0.1 && Math.abs(W.v) < 2;
    if (done) { L.x = tL; W.x = tW; L.v = W.v = 0; }
    paint();
    raf = done ? 0 : requestAnimationFrame(tick);
    if (!raf) last = 0;
  };
  own(() => { if (raf) cancelAnimationFrame(raf); raf = 0; });

  function seat(el: HTMLElement, jump: boolean, lean = 0) {
    top = el.offsetTop; h = el.offsetHeight;
    tL = el.offsetLeft + lean; tW = el.offsetWidth;
    if (jump || reduce()) { L.x = tL; W.x = tW; L.v = W.v = 0; paint(); return; }
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function setCurrent(i: number, jump: boolean) {
    if (i === cur) return;
    const wasOn = cur >= 0;
    cur = i;
    tabs.forEach((t, k) => {
      const on = k === i;
      t.dataset.state = ghost[k].dataset.state = on ? 'active' : 'inactive';
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on || (i < 0 && k === 0) ? 0 : -1;
    });
    if (i < 0) { delete bar!.dataset.on; return; }
    bar!.dataset.on = '';
    seat(tabs[i], jump || !wasOn);
  }
  // Tab 0 is Home (the overview, no dot current); tab t > 0 is dot t - 1.
  const fromDots = () => dots.findIndex((d) => d.getAttribute('aria-current') === 'true') + 1;
  setCurrent(fromDots(), true);

  // zoom-camera.js rewrites aria-current on the dots; act only when the current index changes.
  // After a click/drop the pill goes straight to the picked tab (as in Fallen) and ignores the sections the camera
  // passes on the way (a flight's start also flickers target -> home -> target). The hold lasts as long as the
  // longest flight, and ends early on any scroll/key input so the pill never lags the user.
  let pending = -1, holdT = 0;
  const sync = () => setCurrent(fromDots(), false);
  const release = () => { if (pending < 0) return; pending = -1; clearTimeout(holdT); sync(); };
  const mo = new MutationObserver(() => { if (pending < 0) sync(); });
  for (const type of ['wheel', 'keydown', 'touchstart']) listen(window, type, ((e: Event) => { if (!bar.contains(e.target as Node)) release(); }) as EventListener, { passive: true });
  own(() => clearTimeout(holdT));
  dots.forEach((d) => mo.observe(d, { attributes: true, attributeFilter: ['aria-current'] }));
  own(() => mo.disconnect());
  const ro = new ResizeObserver(() => { if (cur >= 0) seat(tabs[cur], true); });
  ro.observe(bar);
  own(() => ro.disconnect());

  const go = (i: number) => {
    const target = i === 0 ? document.getElementById('zm-home') : dots[i - 1];
    if (i === cur || !target) return;
    target.click();
    pending = i;
    clearTimeout(holdT);
    holdT = window.setTimeout(release, 2600);
    setCurrent(i, false);
  };
  tabs.forEach((t, i) => listen(t, 'click', () => { if (!dragJustEnded) go(i); }));

  // Dragging the current tab: the pill stays in the nearest slot but leans toward the pull (rubber band, up to 18px),
  // and the label rides along at half strength. Release flies to that section.
  let drag: { id: number; x: number; started: boolean; snapped: number; inner: HTMLElement[] } | null = null;
  let dragJustEnded = false;
  const settle = () => drag?.inner.forEach((el) => (el.style.transform = ''));
  listen(bar, 'pointerdown', ((e: PointerEvent) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>('.pb-tab');
    if (e.button !== 0 || !tab || tab.dataset.state !== 'active') return;
    drag = { id: e.pointerId, x: e.clientX, started: false, snapped: -1, inner: [] };
  }) as EventListener);
  listen(window, 'pointermove', ((e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.started) {
      if (Math.abs(e.clientX - drag.x) < 5) return;
      drag.started = true;
      bar.dataset.dragging = '';
    }
    // the bar is scaled by --hud-k; offsets are in its unscaled space
    const r = bar.getBoundingClientRect(), k = r.width / bar.offsetWidth || 1;
    const x = (e.clientX - r.left) / k;
    const nearest = tabs.reduce((b, el, i) => (Math.abs(el.offsetLeft + el.offsetWidth / 2 - x) < Math.abs(tabs[b].offsetLeft + tabs[b].offsetWidth / 2 - x) ? i : b), 0);
    const el = tabs[nearest];
    if (drag.snapped !== nearest) {
      settle();
      drag.snapped = nearest;
      drag.inner = [el, ghost[nearest]].map((t) => t.querySelector<HTMLElement>('.pb-inner')!).filter(Boolean);
    }
    const lean = Math.tanh((x - (el.offsetLeft + el.offsetWidth / 2)) / (el.offsetWidth * 1.15)) * 18;
    seat(el, false, lean);
    if (!reduce()) drag.inner.forEach((t) => (t.style.transform = `translateX(${lean * 0.5}px)`));
  }) as EventListener);
  const up = (commit: boolean) => ((e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    settle();
    const { started, snapped } = drag;
    drag = null;
    delete bar.dataset.dragging;
    if (!started) return;
    dragJustEnded = true;
    setTimeout(() => (dragJustEnded = false), 0);
    if (commit && snapped >= 0 && snapped !== cur) go(snapped);
    else if (cur >= 0) seat(tabs[cur], false);
  }) as EventListener;
  listen(window, 'pointerup', up(true));
  listen(window, 'pointercancel', up(false));

  listen(bar, 'keydown', ((e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (Math.max(cur, 0) + (cur < 0 && step < 0 ? 0 : step) + tabs.length) % tabs.length;
    go(n);
    tabs[n].focus();
  }) as EventListener);

  own(() => { delete bar.dataset.on; delete bar.dataset.dragging; ind.style.cssText = ''; layer.style.clipPath = ''; });
}
