// Tiny boot for the 3D models (Model3D.astro):
//  - desktop/tablet: the .glb files are preloaded from the load event (Base.astro); the runtime starts after the load
//    event when the browser is idle, or sooner on a pointer/focus on a model or once the camera moves (the posters
//    show until the first real frame, which replaces them in place);
//  - phones: the cards in the stacked sections get a "Spin in 3D" button (one tap loads that model);
//  - reduced motion: posters only, nothing loads.
// Lite mode (Base.astro, html[data-lite]) gets the same as reduced motion: posters only, the 3D runtime never loads.
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.hasAttribute('data-lite');
const all = Array.from(document.querySelectorAll('[data-m3d]'));
// Model3D appears in both the desktop and phone trees; only the visible one counts.
const shown = (el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed';

let rt = null;
const runtime = () => (rt = rt || import('./model-stage.ts'));

// Collage objects fly the camera to their section on click/Enter (the runtime swallows clicks that were drags).
all.filter((el) => el.dataset.flyTo).forEach((el) => {
  const fly = () => { const f = window.__zoomFly; if (f) f(el.dataset.flyTo); };
  el.addEventListener('click', fly);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fly(); } });
});

if (all.length && !reduce) {
  // Not straight away: the runtime (three.js chunk ~680 KB) and its first setup (~860 ms of main thread on a 4x
  // throttled CPU, measured) used to land in the middle of the page load. The posters are the same stills the first
  // frame replaces, so the runtime now starts after the load event once the browser is idle (or after the idle
  // timeout), or sooner when it is needed: a pointer/focus on a model, or the camera leaving the overview (every
  // flight and the scroll tour start at Projects, whose Tamagotchi turns square to the camera on the way in).
  const auto = all.filter((el) => el.dataset.m3d !== 'flow' && shown(el));
  if (auto.length) {
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      window.removeEventListener('zoomcam', onCam);
      auto.forEach((el) => { el.removeEventListener('pointerenter', start); el.removeEventListener('pointerdown', start); el.removeEventListener('focus', start); });
      // Started before the load event: request the .glb preloads now (Base.astro), so the runtime's fetches match them.
      if (window.__glbPreload) window.__glbPreload();
      runtime().then((m) => m.addSlots(auto));
    };
    // A deep link onto a section (prog 1 from the first frame) starts at once, like before.
    const moving = (c) => !!c && (c.flying || c.prog > 0.01 || c.open);
    const onCam = (e) => { if (moving(e.detail)) start(); };
    window.addEventListener('zoomcam', onCam);
    if (moving(window.__zoomCam)) start();
    auto.forEach((el) => {
      el.addEventListener('pointerenter', start, { passive: true });
      el.addEventListener('pointerdown', start, { passive: true });
      el.addEventListener('focus', start);
    });
    const idle = () => (window.requestIdleCallback ? requestIdleCallback(start, { timeout: 2500 }) : setTimeout(start, 500));
    if (document.readyState === 'complete') idle(); else window.addEventListener('load', idle, { once: true });
  }
  all.filter((el) => el.dataset.m3d === 'flow').forEach((el) => {
    const btn = el.querySelector('.m3d-load');
    if (!btn) return;
    btn.hidden = false;
    btn.addEventListener('click', () => {
      el.classList.add('is-loading');
      runtime().then((m) => m.addSlots([el]));
    }, { once: true });
  });
}
