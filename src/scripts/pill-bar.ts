// An in-page segmented bar after Fallen's review tab bar (hackclub/fallen, ReviewTabBar.svelte): a raised pill glides
// between the options on a spring (stiffness 600, damping 37) and flattens with its speed; a tinted copy of the row is
// clipped to the pill so the colour wipes across each label as it passes. The chosen option is also a handle: drag it
// and the pill leans toward the pull (rubber band, up to 18px), snaps to the nearest option and picks it on release.
// mountPillBar() upgrades an existing row of buttons in place. It never decides what is chosen: it reads `attr`
// ("true" = chosen) and picks by clicking the button, so the page's own click handlers stay the source of truth.
// The rAF loop runs only while the pill is moving. Styles: styles/pill-bar.css.

const K = 600, C = 37;
const reduce = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function spring(s: { x: number; v: number }, target: number, dt: number) {
  const h = 1 / 600;
  for (let t = 0; t < dt; t += h) {
    const step = Math.min(h, dt - t);
    s.v += (-K * (s.x - target) - C * s.v) * step;
    s.x += s.v * step;
  }
}

// keys: handle Left/Right itself (pass false when the page already has its own radio-group keys).
export function mountPillBar(bar: HTMLElement, attr = 'aria-pressed', keys = true) {
  if (bar.dataset.pillbar) return;
  bar.dataset.pillbar = '1';
  const tabs = Array.from(bar.querySelectorAll<HTMLButtonElement>(':scope > button'));
  bar.classList.add('pbi');
  for (const t of tabs) {
    t.classList.add('pbi-tab');
    if (!t.querySelector(':scope > .pbi-inner')) {
      const inner = document.createElement('span');
      inner.className = 'pbi-inner';
      inner.append(...Array.from(t.childNodes));
      t.append(inner);
    }
  }
  const ind = document.createElement('span');
  ind.className = 'pbi-ind';
  ind.setAttribute('aria-hidden', 'true');
  const layer = document.createElement('span');
  layer.className = 'pbi-layer';
  layer.setAttribute('aria-hidden', 'true');
  const ghost = tabs.map((t) => {
    const g = document.createElement('span');
    g.className = 'pbi-tab ' + t.className.replace(/\bpbi-tab\b/, '');
    g.append(t.querySelector('.pbi-inner')!.cloneNode(true));
    layer.append(g);
    return g;
  });
  bar.append(ind, layer);

  const L = { x: 0, v: 0 }, W = { x: 0, v: 0 };
  let tL = 0, tW = 0, top = 0, h = 0, cur = -1, raf = 0, last = 0;
  const paint = () => {
    const squish = reduce() ? 1 : 1 - Math.min(Math.abs(L.v) / 1100, 1) * 0.18;
    ind.style.cssText = `left:${L.x}px;width:${W.x}px;top:${top}px;height:${h}px;transform:scaleY(${squish})`;
    const right = Math.max(0, layer.offsetWidth - L.x - W.x), bottom = Math.max(0, layer.offsetHeight - top - h);
    layer.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${L.x}px round 999px)`;
  };
  const tick = (now: number) => {
    const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
    last = now;
    spring(L, tL, dt); spring(W, tW, dt);
    const done = Math.abs(L.x - tL) < 0.1 && Math.abs(L.v) < 2 && Math.abs(W.x - tW) < 0.1 && Math.abs(W.v) < 2;
    if (done) { L.x = tL; W.x = tW; L.v = W.v = 0; }
    paint();
    raf = done ? 0 : requestAnimationFrame(tick);
    if (!raf) last = 0;
  };
  const seat = (el: HTMLElement, jump: boolean, lean = 0) => {
    top = el.offsetTop; h = el.offsetHeight; tL = el.offsetLeft + lean; tW = el.offsetWidth;
    if (jump || reduce() || bar.dataset.on === undefined) { L.x = tL; W.x = tW; L.v = W.v = 0; paint(); return; }
    if (!raf) raf = requestAnimationFrame(tick);
  };
  const sync = (jump = false) => {
    const i = tabs.findIndex((t) => t.getAttribute(attr) === 'true');
    tabs.forEach((t, k) => { ghost[k].dataset.state = t.dataset.state = k === i ? 'active' : 'inactive'; });
    if (i < 0) { cur = -1; delete bar.dataset.on; return; }
    const moved = i !== cur;
    cur = i;
    if (moved || jump) seat(tabs[i], jump);
    bar.dataset.on = '';
  };
  sync(true);
  const mo = new MutationObserver(() => { if (!drag?.started) sync(); });
  tabs.forEach((t) => mo.observe(t, { attributes: true, attributeFilter: [attr] }));
  // Re-seat without animating when the bar changes size (fonts loading, the section scaling in the zoom world).
  new ResizeObserver(() => { if (cur >= 0) seat(tabs[cur], true); }).observe(bar);

  let drag: { id: number; x: number; started: boolean; snapped: number; inner: HTMLElement[] } | null = null;
  let swallowClick = false;
  const settle = () => drag?.inner.forEach((el) => (el.style.transform = ''));
  bar.addEventListener('pointerdown', (e) => {
    const tab = (e.target as HTMLElement).closest<HTMLElement>('.pbi-tab');
    if (e.button !== 0 || !tab || tab.dataset.state !== 'active') return;
    drag = { id: e.pointerId, x: e.clientX, started: false, snapped: -1, inner: [] };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.started) {
      if (Math.abs(e.clientX - drag.x) < 5) return;
      drag.started = true;
      bar.dataset.dragging = '';
    }
    // offsets are in the bar's own (unscaled) space; the zoom world scales the section
    const r = bar.getBoundingClientRect(), k = r.width / bar.offsetWidth || 1;
    const x = (e.clientX - r.left) / k;
    const mid = (el: HTMLElement) => el.offsetLeft + el.offsetWidth / 2;
    const n = tabs.reduce((b, el, i) => (Math.abs(mid(el) - x) < Math.abs(mid(tabs[b]) - x) ? i : b), 0);
    if (drag.snapped !== n) {
      settle();
      drag.snapped = n;
      drag.inner = [tabs[n], ghost[n]].map((t) => t.querySelector<HTMLElement>('.pbi-inner')!);
    }
    const lean = Math.tanh((x - mid(tabs[n])) / (tabs[n].offsetWidth * 1.15)) * 18;
    seat(tabs[n], false, lean);
    if (!reduce()) drag.inner.forEach((t) => (t.style.transform = `translateX(${lean * 0.5}px)`));
  });
  const up = (commit: boolean) => (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    settle();
    const { started, snapped } = drag;
    drag = null;
    delete bar.dataset.dragging;
    if (!started) return;
    if (commit && snapped >= 0 && snapped !== cur) tabs[snapped].click();
    else if (cur >= 0) seat(tabs[cur], false);
    swallowClick = true;
    setTimeout(() => (swallowClick = false), 0);
  };
  window.addEventListener('pointerup', up(true));
  window.addEventListener('pointercancel', up(false));
  // the click that ends a drag must not also pick the tab under the pointer
  bar.addEventListener('click', (e) => { if (swallowClick) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  if (keys) bar.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (Math.max(cur, 0) + step + tabs.length) % tabs.length;
    tabs[n].click();
    tabs[n].focus();
  });
}
