// Numeric alignment check for the "object" piece-to-page transitions (src/scripts/zoom-tx-object.js).
// Screenshots miss sub-pixel drift and one-frame jumps, so this measures them. For each of the 7 pieces it scrolls
// through the zoom-in (entry) and zoom-out (exit) in small steps and, at every step:
//   drift  - puts zero-size probes at the corners of every transition layer (they report the real on-screen point
//            through every transform, matrix3d included) and compares them with the corners of the artwork the
//            layer is meant to cover, computed independently: the Tamagotchi's OLED recess projected through the
//            matrix the 3D model last drew with, the book art's page quads (natural px, mapped through the art's
//            own box), the photo stack's cover / the album's polaroid window, the map's folded packet, the plaque,
//            the note, the stamp.
//   jump   - follows each layer's corners in the piece's own frame (screen px, relative to the panel) and flags a
//            step whose movement differs from the previous step's by more than 2 px (a second difference, so steady
//            fast motion is fine but anything that suddenly snaps, resizes or appears offset is caught).
// Prints a table per screen size; exits 1 on any drift > 1 px or any jump > 2 px.
// Needs the dev server (npm run dev -- --port 4322) and agent-browser on PATH. No npm dependencies.
//   node scripts/check-tx-align.mjs [--url http://localhost:4322/collage-site/] [--sizes 1440x900,1920x1080]
//                                   [--pieces projects,writing] [--session txalign]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const URL0 = arg('--url', 'http://localhost:4322/collage-site/');
const SIZES = arg('--sizes', '1440x900,1920x1080').split(',').map((s) => s.split('x').map(Number));
const SESSION = arg('--session', 'txalign');
const PIECES = arg('--pieces', 'projects,timeline,photos,writing,map,guestbook,contact').split(',');
const DRIFT = 1, JUMP = 2;

// The measured constants live in the transition code; read them from there so the check never goes stale.
const src = readFileSync(new URL('../src/scripts/zoom-tx-object.js', import.meta.url), 'utf8');
const grab = (re) => { const m = re.exec(src); if (!m) throw new Error('constant not found: ' + re); return m[1]; };
const consts = {
  RECESS: Function('return ' + grab(/var RECESS = (\{[^}]*\})/))(),
  BOOK_R: JSON.parse(grab(/var BOOK_R = (\[\[.*?\]\]);/)),
  BOOK_L: JSON.parse(grab(/var BOOK_L = (\[\[.*?\]\]);/)),
};

// On Windows agent-browser is an npm .cmd shim, which Node only runs through a shell (every argument here is shell-safe).
const ab = (...a) => execFileSync('agent-browser', ['--session', SESSION, ...a], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 600000, shell: process.platform === 'win32' }).trim();
// Scripts go in on stdin (a Windows command line is capped at 8 kB).
const evalJs = (js) => {
  const out = execFileSync('agent-browser', ['--session', SESSION, 'eval', '--stdin'], { input: js, encoding: 'utf8', maxBuffer: 64 << 20, timeout: 600000, shell: process.platform === 'win32' }).trim();
  try { return JSON.parse(JSON.parse(out)); } catch { try { return JSON.parse(out); } catch { throw new Error('eval: ' + out.slice(0, 500)); } }
};

// Runs in the page: one piece, one direction. Returns per-layer max drift / jump.
const PAGE = (C, key, dir) => `(async () => {
  const C = ${JSON.stringify(C)}, KEY = ${JSON.stringify(key)}, DIR = ${JSON.stringify(dir)};
  const ORDER = ['projects', 'timeline', 'photos', 'writing', 'map', 'guestbook', 'contact'];
  const Z0 = 0.3, Z1 = 0.985; // the object variant's op window over the zoom (zoom-tx.js VARIANTS.object.z)
  const raf = () => new Promise((r) => requestAnimationFrame(() => r()));
  const ss = (t) => t * t * (3 - 2 * t), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const track = document.getElementById('zm-track'), H = innerHeight;
  const top0 = scrollY + track.getBoundingClientRect().top;
  const i = ORDER.indexOf(KEY);
  const zp = document.querySelector('#zm-world [data-jump="' + KEY + '"]'), panel = zp.querySelector('.zpanel');
  const pg = panel.querySelector('[data-page]'), zs = pg.querySelector('.zs');
  // Screen point of local (x, y) in el, through every transform: a zero-size probe.
  const probes = new Map();
  function pt(el, x, y) {
    let p = probes.get(el); if (!p) { p = []; probes.set(el, p); }
    let d = p.pop();
    if (!d) { d = document.createElement('i'); d.style.cssText = 'position:absolute;width:0;height:0;margin:0;padding:0;border:0;pointer-events:none;display:block'; d.setAttribute('aria-hidden', 'true'); }
    d.style.left = x + 'px'; d.style.top = y + 'px';
    el.appendChild(d);
    const r = d.getBoundingClientRect();
    d.remove(); p.push(d);
    return [r.left, r.top];
  }
  const corners = (el, w, h) => [pt(el, 0, 0), pt(el, w, 0), pt(el, w, h), pt(el, 0, h)];
  // Drawn at all: displayed, visible, and not faded out (effective opacity up to the page). Invisible layers cannot
  // be seen to drift or jump (a page waiting under the LCD's ink, a sheet still folded away).
  const shown = (el) => {
    if (!el || !el.isConnected || el.offsetParent === null) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    let o = 1;
    for (let n = el; n && n !== panel.parentElement; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
    return o > 0.02;
  };
  // Affine map from an untransformed box's local px to the screen (three probes).
  // (An <img> cannot hold probes: it is measured from its offset parent, which works as it has no transform of its own.)
  function affine(el) {
    const host = el.tagName === 'IMG' ? el.offsetParent : el, dx = host === el ? 0 : el.offsetLeft, dy = host === el ? 0 : el.offsetTop;
    const o = pt(host, dx, dy), a = pt(host, dx + 100, dy), b = pt(host, dx, dy + 100);
    return (x, y) => [o[0] + (a[0] - o[0]) * x / 100 + (b[0] - o[0]) * y / 100, o[1] + (a[1] - o[1]) * x / 100 + (b[1] - o[1]) * y / 100];
  }
  const hgt = (el) => parseFloat(getComputedStyle(el).height) || el.offsetHeight; // offsetHeight rounds (37.5 -> 38)
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const seg = (op, a, b) => ss(clamp((op - a) / (b - a), 0, 1));

  // Layers and their targets, per piece. Each: { name, el, size() -> [w, h], target(op) -> 4 screen pts | null }.
  function layers(op, W, Hh, k) {
    const L = [], Hp = hgt(panel) / k;
    const pan = affine(panel), pw = panel.offsetWidth, ph = hgt(panel), panRect = [pan(0, 0), pan(pw, 0), pan(pw, ph), pan(0, ph)];
    const q = (sel) => pg.querySelector(sel);
    if (KEY === 'projects') {
      const slot = document.querySelector('#zm-world .m3d--world[data-morph="projects"]'), P = slot && slot.__screen;
      const glass = panel.querySelector(':scope > .tx-glass');
      if (P && glass) {
        const sa = affine(slot), R = C.RECESS;
        const proj = (u, v, lz) => {
          const m = P.m, lx = u * P.w / 2, ly = v * P.h / 2;
          const cx = m[0] * lx + m[4] * ly + m[8] * lz + m[12], cy = m[1] * lx + m[5] * ly + m[9] * lz + m[13], cw = m[3] * lx + m[7] * ly + m[11] * lz + m[15];
          return sa((cx / cw + 1) / 2 * P.cw, (1 - cy / cw) / 2 * P.ch);
        };
        L.push({ name: 'glass', el: glass, size: [100, 100], target: () => [proj(-R.l, R.t, R.z), proj(R.r, R.t, R.z), proj(R.r, -R.b, R.z), proj(-R.l, -R.b, R.z)] });
        const pv = (P.w / 1.6) / P.h;
        L.push({ name: 'page', el: zs, size: [W, Hh], target: (o) => o <= 0.5 ? [proj(-1, pv, 0), proj(1, pv, 0), proj(1, -pv, 0), proj(-1, -pv, 0)] : null });
      }
    } else if (KEY === 'timeline') {
      const engr = panel.querySelector('.trophy-engr'), ea = affine(engr), ew = engr.offsetWidth, eh = hgt(engr);
      const plate = () => [ea(0, 0), ea(ew, 0), ea(ew, eh), ea(0, eh)];
      L.push({ name: 'sheen', el: q('.plaque-sheen'), size: [W, Hp], target: plate });
      // The page's sheet (top Hp px of the page: a shorter page is extended to it, a taller one clipped to it).
      L.push({ name: 'page', el: zs, size: [W, Hp], target: (o) => o < 0.85 ? plate() : null });
    } else if (KEY === 'photos') {
      const cover = panel.querySelector('[data-cover]'), fly = q('.tx-fly');
      const win = Array.from(zs.querySelectorAll('.pol')).map((p) => p.querySelector('.pol-win')).find((w) => w && w.style.visibility === 'hidden');
      L.push({ name: 'photo', el: fly, size: null, target: (o) => {
        if (o <= 0.12) { const a = affine(cover); return [a(0, 0), a(cover.offsetWidth, 0), a(cover.offsetWidth, hgt(cover)), a(0, hgt(cover))]; }
        if (o >= 0.84 && win) { const ps = win.style.position; win.style.position = 'relative'; const c = corners(win, win.offsetWidth, hgt(win)); win.style.position = ps; return c; }
        return null;
      } });
      L.push({ name: 'page', el: zs, size: [W, Hh], target: null });
    } else if (KEY === 'writing') {
      const art = zp.querySelector('img.sticker-art'), aa = affine(art);
      const sx = art.offsetWidth / art.naturalWidth, sy = art.offsetHeight / art.naturalHeight;
      const R = C.BOOK_R.map((p) => aa(p[0] * sx, p[1] * sy)), Lq = C.BOOK_L.map((p) => aa(p[0] * sx, p[1] * sy));
      const leaf = q('.tx-leaf');
      L.push({ name: 'leaf', el: leaf, size: [W / 2, Hh], target: (o) => o <= 0.05 ? R : (o >= 0.6 && o <= 0.62 ? [Lq[1], Lq[0], Lq[3], Lq[2]] : null) });
      // The page's right half: its box (W/2, 0)-(W, H) on the right page while the spread is still the art's.
      L.push({ name: 'page-R', el: zs, size: [W, Hh], half: true, target: (o) => o < 0.62 ? R : null });
    } else if (KEY === 'map') {
      const cover = panel.querySelector('[data-cover]'), ca = affine(cover);
      L.push({ name: 'packet', el: q('.tx-foot'), size: null, target: (o) => o <= 0.03 ? [ca(0, 0), ca(cover.offsetWidth, 0), ca(cover.offsetWidth, hgt(cover)), ca(0, hgt(cover))] : (o >= 0.9 ? panRect : null) });
      L.push({ name: 'page', el: zs, size: [W, Hp], target: (o) => o >= 0.9 ? panRect : null });
    } else if (KEY === 'guestbook') {
      L.push({ name: 'note', el: q('.tx-skin'), size: [W, Hp], target: () => panRect });
      L.push({ name: 'page', el: zs, size: [W, Hp], target: () => panRect });
    } else if (KEY === 'contact') {
      L.push({ name: 'envelope', el: q('.tx-rig-flat'), size: [W, Hp], target: (o) => o < 0.6 ? panRect : null });
      L.push({ name: 'page', el: zs, size: [W, Hh], target: null });
    }
    return L;
  }

  // Scroll positions: the zoom-in (u 0.08..0.36) or the zoom-out (u 0.64..0.92) of segment i, in small steps.
  // One scroll pixel per step (fractional steps would round to repeated positions and read as stalls).
  const ys = [], ya = Math.round(top0 + (i + (DIR === 'entry' ? 0.08 : 0.64)) * H * 1.6), yb = Math.round(top0 + (i + (DIR === 'entry' ? 0.36 : 0.92)) * H * 1.6);
  for (let y = ya; y <= yb; y++) ys.push(y);
  const res = {}, hist = {};
  let frames = 0, opMin = 1, opMax = 0;
  for (const y of ys) {
    scrollTo({ top: y, behavior: 'instant' });
    // Wait until the camera has drawn this scroll position (a skipped frame would read as a stall, then a jump).
    const want = (scrollY - top0) / (H * 1.6);
    for (let n = 0; n < 12; n++) { await raf(); const c = window.__zoomCam; if (c && Math.abs(c.p - want) < 1e-6) break; }
    await raf();
    // The page's progress as the camera has it (its zoom, log scale, is published as prog).
    const cam = window.__zoomCam, z = cam && cam.key === KEY ? cam.prog : 0;
    const op = clamp((z - Z0) / (Z1 - Z0), 0, 1);
    if (op <= 0 || op >= 1 || !pg.classList.contains('tx-obj-on')) { for (const k in hist) hist[k] = null; continue; }
    frames++; opMin = Math.min(opMin, op); opMax = Math.max(opMax, op);
    const W = pg.offsetWidth, Hh = pg.offsetHeight, k = panel.offsetWidth / W;
    const pan = affine(panel), s = Math.hypot(pan(100, 0)[0] - pan(0, 0)[0], pan(100, 0)[1] - pan(0, 0)[1]) / 100;
    const inv = (p) => { // screen -> panel-local px (the jump is then scaled back to screen px at this zoom)
      const o = pan(0, 0), a = pan(1, 0), b = pan(0, 1);
      const ax = a[0] - o[0], ay = a[1] - o[1], bx = b[0] - o[0], by = b[1] - o[1], d = ax * by - ay * bx;
      const x = ((p[0] - o[0]) * by - (p[1] - o[1]) * bx) / d, y = (ax * (p[1] - o[1]) - ay * (p[0] - o[0])) / d;
      return [x, y];
    };
    for (const l of layers(op, W, Hh, k)) {
      const r = res[l.name] || (res[l.name] = { drift: 0, driftOp: null, checked: 0, jump: 0, jumpOp: null, jumpStep: 0 });
      if (!shown(l.el)) { hist[l.name] = null; continue; }
      const sz = l.size || [l.el.offsetWidth, hgt(l.el)];
      const c = l.half ? [pt(l.el, sz[0] / 2, 0), pt(l.el, sz[0], 0), pt(l.el, sz[0], sz[1]), pt(l.el, sz[0] / 2, sz[1])] : corners(l.el, sz[0], sz[1]);
      const tg = l.target && l.target(op);
      if (tg) {
        r.checked++;
        const d = Math.max(...c.map((p, j) => dist(p, tg[j])));
        if (d > r.drift) { r.drift = d; r.driftOp = op; }
      }
      // Jumps: second difference of the corners in the piece's frame.
      const loc = c.map(inv), h = hist[l.name];
      if (h && h.prev) {
        const j = s * Math.max(...loc.map((p, n) => Math.hypot(p[0] - 2 * h.cur[n][0] + h.prev[n][0], p[1] - 2 * h.cur[n][1] + h.prev[n][1])));
        if (j > r.jump) { r.jump = j; r.jumpOp = op; r.jumpStep = s * Math.max(...loc.map((p, n) => Math.hypot(p[0] - h.cur[n][0], p[1] - h.cur[n][1]))); }
      }
      hist[l.name] = { prev: h ? h.cur : null, cur: loc };
    }
  }
  return JSON.stringify({ frames, opMin, opMax, res });
})()`;

// Start the session's browser daemon with no pipes attached: a daemon launched by a piped call inherits the pipe,
// and that call would then never return.
execFileSync('agent-browser', ['--session', SESSION, 'get', 'url'], { stdio: 'ignore', timeout: 120000, shell: process.platform === 'win32' });


// Each run takes a while (a frame or more per scroll pixel), longer than one eval call may block: it is started in
// the page and polled for. If the browser restarts or the page reloads under it, the page is opened again and the
// run repeated (once).
function openPage() {
  ab('open', URL0 + (URL0.includes('?') ? '&' : '?') + 'smooth=0');
  // Let the 3D model load and draw once (the Tamagotchi's screen matrix comes from its renders).
  evalJs(`new Promise((r) => { const t0 = Date.now(); (function w() { const s = document.querySelector('#zm-world .m3d--world[data-morph="projects"]'); if ((s && s.classList.contains('is-live')) || Date.now() - t0 > 20000) r('1'); else setTimeout(w, 200); })(); })`);
}
function runPiece(key, dir) {
  for (let attempt = 0; ; attempt++) {
    let r = null;
    try {
      evalJs(`window.__txOut = null; ${PAGE(consts, key, dir)}.then((r) => { window.__txOut = r; }, (e) => { window.__txOut = JSON.stringify({ error: String(e && e.stack || e) }); }); '1'`);
      for (let n = 0; n < 900 && !r; n++) {
        execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},1000)']);
        const o = evalJs(`document.getElementById('zm-track') ? (window.__txOut || "null") : JSON.stringify({ lost: 1 })`);
        r = typeof o === 'string' ? JSON.parse(o) : o;
      }
    } catch (e) { r = { lost: 1, error: String(e.message || e).slice(0, 300) }; }
    if (r && !r.lost && !r.error) return r;
    if (attempt >= 1 || !(r && r.lost)) throw new Error(`${key} ${dir}: ` + (r ? r.error || 'page lost' : 'timed out'));
    console.log(`(${key} ${dir}: page was lost, reopening and running it again)`);
    openPage();
  }
}

let bad = 0;
const fmt = (n, w = 7) => (n == null ? '-' : n.toFixed(2)).padStart(w);
for (const [w, h] of SIZES) {
  ab('set', 'viewport', String(w), String(h));
  openPage();
  console.log(`\n${w}x${h}`);
  console.log('piece      dir    layer      checked  drift px  (at op)  jump px  (at op)  (step px)  status');
  for (const key of PIECES) {
    for (const dir of ['entry', 'exit']) {
      const r = runPiece(key, dir);
      for (const [name, v] of Object.entries(r.res)) {
        const fail = v.drift > DRIFT || v.jump > JUMP;
        if (fail) bad++;
        console.log(`${key.padEnd(10)} ${dir.padEnd(6)} ${name.padEnd(10)} ${String(v.checked).padStart(7)} ${fmt(v.drift, 9)} ${fmt(v.driftOp, 8)} ${fmt(v.jump, 8)} ${fmt(v.jumpOp, 8)} ${fmt(v.jumpStep, 10)}  ${fail ? 'FAIL' : 'ok'}`);
      }
      if (!Object.keys(r.res).length) { bad++; console.log(`${key.padEnd(10)} ${dir.padEnd(6)} (no layers measured, ${r.frames} frames)  FAIL`); }
    }
  }
  const errs = ab('errors');
  if (errs && !/no errors|^\s*$/i.test(errs)) { console.log('page errors:\n' + errs); bad++; }
}
console.log(bad ? `\n${bad} failing row(s): drift must be <= ${DRIFT} px and jumps <= ${JUMP} px.` : '\nall aligned');
process.exit(bad ? 1 : 0);
