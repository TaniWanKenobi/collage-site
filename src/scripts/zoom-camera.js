// Scroll-driven zoom camera for the collage (ported as-is from the legacy zoom.html, plus:
//  - publishes the camera to 3D slots (window "zoomcam" event + window.__zoomCam),
//  - deep links: /<section> routes start zoomed in, and the URL follows what you are looking at.
import { STACKED_MQ } from './slot-view.js';
import { initTx } from './zoom-tx.js';
import { initHoverPreview } from './hover-preview.js';
import { warmTransitions, warmPage, warmPages } from './gpu-warm.js';
import { initBlurSprites } from './blur-sprites.js';
import { initTaglineHalo } from './tagline-halo.js';

export function initZoomCamera() {
  'use strict';
  if (!document.getElementById('zm-root')) return;
  var ORDER = ['projects', 'timeline', 'photos', 'writing', 'map', 'guestbook', 'contact'];
  var NAMES = { projects: 'Projects', timeline: 'Accomplishments', photos: 'Photos', writing: 'Blog', map: 'Places', guestbook: 'Guestbook', contact: 'Say hi' };

  var $ = function (id) { return document.getElementById(id); };
  var root = $('zm-root'), track = $('zm-track'), world = $('zm-world');
  var phWorld = $('ph-world'), hint = $('zm-hint'), arrow = $('zm-arrow'), home = $('zm-home'), whead = $('zm-whead');
  var hudNum = $('hud-num'), hudName = $('hud-name');
  var stage = $('zm-stage');
  var BASE = (root.getAttribute('data-base') || '/').replace(/\/$/, '');
  var urlKey = null;
  var els = {}, covers = {}, pages = {}, live = {};
  ORDER.forEach(function (k) {
    els[k] = world.querySelector('[data-jump="' + k + '"]');
    covers[k] = world.querySelector('[data-cover="' + k + '"]');
    pages[k] = world.querySelector('[data-page="' + k + '"]');
    live[k] = false;
  });
  var dots = Array.prototype.slice.call(document.querySelectorAll('[data-dot]'));
  // How a page enters/leaves its piece (?tx=, scripts/zoom-tx.js): sets the op windows below and draws each frame.
  var TX = null;
  var HP = null; // hover preview (?hover=preview): hover-preview.js
  // Camera targets: the 16:10 panel of each piece, measured from the markup so it never drifts.
  var PIECES = ORDER.map(function (k) {
    return { key: k, name: NAMES[k], rot: Number(els[k].getAttribute('data-rot')) || 0, cx: 720, cy: 450, px: 720, py: 450, pw: 1440, ph: 900 };
  });

  var cur0 = false; // the first camera placement is not motion
  var vw = 1440, stageH = 900, cur = null, hudI = -1, raf = 0, fl = null, bl = null, warmUndo = null;
  // Smoothed scroll: the camera follows sp, which eases toward the real scroll position once per animation
  // frame (exponential lerp, frame-rate independent), so wheel notches glide instead of jumping. trackTop is
  // cached in measure() so a frame reads only pageYOffset, never layout.
  var sp = null, spV = 0, lastT = 0, trackTop = 0, SMOOTH_TAU = 0.11;
  var SPRING = !/[?&]spring=0/.test(location.search);
  // ?smooth=<seconds> tunes the catch-up time for A/B (0 = old direct follow; 0.11 = default, picked by feel).
  // The Looks picker sets it live (window.__zoomSetSmooth / "looks:change"); '' or null = the default.
  function setSmooth(v) { SMOOTH_TAU = v === '' || v == null ? 0.11 : Math.min(0.5, parseFloat(v) || 0); }
  var smoothQ = /[?&]smooth=([\d.]+)/.exec(location.search);
  if (smoothQ) setSmooth(smoothQ[1]);
  window.__zoomSetSmooth = setSmooth;
  var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
  var ss = function (t) { return t * t * (3 - 2 * t); };
  var f = function (n) { return Number(n.toFixed(4)); };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var easeIO = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
  var easeOut = function (t) { return 1 - Math.pow(1 - t, 3); };
  // One live MediaQueryList, read per frame (was a new matchMedia() per call, and scroll smoothing calls it every frame).
  var reduceMq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var reduce = function () { return !!(reduceMq && reduceMq.matches); };
  // Stacked (phone) layout: narrow or portrait screens. Same query as the CSS (.only-phone / .only-desk).
  var stackedMq = window.matchMedia(STACKED_MQ);
  var isPhone = function () { return stackedMq.matches; };
  var now = function () { return (window.performance && performance.now) ? performance.now() : Date.now(); };

  function geom() {
    PIECES.forEach(function (p) {
      var el = els[p.key], pan = el.querySelector('.zpanel');
      if (!el.offsetWidth || !pan) return;
      var x = 0, y = 0, n = pan;
      while (n && n !== el) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
      var W = el.offsetWidth, H = el.offsetHeight;
      // The section page is laid out at the real viewport size (vw x stageH) and scaled to the panel's width,
      // so when the camera lands (scale vw / pw) it is pixel-for-pixel the screen. It may hang below the panel.
      p.pw = pan.offsetWidth; p.ph = p.pw * stageH / vw;
      p.cx = el.offsetLeft + W / 2; p.cy = el.offsetTop + H / 2;
      var ox = x + p.pw / 2 - W / 2, oy = y + p.ph / 2 - H / 2;
      var a = p.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      p.px = p.cx + ox * c - oy * s;
      p.py = p.cy + ox * s + oy * c;
      var pg = pages[p.key];
      // Full precision: at 4 decimals a 50 px panel's page came out ~1 px narrower than the screen when landed.
      if (pg) { pg.style.width = vw + 'px'; pg.style.height = stageH + 'px'; pg.style.transform = 'scale(' + (p.pw / vw) + ')'; }
    });
  }

  function s0() { return Math.min(vw / 1440, stageH / 900); }
  // World point -> screen point under camera c.
  function toScreen(c, x, y) {
    var a = -c.r * Math.PI / 180, co = Math.cos(a), si = Math.sin(a), dx = x - c.cx, dy = y - c.cy;
    return { x: vw / 2 + c.s * (dx * co - dy * si), y: stageH / 2 + c.s * (dx * si + dy * co) };
  }
  var homeAt = { x: 80, y: 44 };
  // Screens that are not 16:10 see more than the 1440x900 world at the overview. --ex/--ey (world px) push the
  // edge pieces (header, intro, "makes things.", stamp...) out to the real screen edges, so there are no dead bands.
  function extend() {
    var a = s0(), ex = clamp((vw / a - 1440) / 2, 0, 420), ey = clamp((stageH / a - 900) / 2, 0, 160);
    world.style.setProperty('--ex', f(ex) + 'px');
    world.style.setProperty('--ey', f(ey) + 'px');
    var hl = whead && whead.querySelector('a');
    if (hl) homeAt = { x: whead.offsetLeft + hl.offsetLeft + hl.offsetWidth / 2, y: whead.offsetTop + hl.offsetTop + hl.offsetHeight / 2 };
  }
  function zoomness(c) { return clamp(Math.log(c.s / s0()) / Math.log(1.8), 0, 1); }

  // Scroll-driven camera: 7 segments of 1.6 screens, each zooms in, holds, zooms out.
  function camAtP(P) {
    P = clamp(P, 0, 7);
    var i = Math.min(Math.floor(P), 6), u = P - i;
    var z = u < 0.35 ? ss(u / 0.35) : (u <= 0.65 ? 1 : ss((1 - u) / 0.35));
    var tp = PIECES[i], a = s0(), b = Math.min(vw / tp.pw, stageH / tp.ph);
    var s = Math.pow(a, 1 - z) * Math.pow(b, z);
    var den = 1 - a / b, g = Math.abs(den) < 1e-9 ? z : (1 - a / s) / den;
    var Z = TX.zFor(tp.key), ops = {}; ops[tp.key] = clamp((z - Z[0]) / (Z[1] - Z[0]), 0, 1);
    return { i: i, s: s, cx: 720 + (tp.px - 720) * g, cy: 450 + (tp.py - 450) * g, r: tp.rot * g, ops: ops };
  }
  // Reading the scroll offset brings style and layout up to date first. Read inside the camera's frame, after
  // anything else's writes (a title's scramble, the nav's indicator, the frame's own style writes), it forced a
  // full style + layout pass every camera frame: the largest script cost of a fast scroll on a slow CPU. So it is
  // taken from the scroll event (dispatched at the start of the frame, before any animation-frame callback writes)
  // and remembered; a scroll the camera makes itself (scrollTo) drops the remembered value for one direct read.
  var lastP = 0, pos = null;
  function scrollP() {
    var y = pos != null ? pos : window.pageYOffset;
    lastP = clamp((y - trackTop) / (stageH * 1.6), 0, 7);
    return lastP;
  }
  function topForP(P) { return trackTop + P * stageH * 1.6; }

  function setHud(i) {
    if (i === hudI) return;
    hudI = i;
    // i = -1: the zoomed-out collage, where no section is in view yet.
    hudNum.textContent = String(i + 1).padStart(2, '0');
    hudName.textContent = i < 0 ? 'Collage' : PIECES[i].name;
    dots.forEach(function (b, k) { b.setAttribute('aria-current', k === i ? 'true' : 'false'); });
  }

  // Style writes are skipped when the value has not changed, so a scroll frame touches only what moves.
  var lastW = {};
  function put(el, prop, val, id) {
    if (!el || lastW[id] === val) return false;
    lastW[id] = val;
    el.style[prop] = val;
    return true;
  }

  // While the camera moves, the world is its own compositor layer (will-change: transform), so a scroll or
  // flight frame only re-composites it instead of repainting and re-rasterising the whole collage (that was
  // ~25% dropped frames on scroll, mostly GPU raster). Such a layer keeps the scale it was rastered at, so:
  // when the zoom drifts past RASTER_DRIFT from it, the layer is dropped for one frame and re-made at the
  // new scale; and once the camera rests, it goes back to a normal layer and repaints pin-sharp.
  // Each re-make re-rasters the whole visible collage, which a weak GPU can't do mid-scroll (it was 4-15 times
  // per scroll at a drift of 1.45), so the drift is wide: text goes a little soft mid-motion and is sharp at rest.
  // A flight keeps one layer from take-off to landing (it is short, and lands sharp).
  // A one-off jump (a deep link, the scroll position snapping after a flight) is not motion: it repaints once.
  // Motion is "a camera frame drawn by tick" (inTick), not "two frames within 100 ms": with the old wall-clock test,
  // once a weak GPU fell behind (frames > 100 ms apart) the world was never layered again, so every frame repainted
  // the whole collage and stayed slow. Likewise the rest timer only settles once the camera has really stopped (no
  // frame pending): a wall-clock 180 ms used to fire inside one stalled frame, mid-scroll, dropping all the layers.
  // Each drop + re-make re-rasters every piece (the children are layers too, global.css), two frames in a row.
  // ?rr=0: the old rules, for A/B; ?rr=2: also no drift re-make during a scroll (one layer per motion, like a flight).
  // Flights: no re-make while zooming IN (the layer made at take-off is magnified, soft mid-flight, re-rastered sharp
  // at landing). Each re-make is two full re-rasters of the visible collage (drop frame + new layer), the main GPU stall
  // in a click flight (~250 ms per zoom-in on the test laptop). Zooming OUT still re-makes at RASTER_OUT: a layer kept
  // at a high scale while the view widens rasters (scale ratio)^2 more area per frame, measured worse.
  // Opt-in (?fz=1) for now: it halved the projects flight's stalls in quiet A/B runs, but over 14+14 runs the total
  // across all flights was not better (noisy machine), so it is not the default yet.
  var FZ = /[?&]fz=1/.test(location.search);
  // ?core=2: a flight re-makes the world layer less often. Zooming in it is never re-made (as ?fz=1). Zooming out it
  // re-makes when the zoom has dropped RO times below the layer's scale (?ro=, default RASTER_OUT, as the scroll).
  // RO=3 (fewer re-makes) was tried and measured worse: a layer held up to 3x above its shown scale has up to 9x the
  // raster area as the view widens. Whole cycle of all 7 sections, dropped frames, ro=3 vs ro=1.45 in 6 of 6 pairs:
  // 103/70, 63/55, 121/82, 232/92, 168/124, 203/101 (ro=1.45 about level with ?tx=fade); ro=1000 (never) worse still.
  // Landing re-rasters sharp as before (restCheck).
  var CORE2 = !/[?&]core=[01](&|$)/.test(location.search);
  if (CORE2) document.documentElement.classList.add('core2'); // CSS gate for ?core=2 (accomplishments.css)
  var RO = parseFloat((/[?&]ro=([\d.]+)/.exec(location.search) || [0, "1.45"])[1]);
  var RR = (/[?&]rr=(\d)/.exec(location.search) || [0, '1'])[1];
  var RASTER_DRIFT = 3.5, RASTER_OUT = 1.45, REST_MS = 180, wc = { on: false, s: 1, timer: 0, at: -1e9 }, inTick = false;
  function settleWorld() { wc.on = false; world.style.willChange = ''; }
  // A section page fully open at rest covers the whole screen, but the collage under it (the 3D slots' canvases too) was
  // still painted and composited every frame. At rest with a page held, the world is hidden except that page
  // (global.css #zm-world.zm-covered); any camera write shows it again in that same frame, before the page can move
  // or fade, so open/close transitions are unchanged. Opt-in (?hide=1): landed pages sit a few px off the screen edge
  // on some sections (rotation / rounding), and hiding the world changes that sliver at rest; no frame gain measured.
  var HIDE = /[?&]hide=1/.test(location.search);
  function cover(on) { if (HIDE && world.classList.contains('zm-covered') !== on) world.classList.toggle('zm-covered', on); }
  function restCheck() {
    if (RR !== '0' && (raf || fl || bl)) { wc.timer = setTimeout(restCheck, REST_MS); return; }
    settleWorld();
    cover(!!cur && ORDER.some(function (k) { return (cur.ops[k] || 0) >= 0.99; }));
  }
  function worldMoved(s) {
    cover(false);
    var t = now(), moving = RR === '0' ? t - wc.at < 100 : inTick;
    wc.at = t;
    if (!wc.on) { if (moving) { wc.on = true; wc.s = s; world.style.willChange = 'transform'; } }
    else if (RR !== '2' && ((s > wc.s * RASTER_DRIFT && !((FZ || CORE2) && fl)) || s < wc.s / (CORE2 && fl ? RO : RASTER_OUT))) settleWorld();
    clearTimeout(wc.timer);
    wc.timer = setTimeout(restCheck, REST_MS);
  }

  function applyCam(c) {
    cur = c;
    // Reads first: a page transition starting this frame measures before the camera writes anything (zoom-tx prep).
    if (TX && TX.prep) ORDER.forEach(function (k) { var op = c.ops[k] || 0; TX.prep(k, HP ? HP.op(k, op) : op); });
    if (put(world, 'transform', 'translate(' + f(vw / 2) + 'px, ' + f(stageH / 2) + 'px) scale(' + f(c.s) + ') rotate(' + f(-c.r) + 'deg) translate(' + f(-c.cx) + 'px, ' + f(-c.cy) + 'px)', 'world') && cur0) worldMoved(c.s);
    cur0 = true;
    ORDER.forEach(function (k) {
      var op = c.ops[k] || 0, pg = pages[k], on = op >= 0.5;
      drawPage(k, c);
      // Fully landed: the page scrolls on its own (and hands the wheel back to the camera at either end).
      var held = op >= 0.99;
      if (held !== pg.classList.contains('is-held')) { pg.classList.toggle('is-held', held); if (!held) pg.scrollTop = 0; }
      if (on !== live[k]) {
        live[k] = on;
        pg.style.pointerEvents = on ? 'auto' : 'none';
        if (on) { pg.removeAttribute('aria-hidden'); pg.inert = false; } else { pg.setAttribute('aria-hidden', 'true'); pg.inert = true; }
      }
    });
    TX.frame(c.ops, pageQuad, vw, stageH);
    var zn = zoomness(c);
    put(hint, 'opacity', String(f(1 - zn)), 'hint');
    // The tour button never hides: ▼ at the start overview, otherwise ❚❚ (touring) or ▶ (paused, or scrolled in by
    // hand: ▶ starts the tour from here). atOverview swaps between ▼ and ▶ as the camera leaves / returns.
    if (auto) atOverview(c);
    // The fixed "Tanishq" pill only appears once the in-world header's "Tanishq" has left the screen.
    // Hidden while a section page is open: the page has its own "back to collage" button.
    var anyOpen = false;
    ORDER.forEach(function (k) { if ((c.ops[k] || 0) > 0.05) anyOpen = true; });
    var hp = toScreen(c, homeAt.x, homeAt.y), off = !anyOpen && (hp.x < 0 || hp.y < 0 || hp.x > vw || hp.y > stageH);
    if (home.classList.contains('is-on') !== off) home.classList.toggle('is-on', off);
    if (whead && whead.inert !== (zn > 0.3)) whead.inert = zn > 0.3;
    // Pieces lift on hover only near the overview (global.css .zm-lift); toggled only when it changes.
    if (world.classList.contains('zm-lift') !== (zn <= 0.3)) world.classList.toggle('zm-lift', zn <= 0.3);
    setHud(zn >= 0.5 || anyOpen ? c.i : -1);
    if (!ORDER.some(function (k) { return (c.ops[k] || 0) >= 0.99; })) cover(false);
    publish(c, zn);
  }

  // The page's look at this progress (opacity / clip / mask / sheet) and its cover: zoom-tx.js. Drawn at the hover
  // preview's pose instead while that is further along (?hover=preview, hover-preview.js).
  function drawPage(k, c) {
    var op = c.ops[k] || 0, v = HP ? HP.op(k, op) : op;
    TX.page(k, pages[k], covers[k], v, vw, stageH, c.s);
    // A page at opacity 0 is skipped entirely (no paint, no layers: its sticky header and scroller used to be
    // composited layers on every frame of the collage). It keeps its layout, so fading in costs one paint.
    put(pages[k], 'contentVisibility', v > 0 ? 'visible' : 'hidden', 'v' + k);
  }

  // Tell 3D islands where the camera is: world scale (for canvas resolution) and whether a page covers the world.
  function publish(c, zn) {
    var open = false;
    ORDER.forEach(function (k) { if ((c.ops[k] || 0) > 0.5) open = true; });
    // cx/cy/r/vw/h let 3D slots compute their own screen rect from the camera math (no layout reads per frame).
    // key/prog: the piece the camera is heading for and how far into it, in log scale (0 = overview, 1 = landed).
    var tp = PIECES[c.i], a0 = s0(), b0 = Math.min(vw / tp.pw, stageH / tp.ph);
    var prog = b0 > a0 * 1.001 ? clamp(Math.log(c.s / a0) / Math.log(b0 / a0), 0, 1) : 0;
    // still: this frame is where the scroll smoothing ends (its final snap), so 3D slots can draw sharp now.
    // op: that piece's page progress this frame (its op window may be its own: TX.zFor).
    var cam = { s: c.s, open: open, zoom: zn, flying: !!fl, cx: c.cx, cy: c.cy, r: c.r, vw: vw, h: stageH, key: tp.key, prog: prog, op: c.ops[tp.key] || 0, p: sp, still: !fl && !bl && sp === lastP };
    window.__zoomCam = cam;
    window.dispatchEvent(new CustomEvent('zoomcam', { detail: cam }));
    // URL follows the view: a section route while its page is open, the home route at the overview.
    if (fl) return;
    var k = null;
    ORDER.forEach(function (key) { if ((c.ops[key] || 0) >= 0.5) k = key; });
    var want = k ? k : (zn < 0.05 ? '' : urlKey);
    if (want !== urlKey && want !== null) {
      urlKey = want;
      try { history.replaceState(null, '', BASE + '/' + want + location.search); } catch (err) {}
    }
  }

  // The current page rect of piece k on screen (4 corners), for the morph veil's hole.
  function pageQuad(k) {
    var p = PIECES[ORDER.indexOf(k)], a = p.rot * Math.PI / 180, co = Math.cos(a), si = Math.sin(a);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (d) {
      var dx = d[0] * p.pw / 2, dy = d[1] * p.ph / 2;
      return toScreen(cur, p.px + dx * co - dy * si, p.py + dx * si + dy * co);
    });
  }

  function mix(a, b, t) {
    var ops = {};
    ORDER.forEach(function (k) { ops[k] = lerp(a.ops[k] || 0, b.ops[k] || 0, t); });
    return { i: b.i, s: Math.exp(lerp(Math.log(a.s), Math.log(b.s), t)), cx: lerp(a.cx, b.cx, t), cy: lerp(a.cy, b.cy, t), r: lerp(a.r, b.r, t), ops: ops };
  }

  // One frame loop for all three modes: flight (click), blend (flight cancelled by scrolling), scroll.
  function kick() { if (!raf) raf = requestAnimationFrame(tick); }
  // Lite mode, measured (Base.astro has the rest): only while the camera moves, the gaps between its frames. A window
  // of LITE_N gaps with more than LITE_SHARE of them late (> LITE_LATE ms, i.e. under ~30 fps) switches lite on for this
  // tab: the shader background goes flat now ("lite:on"), and later page loads also get posters instead of live 3D.
  // A fast laptop's worst scroll test had ~17% late frames, so only a device that really can't keep up trips it.
  var LITE_N = 120, LITE_LATE = 34, LITE_SHARE = 0.25, lw = { prev: 0, n: 0, late: 0 };
  var liteAuto = document.documentElement.getAttribute('data-lite-mode') === 'auto' && !document.documentElement.hasAttribute('data-lite');
  function watchFrames(ts) {
    if (!liteAuto) return;
    var gap = lw.prev ? ts - lw.prev : 0;
    lw.prev = ts;
    if (!gap || gap > 250) return; // the first frame of a motion, or a pause between motions
    lw.n++; if (gap > LITE_LATE) lw.late++;
    if (lw.n < LITE_N) return;
    if (lw.late / lw.n > LITE_SHARE) {
      liteAuto = false;
      document.documentElement.setAttribute('data-lite', 'slow-frames');
      try { sessionStorage.setItem('lite', '1'); } catch (err) {}
      window.dispatchEvent(new CustomEvent('lite:on'));
    }
    lw.n = lw.late = 0;
  }
  // inTick: camera frames drawn here are motion (worldMoved layers the world for them); jumps and re-measures are not.
  // Flights and blends are timed by the frame's own timestamp (rAF ts: when this frame is shown), not by when its
  // callback happens to run (now()): the callback's start wanders by several ms from frame to frame, so the camera
  // stepped unevenly even when every frame arrived on time. ?ft=0 = the old now() timing.
  var FT = !/[?&]ft=0/.test(location.search), tickTs = 0;
  function frameT() { return FT && tickTs ? tickTs : now(); }
  function tick(ts) { inTick = true; tickTs = ts; try { tickBody(ts); } finally { inTick = false; tickTs = 0; } }
  function tickBody(ts) {
    raf = 0;
    if (warmUndo) warmUndo(); // a page being pre-painted (prewarm) goes back to hidden before the camera writes
    if (isPhone()) { lastT = 0; return; }
    watchFrames(ts);
    var dt = lastT ? clamp((ts - lastT) / 1000, 0, 0.05) : 1 / 60;
    lastT = ts;
    if (fl) { flightFrame(); return; }
    var target = scrollP();
    if (bl) {
      var t = clamp((frameT() - bl.t0) / bl.dur, 0, 1);
      sp = target; spV = 0;
      applyCam(mix(bl.from, camAtP(target), easeOut(t)));
      if (t < 1) kick(); else { bl = null; lastT = 0; }
      return;
    }
    // Critically damped spring toward the scroll position (exact step, frame-rate independent). The old exponential
    // lerp's speed jumped up on every wheel notch and decayed until the next one (a pulse per notch, felt as stutter
    // even at 60 fps); the spring carries its velocity across notches, so speed changes smoothly. ?spring=0 = old lerp.
    if (sp === null || !SMOOTH_TAU || reduce()) { sp = target; spV = 0; }
    else if (!SPRING) sp += (target - sp) * (1 - Math.exp(-dt / SMOOTH_TAU));
    else {
      var w = 2.15 / SMOOTH_TAU, x = sp - target, kv = (spV + w * x) * dt, ex = Math.exp(-w * dt);
      sp = target + (x + kv) * ex; spV = (spV - w * kv) * ex;
    }
    if (Math.abs(target - sp) < 0.0004 && Math.abs(spV) < 0.02) { sp = target; spV = 0; }
    applyCam(camAtP(sp));
    if (sp !== target) kick(); else lastT = 0;
  }

  // Direct camera flight to scroll position P (k + 0.5 = holding on piece k, 0 = overview).
  // Scale moves in log space; piece-to-piece flights pull out partway mid-flight (a fly-to arc).
  // The centre is weighted by 1/scale so it travels while zoomed out, not while zoomed in.
  function flyTo(P, focusAfter) {
    // Every nav click (dots, pieces, back buttons, the name pill, in-world links) lands here: it ends auto-scroll.
    autoStop();
    if (isPhone() || fl || !cur) return;
    var dest = camAtP(P);
    if (reduce()) { jumpScroll(P); afterLand(P, focusAfter, cur); return; }
    if (!bl && Math.abs(scrollP() - P) < 0.002) { afterLand(P, focusAfter, cur); return; }
    bl = null;
    var from = cur, a = s0(), la = Math.log(from.s), lb = Math.log(dest.s);
    var inA = from.s > a * 1.25, inB = dest.s > a * 1.25, h = 0;
    if (inA && inB) {
      var lmid = 0.5 * (Math.log(a) + Math.min(la, lb));
      h = Math.max(0, (la + lb) / 2 - lmid);
    }
    var N = 64, U = [0], acc = 0, prev = Math.exp(-la);
    for (var k = 1; k <= N; k++) {
      var e = k / N, w = Math.exp(-(la + (lb - la) * e - h * 4 * e * (1 - e)));
      acc += (prev + w) / 2; U.push(acc); prev = w;
    }
    for (k = 0; k <= N; k++) U[k] = acc > 0 ? U[k] / acc : k / N;
    var dist = Math.hypot(dest.cx - from.cx, dest.cy - from.cy);
    var dur = inA && inB ? 900 : (dist < 1 && Math.abs(la - lb) < 0.01 ? 300 : 780);
    // Landing on a page whose transition asks for more time (the guestbook signing itself) takes at least that long.
    var dk = PIECES[dest.i].key;
    if ((dest.ops[dk] || 0) >= 1 && !((from.ops[dk] || 0) > 0)) dur = Math.max(dur, TX.flightFor(dk));
    fl = { from: from, dest: dest, la: la, lb: lb, h: h, U: U, N: N, t0: now(), dur: dur, P: P, focus: focusAfter, fromI: from.i };
    setHud(dest.i);
    kick();
  }

  function flightFrame() {
    var t = clamp((frameT() - fl.t0) / fl.dur, 0, 1), e = easeIO(t);
    var A = fl.from, B = fl.dest;
    var x = e * fl.N, k = Math.min(Math.floor(x), fl.N - 1);
    var u = fl.U[k] + (fl.U[k + 1] - fl.U[k]) * (x - k);
    // Old page out over TX.fout, new page in over TX.fin (fractions of the flight; the default overlaps the end
    // of the zoom instead of starting once the camera has stopped).
    var fo = 1 - clamp((t - TX.fout[0]) / (TX.fout[1] - TX.fout[0]), 0, 1);
    var ops = {};
    ORDER.forEach(function (key) { var F = TX.finFor(key), fi = clamp((t - F[0]) / (F[1] - F[0]), 0, 1); ops[key] = Math.max((A.ops[key] || 0) * fo, (B.ops[key] || 0) * fi); });
    // Flying home, the HUD keeps the section being left (B.i would be 0, "Projects") until the zoom-out clears it.
    applyCam({ i: fl.P < 0.5 ? A.i : B.i, s: Math.exp(fl.la + (fl.lb - fl.la) * e - fl.h * 4 * e * (1 - e)), cx: lerp(A.cx, B.cx, u), cy: lerp(A.cy, B.cy, u), r: lerp(A.r, B.r, e), ops: ops });
    if (t < 1) { kick(); return; }
    var done = fl; fl = null;
    jumpScroll(done.P);
    afterLand(done.P, done.focus, done);
  }

  function jumpScroll(P) {
    var top = Math.round(topForP(P));
    try { window.scrollTo({ top: top, left: 0, behavior: 'instant' }); } catch (err) { window.scrollTo(0, top); }
    pos = null;
    sp = scrollP(); spV = 0;
    applyCam(camAtP(sp));
  }

  function afterLand(P, focusAfter, info) {
    if (!focusAfter) return;
    var c = camAtP(P), key = PIECES[c.i].key;
    var target = (c.ops[key] || 0) >= 0.5 ? pages[key].querySelector('[data-back]') : dots[info && info.fromI != null ? info.fromI : 0];
    if (target) { try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); } }
    if (stage) { stage.scrollTop = 0; stage.scrollLeft = 0; }
  }

  // Any user scrolling during a flight cancels it and eases back to the scroll-driven camera.
  function cancelFlight() {
    if (!fl) return;
    fl = null;
    bl = { from: cur, t0: now(), dur: 320 };
    kick();
  }
  window.addEventListener('scroll', function () { pos = window.pageYOffset; if (fl) cancelFlight(); kick(); }, { passive: true });
  // A landed page scrolling on its own: its content takes no pointer until 150 ms after the last scroll event
  // (global.css .zm-scrolling), so the hover under the cursor doesn't restyle and repaint the page every frame.
  ORDER.forEach(function (k) {
    var pg = pages[k], t = 0;
    if (!pg) return;
    pg.addEventListener('scroll', function () {
      if (!pg.classList.contains('zm-scrolling')) pg.classList.add('zm-scrolling');
      clearTimeout(t);
      t = setTimeout(function () { pg.classList.remove('zm-scrolling'); }, 150);
    }, { passive: true });
  });
  window.addEventListener('wheel', function () { autoStop(); cancelFlight(); }, { passive: true });
  window.addEventListener('touchstart', function () { autoStop(); cancelFlight(); }, { passive: true });
  window.addEventListener('keydown', function (e) {
    if (!/^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End| |Spacebar)$/.test(e.key)) return;
    // Space on the focused arrow is its own click (which toggles), not a scroll.
    if (e.target !== arrow) autoStop();
    if (fl) cancelFlight();
  });

  // Auto-scroll: the ▼ under the nav is a play/pause toggle. While playing, one rAF loop moves the real window scroll
  // at a constant speed (px/s x dt, so frame-rate independent); the camera follows it through its usual scroll
  // smoothing, so it is the same tour a slow, steady scroll gives. The loop runs only while playing.
  // It pauses on a click, on any user wheel / touch / scroll key / nav click (all go through flyTo), if the scroll
  // position moves under it (scrollbar drag), and at the end of the page. AUTO_SECS = seconds per section (one section
  // = 1.6 screens of scroll: zoom in, hold, zoom out); lower is faster.
  // The button's data-state: down (▼, idle, bobbing) → pause (❚❚, playing) ⇄ play (▶, paused); paused back at the
  // start overview it returns to down (applyCam). Shape morphs are SMIL on the path's d (YouTube's play/pause
  // paths, same points in both), the ▼ turn is CSS on the <g> (global.css).
  var AUTO_SECS = 4.5;
  var D_PLAY = 'M12,26 18.5,22 18.5,14 12,10z M18.5,22 25,18 25,18 18.5,14z';
  var D_PAUSE = 'M12,26 16,26 16,10 12,10z M20,26 24,26 24,10 20,10z';
  var auto = { on: false, raf: 0, last: 0, y: null, state: 'down' };
  var aPath = arrow && arrow.querySelector('path'), aAnim = arrow && arrow.querySelector('animate'), aSvg = arrow && arrow.querySelector('svg');
  function autoFrame(ts) {
    auto.raf = 0;
    if (!auto.on) return;
    var dt = auto.last ? clamp((ts - auto.last) / 1000, 0, 0.05) : 0;
    auto.last = ts;
    // A flight (the start-over one from the end of the page) owns the scroll; carry on from where it lands.
    if (fl) { auto.y = null; auto.raf = requestAnimationFrame(autoFrame); return; }
    var y = window.pageYOffset, max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (auto.y === null) auto.y = y;
    else if (Math.abs(y - auto.y) > 3) { autoStop(); return; }
    var prevY = auto.y;
    // A page transition may ask for a slower pass while it plays (the guestbook note signing itself).
    // (from y, read above before any write: no second read, and the camera's remembered lastP is left alone)
    var ac = camAtP(clamp((y - trackTop) / (stageH * 1.6), 0, 7)), ak = PIECES[ac.i].key, pace = TX.paceFor(ak, ac.ops[ak] || 0);
    auto.y = Math.min(max, auto.y + (stageH * 1.6 / AUTO_SECS) * pace * dt);
    // Crossing a section's hold point (P = k + 0.5, its page fully open) this frame: stop exactly there and hold.
    var k = -1, hold = false, holdY = 0;
    for (var j = 0; j < ORDER.length && !hold; j++) {
      holdY = topForP(j + 0.5);
      if (prevY < holdY - 0.5 && holdY <= auto.y + 0.5) { hold = true; k = j; }
    }
    if (hold) auto.y = holdY;
    try { window.scrollTo({ top: auto.y, left: 0, behavior: 'instant' }); } catch (err) { window.scrollTo(0, auto.y); }
    pos = null;
    if (hold) { auto.y = window.pageYOffset; autoHold(ORDER[k]); return; }
    // Track what the browser actually stored (it may round), so the drift check above only sees outside moves.
    auto.y = Math.abs(window.pageYOffset - auto.y) < 1 ? auto.y : window.pageYOffset;
    if (auto.y >= max - 0.5) { autoStop(); return; }
    auto.raf = requestAnimationFrame(autoFrame);
  }
  // Hold on a section's page: wait until the page is really open (.is-held: its own scroll only works then; polled
  // with timers, up to HOLD_WAIT), pause HOLD_IN, scroll the page through ALL its content at READ_PX per second
  // (eased; a rAF loop only during that), pause HOLD_END at the bottom, then carry on to the next section.
  // A page with nothing to scroll just shows for HOLD_MS. No loop while waiting. autoStop clears all of it.
  var HOLD_IN = 700, HOLD_END = 1500, HOLD_MS = 3000, HOLD_WAIT = 2500, READ_PX = 260;
  function autoHold(key) {
    var pg = pages[key], waited = 0;
    var ready = function () {
      if (!auto.on) return;
      if (pg && !pg.classList.contains('is-held') && waited < HOLD_WAIT) { waited += 100; auto.timer = setTimeout(ready, 100); return; }
      auto.timer = setTimeout(scroll, HOLD_IN);
    };
    var scroll = function () {
      var from = pg ? pg.scrollTop : 0, by = pg ? pg.scrollHeight - pg.clientHeight - from : 0, t0 = 0;
      if (by < 24) { auto.timer = setTimeout(autoResume, HOLD_MS); return; }
      var dur = Math.max(1200, by / READ_PX * 1000);
      var step = function (ts) {
        auto.raf = 0;
        if (!auto.on) return;
        if (!t0) t0 = ts;
        var t = clamp((ts - t0) / dur, 0, 1);
        pg.scrollTop = from + by * (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
        if (t < 1) auto.raf = requestAnimationFrame(step); else auto.timer = setTimeout(autoResume, HOLD_END);
      };
      auto.raf = requestAnimationFrame(step);
    };
    ready();
  }
  function autoResume() {
    auto.timer = 0;
    if (!auto.on) return;
    auto.y = window.pageYOffset; auto.last = 0;
    // Nudge past the hold point so the loop does not stop on it again.
    auto.y += 1;
    auto.raf = requestAnimationFrame(autoFrame);
  }
  function autoUi(state) {
    if (!arrow || state === auto.state) return;
    var prev = auto.state;
    auto.state = state;
    arrow.dataset.state = state;
    arrow.setAttribute('aria-pressed', state === 'pause' ? 'true' : 'false');
    arrow.setAttribute('aria-label', state === 'pause' ? 'Pause auto-scroll' : state === 'play' ? 'Resume auto-scroll' : 'Auto-scroll through the site');
    // The shape: ▼ and ▶ are the same path (▼ is just turned), ❚❚ is the pause path. Morph only when it changes.
    var from = prev === 'pause' ? D_PAUSE : D_PLAY, to = state === 'pause' ? D_PAUSE : D_PLAY;
    if (aPath && from !== to) {
      aPath.setAttribute('d', to);
      if (aAnim && aAnim.beginElement) {
        aAnim.setAttribute('from', from); aAnim.setAttribute('to', to);
        aAnim.setAttribute('dur', reduce() ? '0.001s' : '0.3s');
        aAnim.beginElement();
      }
    }
    if (prev === 'down' && aSvg) {
      // Leaving ▼: stop the bob where it is and ease it to rest (an animation can't transition out by itself): pin its
      // current offset inline, switch the animation off (.is-shown), then drop the pin so the transition carries it to 0.
      var t = getComputedStyle(aSvg).transform;
      if (t !== 'none') aSvg.style.transform = t;
      arrow.classList.add('is-shown');
      void aSvg.getBoundingClientRect();
      aSvg.style.transform = '';
    } else if (state === 'down') arrow.classList.remove('is-shown');
  }
  function autoStart() {
    if (auto.on) return;
    var max = document.documentElement.scrollHeight - window.innerHeight;
    // At the end of the page: fly back to the overview first, then tour from there.
    if (window.pageYOffset >= max - 2) flyTo(0);
    auto.on = true; auto.y = null; auto.last = 0;
    autoUi('pause');
    auto.raf = requestAnimationFrame(autoFrame);
  }
  function autoStop() {
    if (!auto.on) return;
    auto.on = false;
    if (auto.raf) { cancelAnimationFrame(auto.raf); auto.raf = 0; }
    if (auto.timer) { clearTimeout(auto.timer); auto.timer = 0; }
    autoUi('play');
    // Paused right at the start overview (zoomed out), it is the idle ▼ again (not left at ▶ until the next frame).
    if (cur) atOverview(cur);
  }
  // Called from applyCam: paused and back at the start overview (zoom ~0, first segment) = the idle ▼. Not at the
  // end of the page, which is also zoomed out: there it stays ▶, and ▶ restarts the tour from the overview.
  function atOverview(c) {
    if (auto.on) return;
    var home = c.i === 0 && zoomness(c) < 0.1;
    if (auto.state === 'play' && home) autoUi('down');
    else if (auto.state === 'down' && !(c.i === 0 && zoomness(c) < 0.15)) autoUi('play'); // a little hysteresis: no flicker at the edge
  }
  if (arrow) arrow.addEventListener('click', function (e) { e.stopPropagation(); if (auto.on) autoStop(); else autoStart(); });

  function measure() {
    vw = Math.round(root.clientWidth || window.innerWidth || 1440);
    stageH = Math.round(window.innerHeight || 900);
    track.style.height = f(stageH * (1 + 7 * 1.6)) + 'px';
    stage.style.height = stageH + 'px';
    if (phWorld) phWorld.style.transform = 'scale(' + f(vw / 1440) + ')';
    pos = null;
    trackTop = window.pageYOffset + track.getBoundingClientRect().top;
    if (isPhone()) return;
    extend();
    geom();
    if (!fl) { bl = null; sp = scrollP(); applyCam(camAtP(sp)); }
  }
  window.addEventListener('resize', measure);
  window.addEventListener('load', measure);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(root);
  stackedMq.addEventListener('change', function () { measure(); kick(); });

  var kb = function (e) { return e && e.detail === 0; };
  ORDER.forEach(function (key, idx) {
    els[key].addEventListener('click', function (e) {
      // Any piece is clickable at any zoom level, except the one whose page is already open.
      if (fl || !cur || live[key]) return;
      flyTo(idx + 0.5, kb(e));
    });
  });
  document.querySelectorAll('[data-back]').forEach(function (b) {
    b.addEventListener('click', function (e) { e.stopPropagation(); if (!fl) flyTo(0, kb(e)); });
  });
  dots.forEach(function (b, k) { b.addEventListener('click', function (e) { if (!fl) flyTo(k + 0.5, kb(e)); }); });
  document.querySelectorAll('[data-fly]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (fl) return;
      var t = a.getAttribute('data-fly');
      flyTo(t === 'home' ? 0 : ORDER.indexOf(t) + 0.5, kb(e));
    });
  });
  home.addEventListener('click', function (e) { e.preventDefault(); if (!fl) flyTo(0, kb(e)); });
  // For other islands (3D objects in the collage): fly to a section by key, or 'home'.
  window.__zoomFly = function (key) {
    if (fl || !cur || isPhone()) return;
    var i = ORDER.indexOf(key);
    if (key === 'home') flyTo(0); else if (i >= 0 && !live[key]) flyTo(i + 0.5);
  };

  // Deep link (/projects etc.): start already holding on that section, no flight.
  var initial = root.getAttribute('data-initial');
  if (initial && ORDER.indexOf(initial) < 0) initial = null;
  // Set before measure(): its first applyCam is at scroll 0 and must not rewrite the URL to home.
  urlKey = initial || '';
  TX = initTx({ root: root, stage: stage, pages: pages, covers: covers, order: ORDER, reduce: reduce() });
  HP = initHoverPreview({ order: ORDER, world: world, reduce: reduce, tx: function () { return TX; }, redraw: function (k) { if (cur && !isPhone()) drawPage(k, cur); } });
  // ?core=1: the collage's blurred shadows as bitmaps (blur-sprites.js). Each world re-make above re-rasters the
  // visible collage at the camera's zoom, and a CSS blur's cost grows with that zoom; a bitmap of the blur does not.
  if (!/[?&]core=0(&|$)/.test(location.search)) { initBlurSprites(world); initTaglineHalo(world); }
  measure();
  // Pre-warm the pages. A hidden page (content-visibility: hidden, drawPage) has never been styled or laid out, so
  // the first time a flight or scroll opens it, that frame did it all at once: ~90 ms for the Contact page on a fast
  // laptop (measured), several times that on a slow phone, right at the start of the zoom. content-visibility:
  // hidden keeps a subtree's rendering state once it has one, so each page is shown for one forced style + layout
  // while the browser is idle (one page per idle slot, never while the camera moves) and hidden again before any
  // paint: nothing is drawn, and the zoom later only paints.
  (function prewarm() {
    var todo = ORDER.slice();
    // Pre-painting loads each page's images early, so not with Data Saver on.
    var paint = !(navigator.connection && navigator.connection.saveData) && !/[?&]warm=0/.test(location.search);
    var idle = window.requestIdleCallback || function (fn) { return setTimeout(fn, 200); };
    var sheet = paint; // then the transitions' own kinds of draws (gpu-warm.js), once all pages are done
    // ?warmlog=1: a log of the warm-up (start / done / abort per page and for the sheet), for measuring only.
    var WL = /[?&]warmlog=1/.test(location.search) ? (window.__warmLog = []) : null;
    var log = function (m) { if (WL) WL.push([Math.round(performance.now()), m]); };
    // ?wni=0 turns off: the GPU warm-up sheet waits until there has been no input for WNI_MS. Its program compiles
    // freeze the screen for a moment; with nobody pointing, scrolling or typing, nobody sees it.
    var WNI = !/[?&]wni=0(&|$)/.test(location.search), WNI_MS = 1500, lastIn = -1e9;
    var WPI = !/[?&]wpi=0(&|$)/.test(location.search);
    // ?wgn=1: the gentle early warm-up. The same one-page-at-a-time loop, but it starts at the load event (not 1.5 s
    // later), goes on to the next page on the next frame (not after 400 ms + an idle slot) and does not wait for a rest
    // in the input; it still yields to the camera (skipped while it moves, aborted by any camera frame, retried soon).
    // Opt-in: fresh-profile A/B, 4 pairs, scrolling from 1 s: total freeze time in 1-5 s 1.75/2.23/2.18/2.35 s off vs
    // 2.55/1.77/2.58/2.53 s on (not lower: a visitor scrolling at once aborts the warm-ups anyway), and the background's
    // first WebGL draw 2.9-3.3 s off vs 2.9-4.7 s on (later).
    var WGN = /[?&]wgn=1(&|$)/.test(location.search);
    var soon = function (ms) { if (WGN) setTimeout(function () { requestAnimationFrame(next); }, Math.min(ms, 100)); else setTimeout(function () { idle(next, { timeout: 3000 }); }, ms); };
    if (WNI || WPI) ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart'].forEach(function (ev) {
      window.addEventListener(ev, function () { lastIn = performance.now(); }, { passive: true, capture: true });
    });
    function next() {
      if (isPhone()) return;
      if (fl || wc.on) { soon(500); return; }
      if (!todo.length) {
        if (!sheet) return;
        if (WNI && !WGN && performance.now() - lastIn < WNI_MS) { setTimeout(function () { idle(next, { timeout: 3000 }); }, WNI_MS - (performance.now() - lastIn) + 50); return; }
        sheet = false;
        log('sheet start');
        var stop = warmTransitions(function () { warmUndo = null; log('sheet done'); });
        warmUndo = function () { warmUndo = null; stop(); sheet = true; log('sheet abort'); soon(1000); };
        return;
      }
      // ?wpi=0 turns off: a page warm-up also waits for WNI_MS without input. It used to start in any short rest of the
      // camera (a pause between wheel flicks), copy the whole page (~285 elements, 30 images) and be aborted by the next
      // flick: counted 3 copies inside 6 s of fast scrolling. The copy and its image loads land on the scroll's frames.
      if (WPI && !WGN && performance.now() - lastIn < WNI_MS) { setTimeout(function () { idle(next, { timeout: 3000 }); }, WNI_MS - (performance.now() - lastIn) + 50); return; }
      var k = todo.shift(), pg = pages[k];
      if (!pg) { idle(next, { timeout: 3000 }); return; }
      if (pg.style.contentVisibility === 'hidden') {
        pg.style.contentVisibility = 'visible';
        void pg.offsetHeight; // style + layout now, while idle
        pg.style.contentVisibility = 'hidden';
      }
      if (!paint) { idle(next, { timeout: 3000 }); return; }
      // Then a copy of it is drawn invisibly at full size (gpu-warm.js): the GPU compiles the drawing programs this
      // page needs (its rounded cards, gradients, images, blend modes, filters) now, not in the middle of the first
      // flight to it, where they cost 0.3-1.3 s of stalls (Projects, Places). Any camera frame aborts it (tick), and
      // the page is tried again later.
      log(k + ' start');
      var stop = warmPage(pg, function () {
        warmUndo = null; log(k + ' done');
        soon(400); // let the compiles finish off-thread
      });
      warmUndo = function () { warmUndo = null; stop(); todo.unshift(k); log(k + ' abort'); soon(1000); };
    }
    function start() { if (WGN) requestAnimationFrame(next); else idle(next, { timeout: 3000 }); }
    // ?wew=1 turns on: the early warm-up. Measured on the user's own Edge (in-page freeze log): every freeze of a visit
    // fell in the first ~3.5 s, while scrolling, with no long script in any of them (GPU work: the first draw of each
    // kind of content compiles its GPU program). The polite warm-up below only starts 1.5 s after load and waits for a
    // rest, so a visitor who scrolls at once meets those first draws mid-scroll. Instead, two frames after the page is
    // first drawn, every page is drawn once invisibly together (one box, gpu-warm.js warmPages), then the transitions'
    // sheet: the compiles land before the first scroll. Not aborted by the camera: aborting would only move them back
    // into the scroll. Then the usual loop has nothing left but pages that failed.
    // Opt-in (?wew=1): measured on fresh profiles (first visit), 3 pairs, first 1-4.5 s while scrolling: fewer freezes
    // (8/8/5 -> 5/3/4) but longer in total (2.3-2.7 s -> 3.0-4.4 s: all pages at once is one 2.5-3.5 s burst of GPU work),
    // and the animated background started ~3.5 s later (first WebGL draw 3.8/3.8/6.7 s -> 7.4/none/7.7 s).
    var WEW = paint && /[?&]wew=1(&|$)/.test(location.search);
    if (WEW && !isPhone()) {
      requestAnimationFrame(function () { requestAnimationFrame(function () {
        var pgs = todo.map(function (k) { return pages[k]; }).filter(Boolean);
        pgs.forEach(function (pg) { if (pg.style.contentVisibility === 'hidden') { pg.style.contentVisibility = 'visible'; void pg.offsetHeight; pg.style.contentVisibility = 'hidden'; } });
        todo = []; log('early start');
        warmPages(pgs, function () {
          log('early pages done'); sheet = false;
          warmTransitions(function () { log('early sheet done'); });
        });
      }); });
      return;
    }
    var D0 = WGN ? 0 : 1500;
    if (document.readyState === 'complete') setTimeout(start, D0); else window.addEventListener('load', function () { setTimeout(start, D0); }, { once: true });
  })();
  // The Looks picker (scripts/looks.ts) switches the transition and the smoothing live. A new transition is
  // redrawn at once for where the camera is (a flight in progress just carries on with it).
  window.addEventListener('looks:change', function (e) {
    var d = e.detail || {};
    if (d.key === 'smooth') setSmooth(d.value);
    if (d.key !== 'tx' && d.key !== 'gb' && d.key !== 'doodle') return;
    // ?gb= / ?doodle= pick the guestbook's object builder and its doodle: set the current transition up again (it reads the URL).
    var txq = /[?&]tx=([\w+, -]+)/.exec(location.search);
    TX.set(d.key === 'tx' ? d.value || '' : txq ? decodeURIComponent(txq[1]) : '');
    if (isPhone() || !cur) return;
    if (fl) { kick(); return; }
    bl = null;
    if (sp === null) sp = scrollP();
    applyCam(camAtP(sp));
  });
  if (initial) {
    if (isPhone()) {
      var sec = document.getElementById('sec-' + initial);
      if (sec) sec.scrollIntoView();
      // a11y: start keyboard and screen-reader focus at the section the link named, not the top of the page (2.4.3)
      var sh = sec && sec.querySelector('h2');
      if (sh) { if (!sh.hasAttribute('tabindex')) sh.setAttribute('tabindex', '-1'); sh.focus({ preventScroll: true }); }
    } else {
      jumpScroll(ORDER.indexOf(initial) + 0.5);
    }
  }
}
