// The live globe in the grape disc: a rotating lat/long wireframe drawn with a perspective projection
// on a plain 2D canvas. Same geometry, tilt, spin and camera as the old React Three Fiber version, at
// ~3 KB instead of ~300 KB gzipped (three + React). Desktop only, loaded after the page is idle.
import { worldRect, onScreen, zoomDpr, prefersStatic, whenIdle } from './slot-view.js';
import { readTheme, onTheme } from './theme-vars';

// Line and marker colours: the theme's deco and accent (scripts/theme.ts), read at start and on a switch.
let GRAPE_LITE = '', LIME = '';
const useColors = (c) => { GRAPE_LITE = c.deco; LIME = c.accent; };
const SIZE = 294; // CSS px of the slot
const CAM_Z = 3.05, FOV = 40; // the old three.js camera
const TILT_X = 0.35, TILT_Z = -0.18; // group rotation [0.35, 0, -0.18] (Euler XYZ)
const SPIN = 0.18; // rad/s around Y
// A slow spin (~35 s a turn, under a pixel per frame at the rim): 20 fps is plenty, and 20 divides 60, so frames land
// on every third vsync (an even cadence; the old 24 fps alternated 2 and 3). Each frame is woken by a timer LEAD_MS
// early and counts as due SLACK_MS early, so no animation frame runs between spin frames.
const FRAME_MS = 1000 / 20, LEAD_MS = 14, SLACK_MS = 9;
const SLEEP_MS = 20000; // no input this long: stop spinning (idle tab costs ~0); any input wakes it
const REST_MS = 160; // the zoom camera counts as moving until this long after its last frame
// Backing store at most 2x the device pixel ratio: thin lines stay crisp enough when zoomed in, and a redraw is
// a ~600px canvas instead of up to 2048px (that redraw took 0.1-0.5 s on a slow CPU).
const MAX_DPR = 2;

function loops() {
  const seg = 96, out = [];
  const ring = (fn) => { const pts = []; for (let i = 0; i <= seg; i++) pts.push(fn((i / seg) * Math.PI * 2)); return pts; };
  for (let lat = -60; lat <= 60; lat += 30) {
    const phi = (lat * Math.PI) / 180, r = Math.cos(phi), y = Math.sin(phi);
    out.push(ring((t) => [r * Math.cos(t), y, r * Math.sin(t)]));
  }
  for (let lon = 0; lon < 180; lon += 30) {
    const th = (lon * Math.PI) / 180;
    out.push(ring((t) => [Math.cos(t) * Math.cos(th), Math.sin(t), Math.cos(t) * Math.sin(th)]));
  }
  return out;
}
const LOOPS = loops();
const MARKER = (() => { const p = (40 * Math.PI) / 180, t = (-50 * Math.PI) / 180; return [Math.cos(p) * Math.cos(t), Math.sin(p), Math.cos(p) * Math.sin(t)]; })();

// p' = Rx(TILT_X) * Rz(TILT_Z) * Ry(spin) * p   (three's XYZ Euler on the outer group, spin on the inner one)
const CZ = Math.cos(TILT_Z), SZ = Math.sin(TILT_Z), CX = Math.cos(TILT_X), SX = Math.sin(TILT_X);
function xform(p, cy, sy) {
  let [x, y, z] = p;
  [x, z] = [x * cy + z * sy, -x * sy + z * cy];
  [x, y] = [x * CZ - y * SZ, x * SZ + y * CZ];
  [y, z] = [y * CX - z * SX, y * SX + z * CX];
  return [x, y, z];
}

function mount(slot) {
  const host = slot.closest('.globe-disc');
  const canvas = document.createElement('canvas');
  canvas.style.cssText = `display:block;width:${SIZE}px;height:${SIZE}px;pointer-events:none`;
  slot.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const focal = SIZE / 2 / Math.tan(((FOV / 2) * Math.PI) / 180);

  let wr = worldRect(slot), dpr = 0, visible = false, angle = 0, last = 0, raf = 0, timer = 0, camAt = 0, restTimer = 0;

  function draw() {
    const cy = Math.cos(angle), sy = Math.sin(angle), c = SIZE / 2;
    const proj = (p) => { const q = xform(p, cy, sy), k = focal / (CAM_Z - q[2]); return [c + q[0] * k, c - q[1] * k, k]; };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.strokeStyle = GRAPE_LITE;
    ctx.lineWidth = 1.1;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const loop of LOOPS) loop.forEach((p, i) => { const [x, y] = proj(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    // Silhouette ring facing the camera (unit circle at z=0), like the CSS fallback's outline.
    const R = focal / CAM_Z;
    ctx.moveTo(c + R, c);
    ctx.arc(c, c, R, 0, Math.PI * 2);
    ctx.stroke();
    const [mx, my, mk] = proj(MARKER);
    ctx.fillStyle = LIME;
    ctx.beginPath();
    ctx.arc(mx, my, 0.07 * mk, 0, Math.PI * 2);
    ctx.fill();
  }

  // Spin at FRAME_MS, and hold still while the camera moves (CSS scales the last frame), so scroll frames
  // never redraw or reallocate a canvas that can be thousands of pixels across when zoomed in. Between frames
  // (and while the camera moves) only a timer is pending, never an animation frame; asleep, hidden or
  // off-screen, nothing is.
  const stop = () => { if (raf) cancelAnimationFrame(raf); if (timer) clearTimeout(timer); raf = timer = 0; };
  function schedule(at) {
    if (raf || timer) return;
    timer = setTimeout(() => { timer = 0; if (!raf) raf = requestAnimationFrame(frame); }, Math.max(0, at - LEAD_MS - performance.now()));
  }
  function frame(t) {
    raf = 0;
    if (!visible || document.hidden) return;
    const n = performance.now();
    if (n - lastInput > SLEEP_MS) { last = 0; return; } // asleep until wake()
    if (n - camAt <= REST_MS) { schedule(camAt + REST_MS + 1 + LEAD_MS); return; } // the camera is moving
    if (!last || t - last >= FRAME_MS - SLACK_MS) {
      angle += Math.min((t - (last || t)) / 1000, 0.1) * SPIN;
      last = t;
      draw();
    }
    if (lite()) return;
    schedule(n + (last + FRAME_MS - t));
  }
  // Lite mode (Base.astro: a slow device, or zoom-camera.js measured late frames): the globe is drawn (sync) but holds still.
  const lite = () => document.documentElement.hasAttribute('data-lite');
  const go = () => { if (visible && !document.hidden && !raf && !timer && !(lite() && dpr)) raf = requestAnimationFrame(frame); };

  function sync(e) {
    const cam = window.__zoomCam;
    const vis = onScreen(wr, cam) && !(cam && cam.open);
    const d = Math.min(zoomDpr(cam, SIZE), (window.devicePixelRatio || 1) * MAX_DPR);
    if (e && e.type === 'zoomcam') {
      camAt = performance.now();
      clearTimeout(restTimer);
      restTimer = setTimeout(sync, REST_MS + 10);
    }
    // Resolution follows the zoom only at rest (or the first time), never mid-motion.
    if (d !== dpr && (!dpr || (vis && performance.now() - camAt > REST_MS))) {
      dpr = d;
      canvas.width = canvas.height = Math.round(SIZE * dpr);
      draw();
    }
    slot.style.visibility = vis ? 'visible' : 'hidden';
    host && host.classList.toggle('three-live', vis);
    if (vis && !visible) { visible = true; last = 0; go(); }
    else if (!vis && visible) { visible = false; stop(); }
  }

  window.addEventListener('zoomcam', sync);
  // A theme switch: redraw the current frame once (no rAF; a running spin carries on as before).
  onTheme(() => { if (dpr) draw(); });
  let lastInput = performance.now();
  const wake = () => { lastInput = performance.now(); go(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else { last = 0; go(); } });
  for (const ev of ['pointermove', 'pointerdown', 'wheel', 'scroll', 'keydown', 'touchstart']) window.addEventListener(ev, wake, { passive: true, capture: true });
  window.addEventListener('resize', () => { wr = worldRect(slot); sync(); });
  sync();
}

export function initGlobe() {
  if (prefersStatic()) return;
  useColors(readTheme());
  onTheme(useColors);
  whenIdle(() => document.querySelectorAll('[data-three-slot="globe"]').forEach(mount));
}
