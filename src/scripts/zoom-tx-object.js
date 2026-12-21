// The "object" transition (?tx=object, the default): each collage piece physically turns into its own page.
// One builder per section; each draw(op, W, H) is a pure function of the page's progress op (0..1) and the page's
// layout size W x H (the real viewport; the page is scaled to its .zpanel by the camera), so it scrubs with scroll,
// reverses on the way out and costs nothing while the camera rests. At op 0 and 1 every builder leaves no trace
// (no inline styles, its helper elements hidden), so the landed page is exactly the normal page: no layout shift.
//   projects  (Tamagotchi)  the camera pushes into the LCD; the screen blanks, a refresh line draws the page under a
//                           coarse pixel grid, and the grid refines away (glass and page are mapped onto the OLED the
//                           3D model drew, through the matrix model-stage.ts publishes)
//   map       (map scrap)   the scrap is a folded map: the bottom panel swings down, then the right half swings
//                           open (CSS 3D, crease shading), and the page is printed on the unfolded sheet
//   writing   (book)        the book's right-hand leaf turns over the spine; its back is the page's left half and the
//                           page's right half lies under it, so the open spread becomes the page
//   timeline  (trophy)      the trophy opens: a seam down its middle, the two halves part like doors (a slight swing,
//                           shaded inner edges) and slide out of view while the page behind them grows to fill it
//   photos    (photo stack) the top photo lifts and flies to its own polaroid in the album (shared element) while
//                           the rest of the stack fans out to their slots
//   guestbook (sticky note) the note peels off the pad from its corner (real fold geometry); the sheet under it is the page
//                           (?gb=sign, A/B: the note signs itself and drops into the guestbook wall as its first card)
//   contact   (stamp)       the stamp's face is an envelope: the flap opens, the letter slides out, the envelope
//                           drops away and the letter is the page
// Helper elements are made once per page (setup) and only shown mid-transition. Clones of the page (map, book)
// are refreshed whenever a transition starts from rest, so they always match what the real page shows.

import { plan as doodlePlan, STYLE as DOODLE_STYLE } from './gb-doodles.js';

var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
var ss = function (t) { return t * t * (3 - 2 * t); };
var seg = function (op, a, b) { return ss(clamp((op - a) / (b - a), 0, 1)); };
var r2 = function (n) { return Math.round(n * 100) / 100; };
var PI = Math.PI;
// ?txlite=1 (opt-in, read once): cheaper GPU variants of two builders, at a small cost in looks. timeline: each door
// is its own half-width box (no clip-path mask; the seam between them renders a little darker). contact: the
// envelope flap is drawn with two skewed boxes in a plain overflow clip (no SVG, no clip-path masks).
var LITE = typeof location !== 'undefined' && /[?&]txlite=1(&|$)/.test(location.search);
// ?core=2: the contact envelope's flap without a 3D rendering context (see envelope draw).
var CORE2 = typeof location !== 'undefined' && !/[?&]core=[01](&|$)/.test(location.search);
// ?nlr=0 turns off: builders read the layout they map onto (the art's box, the model slot's offset in the world) once
// per transition, not every frame. A draw runs inside the camera's frame after its style writes (the world's
// transform, the other pages), so each read there forced a full style + layout pass first: ~2-4 ms a frame through the
// Projects zoom (twice a frame: the camera's draw and the model's m3d:screen redraw), Blog and Accomplishments alike.
// What they read only moves on a resize or a CSS translate transition (a hover lift), which drop the cache.
var NLR = typeof location !== 'undefined' && !/[?&]nlr=0(&|$)/.test(location.search);
var geoEpoch = 0, lifts = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('transitionrun', function (e) { if (e.propertyName === 'translate') { lifts++; geoEpoch++; } }, true);
  ['transitionend', 'transitioncancel'].forEach(function (t) {
    document.addEventListener(t, function (e) { if (e.propertyName === 'translate') { lifts = Math.max(0, lifts - 1); geoEpoch++; } }, true);
  });
}
// The value of fn(), measured once per transition (objectTx drops x.geo when one starts) and kept while nothing moves it.
function geo(x, key, fn) {
  if (!NLR || lifts) return fn();
  if (!x.geo || x.geoEpoch !== geoEpoch) { x.geo = {}; x.geoEpoch = geoEpoch; }
  return key in x.geo ? x.geo[key] : (x.geo[key] = fn());
}

// Inline-style writes, skipped when unchanged; every element written is remembered so reset() can undo it.
// Writes are buffered for the frame and flush() applies only each property's last value, and only if it differs from
// what is on the element: objectTx sets the page's base clip and then a builder sets its own, and writing both every
// frame (two different calc() clip-paths) made Chrome repaint the whole page layer each frame even though the final
// clip never changed (writing: 16 repaints of .zs over a short scroll, 1 with a single write).
function Styler() {
  var touched = [], dirty = [];
  function set(el, prop, val) {
    if (!el) return;
    if (!el.__txo) { el.__txo = {}; touched.push(el); }
    var p = el.__txp;
    if (!p) { p = el.__txp = {}; dirty.push(el); }
    p[prop] = val;
  }
  function flush() {
    dirty.forEach(function (el) {
      var p = el.__txp, c = el.__txo;
      el.__txp = null;
      if (!p || !c) return;
      Object.keys(p).forEach(function (prop) {
        var val = p[prop];
        if (c[prop] === val) return;
        c[prop] = val;
        if (prop.charAt(0) === '-') el.style.setProperty(prop, val); else el.style[prop] = val;
      });
    });
    dirty = [];
  }
  function reset() {
    dirty.forEach(function (el) { el.__txp = null; });
    dirty = [];
    touched.forEach(function (el) {
      var c = el.__txo;
      if (c) Object.keys(c).forEach(function (p) { if (p.charAt(0) === '-') el.style.removeProperty(p); else el.style[p] = ''; });
      el.__txo = null;
    });
    touched = [];
  }
  return { set: set, flush: flush, reset: reset };
}

function div(cls, parent, before) {
  var d = document.createElement('div');
  d.className = 'tx-o ' + (cls || '');
  d.setAttribute('aria-hidden', 'true');
  if (parent) parent.insertBefore(d, before || null);
  return d;
}

// ?core=2 tried and dropped: the Map sheet's shadow (.tx-foot, 0 30px 80px + 0 8px 20px, on a box resized each frame)
// costs Map ~10-25 dropped frames vs fade. Replacing it with a pre-drawn bitmap (9-slice, then 4 moved quarter layers)
// measured no better than the CSS shadow in 3-round pairs, and the quarter seams showed, so it stays CSS.

// ?core=2: a static copy drawn flat. Leaflet places its panes and tiles with translate3d (each its own layer); in a
// copy on a turning 3D face those are a stack of extra layers. 2D translates draw the same pixels in the face itself.
function flat2d(root) {
  Array.prototype.forEach.call(root.querySelectorAll('[style*="translate3d"]'), function (n) {
    n.style.transform = n.style.transform.replace(/translate3d\(([^,]+),([^,]+),[^)]+\)/g, 'translate($1,$2)');
  });
}

// The Places map's tiles baked flat for the flight. Live, the map is ~12-24 tile images under a filter chain
// (.leaflet-tile-pane), re-rastered at each new camera scale on the folding panel (and the real page's half). Baked:
// one canvas under Leaflet's map pane (z 399 < 400) with the same pixels (bg, same filter string), drawn once; pins
// and the colour-blend layer (::after, which also tints the pins) stay live above it. Returns null (stay live) unless
// every tile is loaded and fully faded in.
function bakeMap(m) {
  var pane = m && m.querySelector('.leaflet-tile-pane');
  if (!pane) return null;
  var tiles = Array.prototype.slice.call(pane.querySelectorAll('img.leaflet-tile'));
  if (!tiles.length || tiles.some(function (t) { return !t.complete || !t.naturalWidth || getComputedStyle(t).opacity !== '1'; })) return null;
  var w = m.clientWidth, h = m.clientHeight, R = Math.max(1, window.devicePixelRatio || 1);
  if (!w || !h) return null;
  var cv = document.createElement('canvas');
  cv.width = Math.round(w * R); cv.height = Math.round(h * R);
  var ctx = cv.getContext("2d"), cs = getComputedStyle(m);
  ctx.fillStyle = cs.backgroundColor; ctx.fillRect(0, 0, cv.width, cv.height);
  var f = getComputedStyle(pane).filter;
  ctx.filter = f && f !== 'none' ? f : 'none';
  // Paint order: tile containers by z-index (Leaflet keeps the old zoom level's under the current one).
  var conts = Array.prototype.slice.call(pane.querySelectorAll('.leaflet-tile-container'));
  conts.sort(function (a, b) { return (parseInt(getComputedStyle(a).zIndex, 10) || 0) - (parseInt(getComputedStyle(b).zIndex, 10) || 0); });
  conts.forEach(function (c) {
    Array.prototype.forEach.call(c.querySelectorAll('img.leaflet-tile'), function (t) {
      var M = new DOMMatrix(), n = t;
      while (n && n !== m) {
        var tr = getComputedStyle(n).transform;
        var o = new DOMMatrix().translate(n.offsetLeft, n.offsetTop);
        if (tr && tr !== 'none') { var org = getComputedStyle(n).transformOrigin.split(' ').map(parseFloat); o = o.translate(org[0], org[1]).multiply(new DOMMatrix(tr)).translate(-org[0], -org[1]); }
        M = o.multiply(M); n = n.offsetParent === m || n.parentElement === m ? m : n.parentElement;
      }
      ctx.setTransform(new DOMMatrix().scale(R).multiply(M));
      ctx.drawImage(t, 0, 0, t.offsetWidth, t.offsetHeight);
    });
  });
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.filter = 'none';
  cv.className = 'tx-bake'; cv.setAttribute('aria-hidden', 'true');
  return cv;
}
// Put a baked copy (bk, or a copy of it) over map m: its live tiles and blend layer are hidden (.tx-baked) while it shows.
function showBake(m, bk) {
  if (!m || !bk) return null;
  var c = bk;
  if (bk.parentNode) { c = document.createElement('canvas'); c.width = bk.width; c.height = bk.height; c.className = 'tx-bake'; c.getContext('2d').drawImage(bk, 0, 0); }
  m.appendChild(c); m.classList.add('tx-baked');
  return c;
}
function hideBake(m) {
  if (!m) return;
  m.classList.remove('tx-baked');
  Array.prototype.forEach.call(m.querySelectorAll(':scope > canvas.tx-bake'), function (c) { c.remove(); });
}

// A static copy of something, made inert: no ids (no duplicates), no focus, canvases copied pixel for pixel.
export function inertClone(src) {
  var c = src.cloneNode(true);
  [c].concat(Array.prototype.slice.call(c.querySelectorAll('[id],[data-cover],[data-page],[data-places-map],[data-gb],[data-album]'))).forEach(function (n) {
    ['id', 'data-cover', 'data-page', 'data-places-map', 'data-gb', 'data-album'].forEach(function (a) { n.removeAttribute(a); });
  });
  c.setAttribute('aria-hidden', 'true');
  c.inert = true;
  c.style.opacity = ''; c.style.visibility = ''; c.style.clipPath = ''; c.style.transform = '';
  var oc = src.querySelectorAll('canvas'), cc = c.querySelectorAll('canvas');
  Array.prototype.forEach.call(cc, function (cv, i) { try { if (oc[i].width && oc[i].height) cv.getContext('2d').drawImage(oc[i], 0, 0); } catch (err) {} });
  return c;
}

// Where el really is inside ref (ref's local px), through every transform between them (a polaroid's tilt, say):
// zero-size probes at el's corners, read on screen and mapped back through ref's own screen box.
// Returns the centre, size and angle of el's box, or null if it is not laid out.
var QB = !/[?&]qb=0(&|$)/.test(location.search);
// opts.before: reads to do while the probes are still in (no extra layout pass for them).
function quadIn(el, ref, opts) {
  if (!el.offsetWidth) return null;
  var pos = el.style.position;
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  // ?qb=0: the old order. Each probe used to be inserted, read and removed in turn, so each of the six reads forced
  // its own style + layout pass (the DOM had just changed). Now all six go in, are read in one pass, then come out.
  // Zero-size absolute probes do not move each other, so the six points are the same.
  var w = el.offsetWidth, h = boxH(el), probes = [];
  function put(box, px, py) {
    var d = document.createElement('i');
    d.style.cssText = 'position:absolute;left:' + px + 'px;top:' + py + 'px;width:0;height:0;padding:0;margin:0;border:0';
    box.appendChild(d); probes.push(d); return d;
  }
  function read(d) { var r = d.getBoundingClientRect(); return [r.left, r.top]; }
  var c, o, a, b;
  if (QB) {
    var ds = [put(el, 0, 0), put(el, w, 0), put(el, 0, h), put(ref, 0, 0), put(ref, 100, 0), put(ref, 0, 100)];
    var pts = ds.map(read);
    c = pts.slice(0, 3); o = pts[3]; a = pts[4]; b = pts[5];
  } else {
    var one = function (box, px, py) { var d = put(box, px, py), r = read(d); d.remove(); return r; };
    c = [one(el, 0, 0), one(el, w, 0), one(el, 0, h)];
    o = one(ref, 0, 0); a = one(ref, 100, 0); b = one(ref, 0, 100);
  }
  if (opts && opts.before) opts.before();
  probes.forEach(function (d) { d.remove(); });
  el.style.position = pos;
  var ax = (a[0] - o[0]) / 100, ay = (a[1] - o[1]) / 100, bx = (b[0] - o[0]) / 100, by = (b[1] - o[1]) / 100, det = ax * by - ay * bx;
  var loc = c.map(function (p) { var dx = p[0] - o[0], dy = p[1] - o[1]; return [(dx * by - dy * bx) / det, (ax * dy - ay * dx) / det]; });
  var ux = loc[1][0] - loc[0][0], uy = loc[1][1] - loc[0][1], vx = loc[2][0] - loc[0][0], vy = loc[2][1] - loc[0][1];
  return { cx: loc[0][0] + (ux + vx) / 2, cy: loc[0][1] + (uy + vy) / 2, w: Math.hypot(ux, uy), h: Math.hypot(vx, vy), a: Math.atan2(uy, ux) * 180 / PI };
}

// Laid-out height without rounding (offsetHeight rounds: the Tamagotchi's panel is 37.5 px).
function boxH(el) { return parseFloat(getComputedStyle(el).height) || el.offsetHeight; }

// Offset of el inside the page (layout px, no transforms), or null if it is not laid out.
function offsetIn(el, pg) {
  var x = 0, y = 0, n = el;
  while (n && n !== pg) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
  if (n !== pg || !el.offsetWidth) return null;
  return { x: x, y: y, w: el.offsetWidth, h: el.offsetHeight };
}

// clip-path for .zs keeping only the page rect (x0,y0)-(x1,y1); .zs may be taller than one screen.
function clipRect(x0, y0, x1, y1) {
  return 'inset(' + r2(y0) + 'px calc(100% - ' + r2(x1) + 'px) calc(100% - ' + r2(y1) + 'px) ' + r2(x0) + 'px)';
}

// Shared per-page context: the page, its content, cover, panel and the panel's world size.
function context(pg, cover) {
  var panel = pg.parentElement;
  return { pg: pg, zs: pg.querySelector('.zs'), cover: cover, panel: panel, zp: panel.closest('[data-jump]') };
}

// ---------------------------------------------------------------- projects: the Tamagotchi's LCD boots into the page
// Nothing leaves the device and nothing is placed by eye: every layer is mapped onto the OLED the model actually drew.
// model-stage.ts publishes, with each render of the morphing model, the matrix from the screen mesh's plane to clip
// space (el.__screen). The glass (the blanked OLED) is that plane's dark recess and the page is printed on the
// screen itself (a 16:10 window across the OLED's width): both are CSS homographies onto the projected corners, so
// they turn, sway and grow with the drawn screen at every zoom. The camera pushes in until the page fills the view.
// Projective maps (3x3, row-major) for pinning flat layers onto drawn surfaces: unit square -> quad q = [tl, tr, br, bl].
function sq2q(q) {
  var x0 = q[0][0], y0 = q[0][1], x1 = q[1][0], y1 = q[1][1], x2 = q[2][0], y2 = q[2][1], x3 = q[3][0], y3 = q[3][1];
  var dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  var g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    var den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den; h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
function mul3(A, B) {
  var o = [];
  for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) o.push(A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]);
  return o;
}
function inv3(m) {
  var a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
  var A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, D = a * A + b * B + c * C;
  return [A / D, -(b * i - c * h) / D, (b * f - c * e) / D, B / D, (a * i - c * g) / D, -(a * f - c * d) / D, C / D, -(a * h - b * g) / D, (a * e - b * d) / D];
}
// The map taking the box (x0,y0)-(x0+w,y0+h) onto quad q.
function rect2q(x0, y0, w, h, q) { return mul3(sq2q(q), [1 / w, 0, -x0 / w, 0, 1 / h, -y0 / h, 0, 0, 1]); }
function css3(m) {
  // 10 significant digits: the perspective terms are ~1e-6, so rounding to fixed decimals made them jitter.
  var r6 = function (n) { return +(n / m[8]).toPrecision(10); };
  return 'matrix3d(' + [m[0], m[3], 0, m[6], m[1], m[4], 0, m[7], 0, 0, 1, 0, m[2], m[5], 0, m[8]].map(r6).join(',') + ')';
}
// matrix3d mapping the box (0,0)-(w0,h0) onto quad q (transform-origin 0 0).
function homography(w0, h0, q) { return css3(rect2q(0, 0, w0, h0, q)); }
// Offset of el inside the camera's world: its layout offset plus the CSS translate of every box on the way (a hover
// lift: the 3D slot moved its drawn model by it, and its layers have to move with it).
function worldOff(el) {
  var x = 0, y = 0, n = el;
  while (n && n.id !== 'zm-world') {
    x += n.offsetLeft; y += n.offsetTop;
    var tr = getComputedStyle(n).translate;
    if (tr && tr !== 'none') { var t = tr.split(' '); x += parseFloat(t[0]) || 0; y += parseFloat(t[1]) || 0; }
    n = n.offsetParent;
  }
  return { x: x, y: y };
}
// The screen's whole dark recess (the green screen face and its dark rim, out to the light bezel) in units of the
// lit screen texture's half size, measured on the rendered model square to the camera (1440x900): the texture
// sits a little low in it. The recess has square corners (the bezel's bevel lines run into them).
var RECESS = { l: 1.177, r: 1.177, t: 1.22, b: 1.126, z: 0.0012 };
function tama(x) {
  var slot = x.panel.closest('#zm-world');
  slot = slot && slot.querySelector('.m3d--world[data-morph="projects"]');
  var glass = div('tx-glass', x.panel, x.pg);
  var lcd = div('tx-lcd', x.pg);
  var grid = div('tx-lcdgrid', x.pg);
  var scan = div('tx-scan', x.pg);
  var last = null;
  // Panel-local position of a point (u, v) on the screen plane, in units of the screen's half size (-1..1 = edges).
  // lz: height above the screen plane (m). The glass sits at the recess's rim, so the recess walls a turned model
  // shows are under it too.
  function proj(P, off, u, v, lz) {
    var m = P.m, lx = u * P.w / 2, ly = v * P.h / 2;
    var cx = m[0] * lx + m[4] * ly + m[8] * lz + m[12], cy = m[1] * lx + m[5] * ly + m[9] * lz + m[13], cw = m[3] * lx + m[7] * ly + m[11] * lz + m[15];
    return [(cx / cw + 1) / 2 * P.cw + off.x, (1 - cy / cw) / 2 * P.ch + off.y];
  }
  function quad(P, off, l, r, t, b, k, lz) {
    return [[-l, t], [r, t], [r, -b], [-l, -b]].map(function (c) { var p = proj(P, off, c[0], c[1], lz || 0); return [p[0] / k, p[1] / k]; });
  }
  function offOf() { var so = worldOff(slot), po = worldOff(x.panel); return { x: so.x - po.x, y: so.y - po.y }; }
  function draw(S, op, W, H, k) {
    last = [S, op, W, H, k];
    var P = slot && slot.__screen;
    var on = String(r2(seg(op, 0, 0.12)));
    S.set(x.pg, 'opacity', on);
    S.set(glass, 'display', 'block'); S.set(glass, 'opacity', on);
    var M = 'none';
    if (P) {
      var off = geo(x, 'off', offOf);
      // Glass: the recess, in panel px (it is a child of the panel, behind the page).
      S.set(glass, 'transform', homography(100, 100, quad(P, off, RECESS.l, RECESS.r, RECESS.t, RECESS.b, 1, RECESS.z)));
      // Page: a 16:10 window across the OLED's width, centred, in page px (the page is scaled by k in the panel).
      // Once the model faces the camera this is the panel itself, so it eases into the identity with no jump.
      // The box mapped onto it is the panel's own (W x Hp page px, 16:10), not the screen's (W x H): on a screen
      // that is not 16:10 the screen's box squashed or stretched the page onto the window, and the LCD's ink (the
      // sheet) then hung below the recess onto the bezel (~50 px in a 1536x730 laptop browser window, ~90 px at 5:4).
      var Hp = x.Hp || H; // measured by objectTx before any write this frame (a read here would force a style pass)
      var pv = (P.w / 1.6) / P.h, q = quad(P, off, 1, 1, pv, pv, k), id = [[0, 0], [W, 0], [W, Hp], [0, Hp]], t = seg(op, 0.5, 0.98);
      q = q.map(function (p, i) { return [p[0] + (id[i][0] - p[0]) * t, p[1] + (id[i][1] - p[1]) * t]; });
      M = t >= 1 ? 'none' : homography(W, Hp, q);
    } else {
      // No model drawn yet (WebGL off or still loading): the static poster's screen, a little taller than the panel.
      var pw = NLR ? x.pw : x.panel.offsetWidth, ph = NLR ? x.ph : boxH(x.panel); // (x.pw / x.ph: the same reads, made at the start)
      S.set(glass, 'transform', 'translate(' + r2(-0.025 * pw) + 'px, ' + r2(-0.2 * ph) + 'px) scale(' + r2(1.055 * pw / 100 * 1000) / 1000 + ', ' + r2(1.27 * ph / 100 * 1000) / 1000 + ')');
    }
    [x.zs, lcd, grid, scan].forEach(function (e) { S.set(e, 'transformOrigin', '0 0'); S.set(e, 'transform', M); });
    // The page comes up as the screen's ink (the LCD covers it), so the OLED just blanks; then a refresh line
    // sweeps down drawing the page under a coarse pixel grid, and the grid refines away into the crisp UI.
    // The ink and the grid cover the sheet (x.Hs: the panel, opening out to a taller screen only at the very end),
    // exactly what the page shows through its clip; the screen's full height hung out of the panel.
    var Hs = x.Hs || H, sw = seg(op, 0.14, 0.62), y = sw * Hs;
    // (Each layer is dropped once it no longer shows: the ink once the refresh line has passed, the grid once faded.)
    S.set(lcd, 'display', sw < 1 ? 'block' : 'none'); S.set(lcd, 'width', W + 'px'); S.set(lcd, 'height', r2(Hs) + 'px');
    S.set(lcd, 'clipPath', sw > 0 ? 'inset(' + r2(y) + 'px 0 0 0)' : '');
    S.set(scan, 'display', sw > 0 && sw < 1 ? 'block' : 'none');
    S.set(scan, 'top', '0px'); S.set(scan, 'translate', '0 ' + r2(y - 0.01 * H) + 'px');
    S.set(scan, 'height', r2(0.02 * H) + 'px'); S.set(scan, 'width', W + 'px');
    // Pixel grid: the OLED's 96 columns at first, refining to fine pixels, then gone.
    var cs = 3 + (W / 96 - 3) * (1 - seg(op, 0.4, 0.95));
    var ga = r2(1 - seg(op, 0.7, 0.97));
    S.set(grid, 'display', ga > 0 ? 'block' : 'none'); S.set(grid, 'width', W + 'px'); S.set(grid, 'height', r2(Hs) + 'px');
    S.set(grid, 'backgroundSize', r2(cs) + 'px ' + r2(cs) + 'px');
    S.set(grid, 'opacity', String(ga));
  }
  // Every draw of the model (model-stage.ts draws it inside the camera's frame while it morphs, and on its own clock
  // for the sway at rest) publishes its screen: the layers follow it in that same frame.
  var mid = function () { return last && last[1] > 0 && last[1] < 1 && x.pg.classList.contains('tx-obj-on'); };
  function redraw() { draw.apply(null, last); last[0].flush(); }
  function onScreen(e) { if (e.detail === 'projects' && mid()) redraw(); }
  window.addEventListener('m3d:screen', onScreen);
  // The slot's hover lift eases (a CSS transition): follow it frame by frame while it runs.
  var lifting = false, anim = 0;
  function follow() { anim = 0; if (mid()) redraw(); if (lifting) anim = requestAnimationFrame(follow); }
  function liftOn(e) { if (e.propertyName === 'translate') { lifting = true; if (!anim) anim = requestAnimationFrame(follow); } }
  function liftOff(e) { if (e.propertyName === 'translate') { lifting = false; if (mid()) redraw(); } }
  if (slot) { slot.addEventListener('transitionrun', liftOn); slot.addEventListener('transitionend', liftOff); slot.addEventListener('transitioncancel', liftOff); }
  return {
    hide: [glass, lcd, grid, scan],
    read: function () { if (slot && slot.__screen) geo(x, 'off', offOf); },
    destroy: function () {
      window.removeEventListener('m3d:screen', onScreen);
      if (slot) { slot.removeEventListener('transitionrun', liftOn); slot.removeEventListener('transitionend', liftOff); slot.removeEventListener('transitioncancel', liftOff); }
      if (anim) cancelAnimationFrame(anim);
    },
    draw: draw,
  };
}

// ---------------------------------------------------------------- map: the folded map unfolds
function map(x) {
  var mc = x.cover && x.cover.querySelector('.mapcard');
  var rig = div('tx-rig', x.pg);
  var foot = div('tx-foot', rig);
  // The scrap's own edge: its stacked fold edges and drop shadow (the cover's box-shadow, read when the transition
  // starts). The packet starts with exactly that, so its first frame is the scrap pixel for pixel (the clone on the
  // folded panel cannot carry it: a face clips its content), and it hands over to the unfolding sheet's shadow.
  var edge = div('tx-foot', rig), edgeShadow = '';
  // Right half: back = the map print (the outside of the sheet), front = the page's right half (a clone).
  var B = div('tx-hinge', rig), Bf = div('tx-face', B), Bb = div('tx-face tx-print', B);
  // Bottom-left panel (folded up over the top-left at rest): back = the folded map as it lies on the desk (the
  // collage cover), front = the bottom half of the print.
  var A = div('tx-hinge tx-hx', rig), Af = div('tx-face', A), Ab = div('tx-face', A);
  var Afp = div('tx-print', Af), Bbp = div('tx-print', Bb);
  var Ash = div('tx-shade', Af), Abh = div('tx-shade', Ab), Bsh = div('tx-shade', Bf), Bbh = div('tx-shade', Bb);
  var crease = div('tx-crease', rig);
  // ?core=2: each shade is its own layer, so its per-frame opacity no longer repaints its face (and the full-page copy
  // with the Leaflet map on it, ~1.1 Mpx, every frame); the crease is two 3px lines (same gradients) in a box sized to
  // the fold instead of a full-sheet background resized (repainted, 2.3 Mpx) every frame.
  var creaseV = null, creaseH = null;
  if (CORE2) {
    [Ash, Abh, Bsh, Bbh].forEach(function (d) { d.style.willChange = 'opacity'; });
    crease.style.backgroundImage = 'none';
    creaseH = div('tx-crease-l', crease); creaseV = div('tx-crease-l', crease);
    creaseH.style.cssText = 'position:absolute;display:block;left:0;top:0;width:0;height:3px;background:linear-gradient(rgba(0,0,0,.28), rgba(255,255,255,.08))';
    creaseV.style.cssText = 'position:absolute;display:block;left:0;top:0;width:3px;height:0;background:linear-gradient(90deg, rgba(0,0,0,.28), rgba(255,255,255,.08))';
  }
  // The print: the scrap's own map image (theme-images.ts recolours it per theme, so it is read when used).
  function print() {
    var img = (mc && getComputedStyle(mc).backgroundImage) || 'none';
    [Afp, Bbp].forEach(function (p) { p.style.backgroundImage = 'linear-gradient(color-mix(in srgb, var(--accent) 16%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--accent) 16%, transparent) 1px, transparent 1px), ' + img; });
  }
  var coverBox = div('tx-coverbox', Ab), coverClone = null, snap = null, snapBox = div('tx-snapbox', Bf);
  // On by default (page clone reused while unchanged + baked tiles); ?mxb=0 / ?mxr=0 turn either off.
  var MXR = (/[?&]mxr=(\d)/.exec(location.search) || [0, '1'])[1], MXB = (/[?&]mxb=(\d)/.exec(location.search) || [0, '2'])[1], bk = null, bkSig = '', realSigB = '';
  if (MXB === '0') MXB = '';
  return {
    hide: [rig],
    hideCover: true,
    // Until the first fold lifts (op 0.03) the packet is the scrap itself: the real cover stays and the rig is not
    // drawn. Its clone, drawn through the folding panel's 3D transforms, is rastered differently (map lines and text
    // land a fraction of a pixel off), so a first frame drawn by the rig never matched the scrap pixel for pixel.
    hideCoverAt: 0.03,
    refreshAt: [0.6, 0.8],
    refresh: function () {
      edgeShadow = x.cover ? getComputedStyle(x.cover).boxShadow : '';
      var real = x.zs.querySelector('[data-places-map]');
      // Mid-flight refresh (op .6/.8) with the bake still up and the page unchanged since it went up: nothing to do.
      if (MXB === '2' && MXR === '1' && real && real.classList.contains('tx-baked') && x.zs.innerHTML === realSigB) { print(); return; }
      if (MXB) hideBake(real); // the page as it really is, before it is read or cloned
      var sig = (MXR === '1' || MXB) ? x.zs.innerHTML : '';
      // The flat bake of the live map, made again only when the page changed.
      if (MXB && sig !== bkSig) { bk = bakeMap(real); bkSig = bk ? sig : ''; }
      var keep = snap && (MXR === '2' || (MXR === '1' && sig === snap.__sig));
      if (!keep) {
        if (snap) snap.remove();
        snap = inertClone(x.zs); if (CORE2) flat2d(snap); snapBox.appendChild(snap);
        snap.__sig = sig;
        if (coverClone) { coverClone.remove(); coverClone = null; }
        if (!coverClone && x.cover) { coverClone = inertClone(x.cover); coverClone.style.left = '0'; coverClone.style.top = '0'; coverBox.appendChild(coverClone); }
      }
      print();
      if (MXB) {
        var sm = snap.querySelector('.places-map');
        if (sm && bk && bkSig === sig) { if (!sm.querySelector(':scope > canvas.tx-bake')) showBake(sm, bk); if (MXB === '2') { showBake(real, bk); realSigB = x.zs.innerHTML; } }
        else if (sm) hideBake(sm);
      }
    },
    rest: function () { if (MXB) hideBake(x.zs.querySelector('[data-places-map]')); },
    draw: function (S, op, W, H0, k) {
      var H = x.Hs; // the sheet: exactly the panel (see objectTx)
      var hw = W / 2, hh = H / 2, P = r2(W * 1.8) + 'px';
      var s1 = seg(op, 0.03, 0.46), s2 = seg(op, 0.46, 0.9);
      var a = 180 * (1 - s1), b = -180 * (1 - s2);
      // The packet starts centred on the panel (the scrap's spot) and the sheet slides as it opens.
      S.set(x.pg, 'translate', r2(hw / 2 * (1 - s2) * k) + 'px ' + r2(hh / 2 * (1 - s1) * k) + 'px');
      S.set(rig, 'display', s1 > 0 ? 'block' : 'none');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      S.set(foot, 'width', r2(hw * (1 + s2)) + 'px'); S.set(foot, 'height', r2(hh * (1 + s1)) + 'px');
      // The scrap's edge fades into the sheet's shadow as the first fold lifts.
      var ef = seg(op, 0.03, 0.2);
      S.set(foot, 'opacity', String(r2(ef)));
      S.set(edge, 'display', ef < 1 ? 'block' : 'none');
      // (in page px: the page is scaled by k into the panel, the cover's shadow is in panel px)
      S.set(edge, 'boxShadow', edgeShadow.replace(/(-?[\d.]+)px/g, function (m, n) { return r2(n / k) + 'px'; }));
      S.set(edge, 'opacity', String(r2(1 - ef)));
      S.set(edge, 'width', r2(hw * (1 + s2)) + 'px'); S.set(edge, 'height', r2(hh * (1 + s1)) + 'px');
      // Real page: only the left half, once the right half starts to swing open; whole once it lies flat.
      S.set(x.zs, 'visibility', s2 > 0 ? '' : 'hidden');
      S.set(x.zs, 'clipPath', s2 < 1 ? clipRect(0, 0, hw, H) : clipRect(0, 0, W, H));
      // Right half (hinge at the vertical crease).
      var showB = s2 < 1;
      S.set(B, 'display', showB ? 'block' : 'none');
      if (showB) {
        S.set(B, 'left', hw + 'px'); S.set(B, 'width', hw + 'px'); S.set(B, 'height', H + 'px');
        S.set(B, 'transformOrigin', '0 50%');
        S.set(B, 'transform', 'perspective(' + P + ') rotateY(' + r2(b) + 'deg)');
        S.set(snapBox, 'width', W + 'px'); S.set(snapBox, 'height', H + 'px'); S.set(snapBox, 'left', -hw + 'px');
        S.set(Bbp, 'width', hw + 'px'); S.set(Bbp, 'height', H + 'px');
        // While the bottom panel is still folded up, only the top half of this side shows.
        S.set(Bb, 'clipPath', s1 < 1 ? 'inset(0 0 50% 0)' : '');
        var shB = Math.abs(Math.sin(b * PI / 180));
        S.set(Bsh, 'opacity', String(r2(0.55 * shB))); S.set(Bbh, 'opacity', String(r2(0.35 * shB)));
      }
      var showA = s1 < 1;
      S.set(A, 'display', showA ? 'block' : 'none');
      if (showA) {
        S.set(A, 'top', hh + 'px'); S.set(A, 'width', hw + 'px'); S.set(A, 'height', hh + 'px');
        S.set(A, 'transformOrigin', '50% 0');
        S.set(A, 'transform', 'perspective(' + P + ') rotateX(' + r2(a) + 'deg)');
        S.set(Afp, 'width', hw + 'px'); S.set(Afp, 'height', H + 'px'); S.set(Afp, 'top', -hh + 'px');
        S.set(coverBox, 'transform', 'scale(' + r2(1 / k * 1000) / 1000 + ')');
        var shA = Math.abs(Math.sin(a * PI / 180));
        S.set(Ash, 'opacity', String(r2(0.45 * shA))); S.set(Abh, 'opacity', String(r2(0.3 * shA)));
      }
      // Crease lines on the opened sheet, fading as it settles.
      if (!CORE2) { S.set(crease, 'width', W + 'px'); S.set(crease, 'height', H + 'px'); }
      S.set(crease, 'opacity', String(r2(s1 * (1 - seg(op, 0.88, 1)))));
      if (CORE2) { // the box stays the sheet (its layer is not resized); only the two lines move and grow
        var cw = r2(hw * (1 + s2)), ch = r2(hh * (1 + s1));
        S.set(crease, 'width', W + 'px'); S.set(crease, 'height', H + 'px');
        S.set(creaseV, 'left', r2(cw - 3) + 'px'); S.set(creaseV, 'height', ch + 'px');
        S.set(creaseH, 'top', r2(ch - 3) + 'px'); S.set(creaseH, 'width', cw + 'px');
      }
      else S.set(crease, 'backgroundSize', r2(hw * (1 + s2)) + 'px ' + r2(hh * (1 + s1)) + 'px');
    },
  };
}

// ---------------------------------------------------------------- writing: a leaf of the book turns over
// The book art is drawn in perspective, so nothing here is a rectangle: the two open pages are quads measured on the
// art (book-shadow.webp, natural px; the page block out to the teal cover, the spine shared), turned into page px
// from the art's own laid-out box every frame. Every layer is a projective map onto them: the page's right half is
// printed on the art's right page, the turning leaf is a quad hinged on the spine whose front is the art's right page
// itself (the art, mapped back through the same quad, so at rest it is the art pixel for pixel) and whose back is
// the page's left half; it lands on the art's left page. Then the spread flattens out into the screen.
var BOOK_R = [[346.9, 60.4], [483, 48.4], [369, 381.1], [259.7, 340.8]]; // owner-traced outline of the turning page (tl snapped onto the crease)
var BOOK_L = [[169, 34], [345.8, 64.1], [258.1, 343.4], [72.5, 282.5]];
function book(x) {
  var art = x.zp && x.zp.querySelector('img.sticker-art');
  var rig = div('tx-rig', x.pg);
  var leaf = div('tx-leaf', rig), Lf = div('tx-face', leaf), Lb = div('tx-face', leaf);
  var artBox = div('tx-art', Lf);
  var Lfs = div('tx-shade', Lf), Lbs = div('tx-shade', Lb);
  var mirror = div('tx-snapbox', Lb), snapBox = div('tx-snapbox', mirror), snap = null;
  function setArt() { if (art) artBox.style.backgroundImage = 'url("' + (art.currentSrc || art.src) + '")'; }
  setArt();
  var lerp = function (p, q, t) { return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; };
  function artOf() { return { w: art.offsetWidth, h: art.offsetHeight, l: art.offsetLeft - x.panel.offsetLeft, t: art.offsetTop - x.panel.offsetTop }; }
  return {
    hide: [rig],
    refresh: function () { if (snap) snap.remove(); snap = inertClone(x.zs); snapBox.appendChild(snap); setArt(); },
    read: function () { if (art) geo(x, 'art', artOf); },
    draw: function (S, op, W, H, k) {
      var hw = W / 2;
      var t = seg(op, 0.05, 0.6), f = seg(op, 0.62, 0.97);
      S.set(rig, 'display', 'block');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      if (!art || !art.naturalWidth) { S.set(x.zs, 'clipPath', clipRect(0, 0, W, H)); S.set(leaf, 'display', 'none'); return; }
      // Art px -> page px (the art and the panel share the sticker as offset parent).
      var ab = geo(x, 'art', artOf);
      var sx = ab.w / art.naturalWidth, sy = ab.h / art.naturalHeight;
      var ox = ab.l, oy = ab.t;
      var toPg = function (p) { return [(ox + p[0] * sx) / k, (oy + p[1] * sy) / k]; };
      var R0 = BOOK_R.map(toPg), L0 = BOOK_L.map(toPg);
      // The spread flattening into the screen: each page's quad eases to its half of the page box.
      var rR = [[hw, 0], [W, 0], [W, H], [hw, H]], rL = [[0, 0], [hw, 0], [hw, H], [0, H]];
      var R = R0.map(function (p, i) { return lerp(p, rR[i], f); }), L = L0.map(function (p, i) { return lerp(p, rL[i], f); });
      // The page's right half, printed on the right-hand page (the whole page once it lies flat and the leaf is down).
      var done = t >= 1 && f >= 1;
      S.set(x.zs, 'transformOrigin', '0 0');
      S.set(x.zs, 'transform', f >= 1 ? 'none' : css3(rect2q(hw, 0, hw, H, R)));
      S.set(x.zs, 'clipPath', done ? clipRect(0, 0, W, H) : clipRect(hw, 0, W, H));
      // The leaf: hinged on the spine (right page's inner edge -> left page's inner edge), its outer edge swinging
      // over in an arc that lifts it off the paper; past upright its back (the page's left half) faces us.
      S.set(leaf, 'display', done ? 'none' : 'block');
      if (!done) {
        // The leaf's outer edge at angle PI * t: its flat position X = cos (on the right page's own perspective
        // map while X > 0, on the left page's past upright) plus its height sin, lifted off the paper square to the
        // spine. Flat X runs on continuously across the spine, so the edge's path has no kink, and the quad stays a
        // parallelogram-like strip that never folds through itself.
        var c = Math.cos(PI * t), lift = Math.sin(PI * t);
        var HR = sq2q(R), HLm = sq2q([L[1], L[0], L[3], L[2]]);
        var at = function (M, u, v) { var w = M[6] * u + M[7] * v + M[8]; return [(M[0] * u + M[1] * v + M[2]) / w, (M[3] * u + M[4] * v + M[5]) / w]; };
        var st = lerp(R[0], L[1], t), sb = lerp(R[3], L[2], t);
        var dx = sb[0] - st[0], dy = sb[1] - st[1], dl = Math.hypot(dx, dy) || 1;
        // Square to the spine, on the side away from the reader's hand (up the screen), a third of the page wide.
        var nx = dy / dl, ny = -dx / dl;
        if (ny > 0) { nx = -nx; ny = -ny; }
        var pw = Math.hypot(R[1][0] - R[0][0], R[1][1] - R[0][1]) * 0.33 * lift;
        // Flat points are measured from each page's own spine and carried onto the hinge as it moves across; near
        // upright the two pages' maps are blended (both extend a little past the spine), so the path stays smooth.
        var wl = ss(clamp((0.25 - c) / 0.5, 0, 1));
        var flat = function (v, s0, rs, ls) {
          var a = at(HR, c, v), b = at(HLm, -c, v);
          return [s0[0] + (a[0] - rs[0]) * (1 - wl) + (b[0] - ls[0]) * wl, s0[1] + (a[1] - rs[1]) * (1 - wl) + (b[1] - ls[1]) * wl];
        };
        var ft = flat(0, st, R[0], L[1]), fb = flat(1, sb, R[3], L[2]);
        var ot = [ft[0] + nx * pw, ft[1] + ny * pw];
        var ob = [fb[0] + nx * pw, fb[1] + ny * pw];
        var Q = [st, ot, ob, sb];
        S.set(leaf, 'width', hw + 'px'); S.set(leaf, 'height', H + 'px');
        S.set(leaf, 'transformOrigin', '0 0');
        S.set(leaf, 'transform', css3(rect2q(0, 0, hw, H, Q)));
        // Which side faces us: the quad's winding (it mirrors as the leaf passes upright).
        var front = (ot[0] - st[0]) * (sb[1] - st[1]) - (ot[1] - st[1]) * (sb[0] - st[0]) > 0;
        S.set(Lf, 'visibility', front ? 'visible' : 'hidden');
        S.set(Lb, 'visibility', front ? 'hidden' : 'visible');
        // Front: the art itself, laid out where it is in page px and mapped back off the right page into the leaf.
        S.set(artBox, 'left', '0px'); S.set(artBox, 'top', '0px');
        S.set(artBox, 'width', r2(ab.w / k) + 'px'); S.set(artBox, 'height', r2(ab.h / k) + 'px');
        S.set(artBox, 'transformOrigin', '0 0');
        S.set(artBox, 'transform', css3(mul3(inv3(rect2q(0, 0, hw, H, R0)), [1, 0, ox / k, 0, 1, oy / k, 0, 0, 1])));
        // Back: the page's left half, mirrored (the leaf's box runs spine -> outer edge, the page's half outer -> spine).
        S.set(mirror, 'width', hw + 'px'); S.set(mirror, 'height', H + 'px'); S.set(mirror, 'transform', 'scaleX(-1)');
        S.set(snapBox, 'width', W + 'px'); S.set(snapBox, 'height', H + 'px');
        var sh = Math.abs(lift);
        S.set(Lfs, 'opacity', String(r2(0.4 * sh))); S.set(Lbs, 'opacity', String(r2(0.5 * sh)));
      }
    },
  };
}

// ---------------------------------------------------------------- timeline: the trophy opens
// The trophy splits down its middle: a hairline seam appears, and the two halves (the sticker art itself, each clipped
// to its half, so every pixel stays where it was) part sideways like doors, swinging a little in 3D with their inner
// edges in shadow. The page sits behind them on the panel (the cup) and grows with the camera to fill the screen while
// the halves slide out past the edges of the view. The halves stop growing with the camera as the opening starts
// (they keep about the size the trophy had then), so the camera never pushes into the halftone art's dots.
// Everything is in panel px (the halves hang outside the page, on the panel), a pure function of op and the camera.
var DOOR = { split: 0.46, z0: 0.3, swing: 22, grow: 0.15 }; // split: the trophy's axis (fraction of the art's width); z0: zoom-tx.js VARIANTS.object.z[0]
function doors(x) {
  var art = x.zp && x.zp.querySelector('img.sticker-art'), tape = x.zp && x.zp.querySelector('.label-tape');
  var rig = div('tx-rig tx-doors', x.panel);
  var seam = div('tx-seam', rig);
  var L = div('tx-door', rig), R = div('tx-door', rig);
  var Ls = div('tx-shade', L), Rs = div('tx-shade', R);
  function setArt() {
    if (!art) return;
    var u = 'url("' + (art.currentSrc || art.src) + '")';
    [L, R].forEach(function (d) { d.style.backgroundImage = u; });
    [Ls, Rs, seam].forEach(function (d) { d.style.webkitMaskImage = u; d.style.maskImage = u; });
  }
  setArt();
  function artOf() { return { w: art.offsetWidth, h: art.offsetHeight, l: art.offsetLeft - x.panel.offsetLeft, t: art.offsetTop - x.panel.offsetTop }; }
  return {
    hide: [rig],
    refresh: setArt,
    read: function () { if (art) geo(x, 'art', artOf); },
    // Landed (op 1) the art stays hidden: in the last stretch of the zoom the screen's edges would show the trophy's
    // halftone dots blown up around the page. It is back as soon as the page starts to leave (op < 1), as a half.
    rest: function (op) { if (art) art.style.visibility = op >= 1 ? 'hidden' : ''; if (tape) tape.style.opacity = op >= 1 ? '0' : ''; },
    draw: function (S, op, W, H, k, cs) {
      // The art's box on the panel (they share the sticker as offset parent), panel px.
      var ab = art && geo(x, 'art', artOf);
      if (!ab || !ab.w) return;
      var ax = ab.l, ay = ab.t, aw = ab.w, ah = ab.h;
      var pw = x.pw, sx = DOOR.split * aw, cx = pw / 2, cy = x.ph / 2;
      // Camera scale cs (screen px per panel px). Past the scale the trophy had when the transition began (cs0: the
      // camera's at op 0) the halves stop growing with it: their scale eases smoothly (same rate at cs0, no kink) into
      // a ceiling DOOR.grow above cs0, so the art is never blown up to where its halftone dots show.
      cs = cs || 1;
      var a = Math.min(W / 1440, H / 900), b = W / pw, cs0 = a * Math.pow(b / a, DOOR.z0), xs = cs / cs0 - 1;
      var f = xs > 0 ? (1 + xs / (1 + xs / DOOR.grow)) / (1 + xs) : 1;
      // Open: the halves part from op 0.06 to 0.8, far enough to leave any screen (a view's width at their scale,
      // plus their own width); the swing comes early and holds.
      var o = seg(op, 0.06, 0.8), dEnd = W / (f * cs) + aw * 1.2, d = dEnd * o * o;
      var th = DOOR.swing * seg(op, 0.06, 0.45), rad = th * PI / 180, P = aw * 3;
      var seamA = seg(op, 0, 0.08);
      // The real art and its tape give way to the halves (the tape fades: it would sit across the seam).
      S.set(art, 'visibility', 'hidden');
      if (tape) S.set(tape, 'opacity', String(r2(1 - seamA)));
      S.set(rig, 'display', 'block');
      S.set(rig, 'left', r2(ax) + 'px'); S.set(rig, 'top', r2(ay) + 'px');
      S.set(rig, 'width', aw + 'px'); S.set(rig, 'height', ah + 'px');
      // Each door: the whole art box, clipped to its half, turned about its outer edge (transform-origin), scaled by f
      // about the panel's centre (where the camera is heading, so the trophy stays around the page) and moved out by
      // d. CSS: translate(T) scale(f) perspective(P) rotateY(th) about O; T = (C - O)(1 - f) +- f d, C the panel centre.
      [[L, 0, -1, sx, 'inset(0 ' + r2(aw - sx) + 'px 0 0)'], [R, aw, 1, aw - sx, 'inset(0 0 0 ' + r2(sx) + 'px)']].forEach(function (D) {
        var el = D[0], ox = D[1], dir = D[2];
        var tx = (cx - ax - ox) * (1 - f) + dir * f * d, ty = (cy - ay - ah / 2) * (1 - f);
        if (LITE) {
          // Lite: the door is only its half of the art box (left at 0 or sx), the art placed in px exactly where
          // background-size: contain put it in the whole box; the same transform about the same panel point.
          var nw = art.naturalWidth || aw, nh = art.naturalHeight || ah, cf = Math.min(aw / nw, ah / nh);
          var bw = nw * cf, bh = nh * cf, left = dir < 0 ? 0 : sx, bx = r2((aw - bw) / 2 - left) + 'px ' + r2((ah - bh) / 2) + 'px';
          var bs = r2(bw) + 'px ' + r2(bh) + 'px', sh = dir < 0 ? Ls : Rs;
          S.set(el, 'left', r2(left) + 'px'); S.set(el, 'width', r2(D[3]) + 'px'); S.set(el, 'height', ah + 'px');
          S.set(el, 'backgroundSize', bs); S.set(el, 'backgroundPosition', bx);
          S.set(sh, 'maskSize', bs); S.set(sh, 'maskPosition', bx); S.set(sh, '-webkit-mask-size', bs); S.set(sh, '-webkit-mask-position', bx);
          S.set(el, 'transformOrigin', r2(ox - left) + 'px 50%');
        } else {
          S.set(el, 'width', aw + 'px'); S.set(el, 'height', ah + 'px');
          S.set(el, 'clipPath', D[4]);
          S.set(el, 'transformOrigin', ox + 'px 50%');
        }
        S.set(el, 'transform', 'translate(' + r2(tx) + 'px, ' + r2(ty) + 'px) scale(' + (+f.toPrecision(8)) + ') perspective(' + r2(P) + 'px) rotateY(' + r2(dir * th) + 'deg)');
      });
      // Inner-edge shade: darkest along the seam, on the art's own pixels (masked), deepening as the halves swing.
      var sp = r2(DOOR.split * 100);
      if (LITE) { // the same ramps in px, each in its own half box
        S.set(Ls, 'backgroundImage', 'linear-gradient(90deg, transparent ' + r2(sx - 0.14 * aw) + 'px, rgba(0,0,0,.55) ' + r2(sx) + 'px)');
        S.set(Rs, 'backgroundImage', 'linear-gradient(90deg, rgba(0,0,0,.55) 0px, transparent ' + r2(0.14 * aw) + 'px)');
      } else if (CORE2) {
        // ?core=2: the same ramps as 2-stop gradients sized to their span. 3-4 stops that don't reach 0% and 100% get
        // implicit end stops, so the GPU needs its 8-stop gradient program, which nothing else draws: compiling it cost
        // 0.5-0.8 s in the middle of the first flight to this section (trace: CompileShaderFXC, LinearGradient8).
        var g14 = r2(0.14 * aw) + 'px 100% no-repeat';
        S.set(Ls, 'background', 'linear-gradient(90deg, transparent, rgba(0,0,0,.55)) ' + r2((sp - 14) / 100 * aw) + 'px 0 / ' + g14);
        S.set(Rs, 'background', 'linear-gradient(90deg, rgba(0,0,0,.55), transparent) ' + r2(sp / 100 * aw) + 'px 0 / ' + g14);
      } else {
        S.set(Ls, 'background', 'linear-gradient(90deg, transparent ' + r2(sp - 14) + '%, rgba(0,0,0,.55) ' + sp + '%, transparent ' + sp + '%)');
        S.set(Rs, 'background', 'linear-gradient(90deg, transparent ' + sp + '%, rgba(0,0,0,.55) ' + sp + '%, transparent ' + r2(sp + 14) + '%)');
      }
      S.set(Ls, 'opacity', String(r2(Math.max(seamA * 0.35, Math.sin(rad) * 2.2)))); S.set(Rs, 'opacity', String(r2(Math.max(seamA * 0.35, Math.sin(rad) * 2.2))));
      // The hairline seam (about 1.5 screen px wide), only before the halves part.
      var hw = 0.75 / Math.max(1e-6, f * cs) / aw * 100;
      S.set(seam, 'width', aw + 'px'); S.set(seam, 'height', ah + 'px');
      S.set(seam, 'display', o > 0.02 ? 'none' : 'block');
      if (CORE2 && !LITE) S.set(seam, 'background', 'linear-gradient(rgba(0,0,0,.85), rgba(0,0,0,.85)) ' + r2((sp - hw) / 100 * aw) + 'px 0 / ' + r2(2 * hw / 100 * aw) + 'px 100% no-repeat');
      else S.set(seam, 'background', 'linear-gradient(90deg, transparent ' + r2(sp - hw) + '%, rgba(0,0,0,.85) ' + r2(sp - hw) + '%, rgba(0,0,0,.85) ' + r2(sp + hw) + '%, transparent ' + r2(sp + hw) + '%)');
      S.set(seam, 'opacity', String(r2(seamA)));
      // The page shows only between the halves' inner edges (where they are on the panel) and, at first, no higher or
      // lower than the trophy on them (scaled with them); as they go it opens out to the whole sheet, growing with
      // the camera.
      var inner = function (hwd) { return f * hwd * Math.cos(rad) / (1 - hwd * Math.sin(rad) / P); };
      var xl = ax + (cx - ax) * (1 - f) - f * d + inner(sx);
      var xr = ax + aw + (cx - ax - aw) * (1 - f) + f * d - inner(aw - sx);
      var x0 = Math.max(0, xl / k), x1 = Math.min(W, xr / k);
      var v = seg(op, 0.3, 0.8);
      // The trophy itself spans about 6%..86% of the art box's height (the rest is its sticker margin and shadow).
      var ty0 = (cy + f * (ay + ah * 0.06 - cy)) / k, ty1 = (cy + f * (ay + ah * 0.86 - cy)) / k;
      var y0 = Math.max(0, ty0 * (1 - v)), y1 = Math.min(x.Hs, ty1 + (x.Hs - ty1) * v);
      S.set(x.zs, 'clipPath', x1 > x0 && y1 > y0 ? clipRect(x0, y0, x1, y1) : 'inset(50%)');
      S.set(x.zs, 'backgroundColor', 'var(--bg-2)');
    },
  };
}

// ---------------------------------------------------------------- photos: the top photo flies into the album
// The lifted photo starts as exactly the stack's top photo: the panel's own window (panel px / k, so it is the
// window at any viewport shape, not the page's box) showing the same picture the same way. It is one image, the
// album's own file, cover-fitted: the cover is a centred 16:10 cover crop of that file, so at the start the
// pixels match, and as the box's shape and the focus point ease to the album's polaroid window the crop changes
// continuously (no second image swapped in). The stack's cover crop sits under it until the full file has loaded.
// The album page grows out of the window: it is clipped to the window, then opens to the full screen.
function photos(x) {
  var rig = div('tx-rig', x.pg);
  var fly = div('tx-fly', rig), flyA = div('tx-flyimg', fly), flyB = div('tx-flyimg', fly);
  var cov = x.cover ? getComputedStyle(x.cover).backgroundImage : 'none';
  flyA.style.backgroundImage = cov;
  var pols = [], target = null, meas = null;
  function measure() {
    pols = Array.prototype.slice.call(x.zs.querySelectorAll('.pol'));
    target = pols.filter(function (p) { var i = p.querySelector('img'); return i && /trail-overlook/.test(i.currentSrc || i.src); })[0] || pols[3] || pols[0] || null;
    var win = target && target.querySelector('.pol-win');
    var items = null;
    var r = win && quadIn(win, x.pg, QB ? { before: function () { items = pols.map(function (p) { return offsetIn(p, x.pg); }); } } : null);
    if (!r) { meas = null; return; }
    if (!items) items = pols.map(function (p) { return offsetIn(p, x.pg); });
    var im = win.querySelector('img');
    if (im && im.loading === 'lazy') im.loading = 'eager';
    var src = im ? (im.currentSrc || im.src) : '';
    if (src) { var pre = new Image(); pre.onload = function () { flyB.style.backgroundImage = 'url("' + src + '")'; }; pre.src = src; if (pre.complete && pre.naturalWidth) flyB.style.backgroundImage = 'url("' + src + '")'; }
    var fp = (getComputedStyle(im || win).objectPosition || '50% 50%').split(' ').map(parseFloat);
    meas = { win: win, r: r, fp: [isNaN(fp[0]) ? 50 : fp[0], isNaN(fp[1]) ? 50 : fp[1]], items: items };
  }
  return {
    hide: [rig],
    hideCover: true,
    refresh: function () { meas = null; },
    // Called before any of the frame's style writes (zoom-tx.js prep): the layout is still the last frame's, so
    // these reads cost no forced layout pass.
    prep: function () { if (!meas) measure(); },
    draw: function (S, op, W, H, k) {
      if (!meas) { S.flush(); measure(); } // (measured with this frame's writes so far applied, as before)
      S.set(rig, 'display', 'block');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      if (!meas) return;
      // The panel's window in page px: as wide as the page, as tall as the panel (the page may be taller or shorter).
      var Hp = x.ph / k;
      // It lands on the polaroid's window as it really lies in the album, tilt included.
      var q = seg(op, 0.12, 0.84), R = meas.r;
      var fw = W + (R.w - W) * q, fh = Hp + (R.h - Hp) * q;
      var fcx = W / 2 + (R.cx - W / 2) * q, fcy = Hp / 2 + (R.cy - Hp / 2) * q;
      var bump = Math.sin(PI * q);
      S.set(fly, 'display', op < 0.97 ? 'block' : 'none');
      S.set(fly, 'left', r2(fcx - fw / 2) + 'px'); S.set(fly, 'top', r2(fcy - fh / 2) + 'px');
      S.set(fly, 'width', r2(fw) + 'px'); S.set(fly, 'height', r2(fh) + 'px');
      S.set(fly, 'rotate', r2(R.a * q - 5 * bump) + 'deg');
      S.set(fly, 'boxShadow', '0 ' + r2(40 * bump) + 'px ' + r2(90 * bump) + 'px rgba(0,0,0,' + r2(0.55 * bump) + ')');
      S.set(fly, 'opacity', String(r2(1 - seg(op, 0.86, 0.96))));
      var pos = r2(50 + (meas.fp[0] - 50) * q) + '% ' + r2(50 + (meas.fp[1] - 50) * q) + '%';
      S.set(flyA, 'backgroundPosition', pos); S.set(flyB, 'backgroundPosition', pos);
      S.set(meas.win, 'visibility', op < 0.86 ? 'hidden' : '');
      // The album page: inside the window at first, opening out to the whole screen; the panel's surface under a
      // shorter page is the page's own paper.
      var g = seg(op, 0.2, 0.9), ph = Hp + (H - Hp) * g;
      S.set(x.zs, 'clipPath', clipRect(0, 0, W, Math.min(H, ph)));
      S.set(x.panel, 'backgroundColor', 'var(--bg-2)');
      // The rest of the stack fans out from under it to their slots.
      var cx = W / 2, cy = H / 2;
      pols.forEach(function (p, i) {
        if (p === target) return;
        var r = meas.items[i];
        if (!r) return;
        var t = seg(op, 0.2 + 0.035 * i, 0.72 + 0.035 * i), u = 1 - t;
        var dx = (cx - (r.x + r.w / 2)) * u, dy = (cy - (r.y + r.h / 2)) * u;
        var fan = ((i % 2 ? 1 : -1) * (6 + (i * 7) % 14)) * u;
        S.set(p, 'translate', r2(dx) + 'px ' + r2(dy) + 'px');
        S.set(p, 'rotate', r2(fan) + 'deg');
        S.set(p, 'scale', String(r2((0.55 + 0.45 * t) * 1000) / 1000));
      });
    },
  };
}

// ---------------------------------------------------------------- guestbook: the sticky note peels off the pad
// The note (its paper and words) is peeled from its bottom-right corner: the fold line sweeps diagonally up to the
// top-left, the peeled part lies folded back over the rest (the note's back, shaded at the fold), and the sheet
// under it on the pad is the guestbook page. Real paper geometry: the flap is the cut-off part mirrored in the fold.
function clipHalf(pts, d) {
  // Keep the part of polygon pts with x + y <= d (Sutherland-Hodgman against one line).
  var out = [];
  for (var i = 0; i < pts.length; i++) {
    var A = pts[i], B = pts[(i + 1) % pts.length], ia = A[0] + A[1] <= d, ib = B[0] + B[1] <= d;
    if (ia) out.push(A);
    if (ia !== ib) { var t = (d - A[0] - A[1]) / (B[0] + B[1] - A[0] - A[1]); out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); }
  }
  return out;
}
function note(x) {
  var skin = div('tx-skin', x.pg), skinBox = div('tx-coverbox', skin), clone = null;
  var flap = div('tx-flap', x.pg);
  return {
    hide: [skin, flap],
    hideCover: true,
    refresh: function () {
      if (clone) clone.remove(); if (x.cover) { clone = inertClone(x.cover); clone.style.cssText = 'position:absolute;left:0;top:0;width:' + x.cover.offsetWidth + 'px;height:' + x.cover.offsetHeight + 'px;display:flex;flex-direction:column;gap:6px'; skinBox.appendChild(clone); }
    },
    draw: function (S, op, W, H0, k) {
      var H = x.Hs; // the sheet: exactly the panel (see objectTx)
      var p = seg(op, 0.02, 0.9), d = (W + H) * (1 - p);
      var rect = [[0, 0], [W, 0], [W, H], [0, H]];
      var keep = clipHalf(rect, d);
      var cut = clipHalf(rect.map(function (q) { return [-q[0], -q[1]]; }), -d).map(function (q) { return [-q[0], -q[1]]; });
      var poly = function (pts, ox, oy) { return pts.length ? 'polygon(' + pts.map(function (q) { return r2(q[0] + ox) + 'px ' + r2(q[1] + oy) + 'px'; }).join(', ') + ')' : 'inset(50%)'; };
      S.set(skin, 'display', keep.length ? 'block' : 'none');
      S.set(skin, 'width', W + 'px'); S.set(skin, 'height', H + 'px');
      S.set(skin, 'clipPath', p > 0 ? poly(keep, 0, 0) : '');
      S.set(skinBox, 'transform', 'scale(' + r2(1 / k * 1000) / 1000 + ')');
      // The flap: the cut-off part mirrored in the fold line x + y = d, i.e. (x, y) -> (d - y, d - x).
      var fl = cut.map(function (q) { return [d - q[1], d - q[0]]; });
      S.set(flap, 'display', fl.length > 2 ? 'block' : 'none');
      // Box origin (ox, oy) in sheet coords. ?core=2: the flap box is just the folded polygon's bounds (the default box is
      // (2W+H)x(2H+W), ~9x the page, a huge clipped layer every frame); clip and gradient are shifted by the same origin.
      var ox = -H, oy = -W, bw = 2 * W + H, bh = 2 * H + W;
      if (CORE2 && fl.length > 2) {
        var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        fl.forEach(function (q) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); });
        ox = Math.floor(x0); oy = Math.floor(y0); bw = Math.ceil(x1) - ox; bh = Math.ceil(y1) - oy;
      }
      S.set(flap, 'left', ox + 'px'); S.set(flap, 'top', oy + 'px');
      S.set(flap, 'width', bw + 'px'); S.set(flap, 'height', bh + 'px');
      S.set(flap, 'clipPath', poly(fl, -ox, -oy));
      // Shading runs across the fold: darkest along it, lighter toward the flap's tip.
      var c = (d - ox - oy) / Math.SQRT2, span = Math.max(40, Math.min(W, H) * 0.5);
      S.set(flap, 'backgroundImage', 'linear-gradient(135deg, transparent ' + r2(c - span) + 'px, rgba(255,255,255,.25) ' + r2(c - span * 0.25) + 'px, rgba(0,0,0,.22) ' + r2(c) + 'px, transparent ' + r2(c + 1) + 'px)');
    },
  };
}

// ---------------------------------------------------------------- guestbook, ?gb=sign: the note signs itself and joins the wall
// A/B variant of note() (the Looks picker's "Guestbook" group). The note's own "draw something" box gets signed
// stroke by stroke (a dashoffset reveal on a few hand-drawn paths, scrubbed by op), then the signed note shrinks,
// turns and drops into the first slot of the guestbook wall while the camera pushes into the page and the rest of the
// guestbook fades in around it. The wall's first slot is a local-only "your entry here" card (.gb-you, never sent
// anywhere) that the builder adds to the wall while this variant is on; the flying note is a copy of that card, laid
// out per frame between the note's box (the cover: the panel, scaled up by 1/k) and the card's (its rect and tilt in
// the wall), with its padding, type size, gaps, footer and shadow easing from the note's to the card's. Same paper
// colour at both ends, so there is no swap: at op 1 the copy is exactly the card it lands on.
// The signature or doodle comes from gb-doodles.js (?doodle=; data only, recorded strokes welcome).
var GB_DOTS = ['var(--ink)', 'var(--surface)', 'var(--deco)', 'var(--accent)'];
// Pacing: this variant has its own op window over the camera's zoom (z: from the moment the zoom toward the note
// starts, not zoom-tx.js's object window [0.3, 0.985]), so the signing gets about the first half of the zoom-in
// scroll and the shrink-and-land the rest. A click flight to the page lasts FLIGHT ms (fin: the whole flight), and
// the auto-scroll tour slows to PACE while the note signs, so both show the drawing for about 1.3 s.
var GB = { sign: [0, 0.62], land: [0.65, 0.94], tilt: -1, z: [0.01, 0.985], fin: [0, 1], flight: 2100, pace: 0.6 };
export function gbSignCard(D) {
  var li = document.createElement('li');
  li.className = 'gb-note is-tint gb-you';
  li.setAttribute('aria-hidden', 'true');
  li.setAttribute('data-gb-you', '');
  li.style.setProperty('--tilt', GB.tilt + 'deg');
  // Two lines, as the collage note sets it at its width, so the title never re-wraps on the way.
  li.innerHTML = '<span class="gb-you-h">sign my<br>guestbook</span>'
    + '<span class="gb-you-box"><svg class="gb-you-svg" viewBox="' + D.box + '" preserveAspectRatio="xMidYMid meet">'
    + D.paths.map(function (d) { return '<path d="' + d + '" pathLength="1" fill="none" stroke="' + DOODLE_STYLE.color + '" stroke-width="' + DOODLE_STYLE.width + '" stroke-linecap="round" stroke-linejoin="round"/>'; }).join('')
    + '</svg><span class="mono gb-you-l">draw something →</span><span class="gb-you-dots">'
    + GB_DOTS.map(function (c) { return '<i style="background:' + c + '"></i>'; }).join('') + '</span></span>'
    + '<div class="gb-meta mono"><span>— you</span><span>today</span></div>';
  return li;
}
// quadIn with the box's exact (unrounded) size: grid cards are fractional px wide.
function slotIn(el, ref) {
  var q = quadIn(el, ref);
  if (!q) return null;
  var w = parseFloat(getComputedStyle(el).width) || q.w, h = boxH(el);
  var ca = Math.cos(q.a * PI / 180), sa = Math.sin(q.a * PI / 180), dw = (w - q.w) / 2, dh = (h - q.h) / 2;
  return { cx: q.cx + dw * ca - dh * sa, cy: q.cy + dw * sa + dh * ca, w: w, h: h, a: q.a };
}
function signNote(x) {
  var list = x.zs.querySelector('[data-gb-list]');
  var dm = /[?&]doodle=([\w-]+)/.exec(location.search), D = doodlePlan(dm ? dm[1] : '');
  var card = gbSignCard(D);
  if (list) list.insertBefore(card, list.firstChild);
  var fly = inertClone(card);
  fly.classList.add('tx-o', 'tx-gbfly');
  fly.removeAttribute('data-gb-you');
  x.pg.appendChild(fly);
  var paths = fly.querySelectorAll('path'), head = fly.querySelector('.gb-you-h');
  var label = fly.querySelector('.gb-you-l'), meta = fly.querySelector('.gb-meta');
  // The box only fills what is left (the card's own min-height would push it past the panel at the start).
  fly.querySelector('.gb-you-box').style.minHeight = '0';
  // The collage note's own footer (— you / today, under the panel) is the card's footer: the flying note starts
  // tall enough to take it in (same paper), its footer drawn exactly where the collage one is, which then hides.
  var foot = x.zp && x.zp.querySelector(':scope > span.mono');
  var R = null, mh = 0, F = null, mw = -1;
  // Measured when the transition starts (refresh) and again only if the panel was re-laid out (a resize: objectTx
  // re-measures x.pw), never per frame: a layout read after the frame's style writes forces a style + layout pass.
  function measure() {
    mw = x.pw;
    R = slotIn(card, x.pg); mh = boxH(card.querySelector('.gb-meta'));
    if (foot && foot.offsetWidth) {
      var pb = x.panel.offsetTop + boxH(x.panel), fh = boxH(foot);
      F = { dy: foot.offsetTop - pb, h: fh, fs: parseFloat(getComputedStyle(foot).fontSize) || 10 };
    } else F = null;
  }
  return {
    hide: [fly],
    hideCover: true,
    z: GB.z, fin: GB.fin, flight: GB.flight,
    pace: function (op) { return op > 0 && op < GB.sign[1] ? GB.pace : 1; },
    refresh: measure,
    destroy: function () { card.remove(); },
    draw: function (S, op, W, H, k) {
      if (!R || mw !== x.pw) { S.flush(); measure(); }
      var pw = x.pw, ph = x.ph, ext = F ? F.dy + F.h : 0, Hp = (ph + ext) / k;
      // 1. Signing: the strokes in order, each revealed (dashoffset 1 -> 0 on a unit pathLength) over its own time.
      // Linear in op, so a recorded doodle replays at its real relative speed.
      var sg = clamp((op - GB.sign[0]) / (GB.sign[1] - GB.sign[0]), 0, 1);
      D.at(sg).forEach(function (p, i) {
        S.set(paths[i], 'strokeDasharray', '1 1');
        S.set(paths[i], 'strokeDashoffset', String(+(1 - p).toFixed(4)));
        S.set(paths[i], 'opacity', p > 0 ? '1' : '0');
      });
      S.set(label, 'opacity', String(r2(1 - seg(op, 0.36, 0.6))));
      // 2. Landing: the note's box (the panel, at 1/k) -> the card's slot (R, page px), one box the whole way.
      var t = R ? seg(op, GB.land[0], GB.land[1]) : 0, s0 = 1 / k;
      var Rw = R ? R.w : W, Rh = R ? R.h : Hp, Rx = R ? R.cx : W / 2, Ry = R ? R.cy : Hp / 2, Ra = R ? R.a : 0;
      var sc = Math.exp(Math.log(s0) * (1 - t));
      var bw = (W + (Rw - W) * t) / sc, bh = (Hp + (Rh - Hp) * t) / sc;
      // At t = 0 the box is exactly the panel plus the footer under it (bw = pw, bh = ph + ext), unrounded.
      if (t === 0) { bw = pw; bh = ph + ext; }
      var cx = W / 2 + (Rx - W / 2) * t, cy = Hp / 2 + (Ry - Hp / 2) * t;
      var gap = 6 + 6 * t;
      S.set(fly, 'display', 'flex');
      S.set(fly, 'width', +bw.toFixed(3) + 'px'); S.set(fly, 'height', +bh.toFixed(3) + 'px');
      S.set(fly, 'left', +(cx - bw / 2).toFixed(3) + 'px'); S.set(fly, 'top', +(cy - bh / 2).toFixed(3) + 'px');
      S.set(fly, 'minHeight', '0');
      S.set(fly, 'padding', r2(22 * t) + 'px');
      S.set(fly, 'gap', r2(gap) + 'px');
      S.set(fly, 'transform', 'rotate(' + +(Ra * t - 3 * Math.sin(PI * t)).toFixed(3) + 'deg) scale(' + +sc.toPrecision(8) + ')');
      S.set(fly, 'boxShadow', t > 0 ? '0 14px 30px color-mix(in srgb, var(--shadow) ' + r2(45 * t) + '%, transparent)' : 'none');
      S.set(head, 'fontSize', r2(19 + 3 * t) + 'px');
      // The footer: at t = 0 the collage note's (its offset under the panel, size, colour), easing to the card's.
      if (F) {
        var fh = F.h + (mh - F.h) * t;
        S.set(meta, 'height', +fh.toFixed(3) + 'px'); S.set(meta, 'lineHeight', +fh.toFixed(3) + 'px');
        S.set(meta, 'marginTop', +((F.dy - 6) * (1 - t)).toFixed(3) + 'px');
        S.set(meta, 'fontSize', r2(F.fs + (12 - F.fs) * t) + 'px');
        S.set(meta, 'color', 'color-mix(in srgb, var(--ink-surface) ' + r2(100 * (1 - t)) + '%, var(--ink))');
      }
      if (foot) S.set(foot, 'visibility', 'hidden');
      // The card it lands on stays hidden until then; the rest of the guestbook comes in around it.
      S.set(card, 'visibility', 'hidden');
      var f = String(r2(seg(op, 0.68, 0.92)));
      Array.prototype.forEach.call(x.zs.children, function (c) { S.set(c, 'opacity', f); });
    },
  };
}

// ---------------------------------------------------------------- contact: the stamp's envelope opens
var NS = 'http://www.w3.org/2000/svg';
function svg(parent, cls) {
  var s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 'tx-o tx-svg ' + cls);
  s.setAttribute('viewBox', '0 0 100 100');
  s.setAttribute('preserveAspectRatio', 'none');
  s.setAttribute('aria-hidden', 'true');
  parent.appendChild(s);
  return s;
}
function poly(s, pts, fill, stroke) {
  var p = document.createElementNS(NS, 'polygon');
  p.setAttribute('points', pts);
  p.setAttribute('fill', fill);
  if (stroke) { p.setAttribute('stroke', stroke); p.setAttribute('stroke-width', '2'); p.setAttribute('vector-effect', 'non-scaling-stroke'); p.setAttribute('stroke-linejoin', 'round'); }
  s.appendChild(p);
  return p;
}
// Envelope pacing (the user found it rushed): op runs over z of the scroll zoom / fin of a click flight, a click
// flight lasts at least `flight` ms, and auto-scroll runs at `pace` while it plays. Default pages: z [0.3, 0.985],
// fin [0.3, 1], 780 ms.
var ENV = { z: [0.25, 0.985], fin: [0.15, 1], flight: 1250, pace: 0.75 };
function envelope(x) {
  // No stacking context of its own (tx-rig-flat): its layers interleave with the letter (.zs, z-index 2).
  var rig = div('tx-rig tx-rig-flat', x.pg);
  var back = svg(rig, 'tx-env-back'), pocket = svg(rig, 'tx-env-pocket');
  poly(back, '0,0 100,0 100,100 0,100', 'color-mix(in srgb, var(--bg) 78%, #000)', '');
  poly(pocket, '0,34 50,60 100,34 100,100 0,100', 'var(--bg)', '');
  var lines = document.createElementNS(NS, 'path');
  lines.setAttribute('d', 'M0,100 L50,60 L100,100');
  lines.setAttribute('fill', 'none'); lines.setAttribute('stroke', 'var(--accent)'); lines.setAttribute('stroke-width', '2'); lines.setAttribute('vector-effect', 'non-scaling-stroke');
  pocket.appendChild(lines);
  // The flap, hinged on the top edge: its outside carries the stamp's words, its inside is in shadow.
  var flap = div('tx-hinge tx-hx', rig), ff = div('tx-face', flap), fb = div('tx-face tx-flapin', flap);
  var ffs, fsh, words, clone = null, halves = [];
  if (LITE) {
    // Lite: each face is the flap's two halves, each a box skewed so its bottom edge runs from the side (68%) to the
    // tip (92%), clipped at the top by the face's own overflow (a plain rect clip, not a mask). The outline is the
    // halves' borders plus a 1 px top line; the outside's shade is two more halves over the words.
    var half = function (face, cls, side) { var h = div('tx-fhalf ' + cls + ' tx-fh-' + side, face); halves.push(h); return h; };
    ffs = [half(ff, 'tx-ffill', 'l'), half(ff, 'tx-ffill', 'r'), div('tx-ftop', ff)];
    half(fb, 'tx-fbfill', 'l'); half(fb, 'tx-fbfill', 'r'); div('tx-ftop', fb);
    words = div('tx-coverbox', ff);
    fsh = [half(ff, 'tx-fshade', 'l'), half(ff, 'tx-fshade', 'r')];
  } else {
    ffs = svg(ff, ''); var fbs = svg(fb, '');
    var FLAP = '0,0 100,0 100,68 50,92 0,68';
    poly(ffs, FLAP, 'var(--bg)', 'var(--accent)');
    poly(fbs, FLAP, 'color-mix(in srgb, var(--bg) 70%, #000)', 'var(--accent)');
    words = div('tx-coverbox', ff);
    if (CORE2) {
      // ?core=2: no clip-path on the faces. A clip-path on these composited, 3D-turned faces gave each one a mask
      // layer the size of its projected box (two 2804x1996 layers in a trace), composited every frame. The faces'
      // fill and outline are already the SVG polygon; the stamp words sit well inside it; the shade (the one
      // full-face layer the clip trimmed) is drawn as the same polygon with the same gradient, in its own SVG.
      fsh = svg(ff, '');
      var gr = document.createElementNS(NS, 'linearGradient');
      gr.setAttribute('id', 'tx-flap-shade'); gr.setAttribute('x1', '0'); gr.setAttribute('y1', '0'); gr.setAttribute('x2', '1'); gr.setAttribute('y2', '0');
      [['0', '.55'], ['1', '.15']].forEach(function (st) { var e = document.createElementNS(NS, 'stop'); e.setAttribute('offset', st[0]); e.setAttribute('stop-color', '#000'); e.setAttribute('stop-opacity', st[1]); gr.appendChild(e); });
      var defs = document.createElementNS(NS, 'defs'); defs.appendChild(gr); fsh.appendChild(defs);
      poly(fsh, FLAP, 'url(#tx-flap-shade)', '');
      fsh.style.opacity = '0';
    } else {
      fsh = div('tx-shade', ff);
      ff.style.clipPath = fb.style.clipPath = 'polygon(0 0, 100% 0, 100% 68%, 50% 92%, 0 68%)';
    }
  }
  return {
    hide: [rig],
    hideCover: true,
    // Slower than the other pages: its own op window (starts earlier in the zoom / flight), a longer click flight
    // and a slower auto-scroll while it plays (same hooks as signNote; see ENV).
    z: ENV.z, fin: ENV.fin, flight: ENV.flight,
    pace: function (op) { return op > 0 && op < 0.98 ? ENV.pace : 1; },
    refresh: function () {
      if (clone) clone.remove(); if (x.cover) { clone = inertClone(x.cover); clone.style.cssText = 'position:absolute;left:0;top:0;width:' + x.cover.offsetWidth + 'px;height:' + x.cover.offsetHeight + 'px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;color:var(--accent-ink)'; words.appendChild(clone); }
    },
    draw: function (S, op, W, H0, k) {
      var H = x.Hs; // the sheet: exactly the panel (see objectTx)
      var P = r2(W * 1.8) + 'px';
      // Paced so each beat reads: lines draw, the flap opens (and rests a moment open), the letter slides out, then
      // the envelope falls away as the letter comes forward.
      var lines0 = seg(op, 0, 0.05), open = seg(op, 0.03, 0.17), rise = seg(op, 0.2, 0.55), land = seg(op, 0.53, 0.98);
      var drop = seg(op, 0.55, 0.97);
      S.set(rig, 'display', 'block');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      // The envelope parts all drop away together at the end.
      var dy = r2(1.3 * H * drop * drop) + 'px';
      [back, pocket, flap].forEach(function (e) { S.set(e, 'translate', '0 ' + dy); S.set(e, 'width', W + 'px'); S.set(e, 'height', H + 'px'); });
      // Lines draw in over the stamp's face (the face itself stays: the flap's outside is the same colour).
      S.set(pocket, 'opacity', String(r2(lines0)));
      S.set(back, 'opacity', String(r2(lines0)));
      [].concat(ffs).forEach(function (e) { S.set(e, 'opacity', String(r2(lines0))); });
      S.set(flap, 'display', 'block');
      S.set(flap, 'transformOrigin', '50% 0');
      var a = 180 * open;
      if (CORE2) {
        // ?core=2: same pixels without the hinge's preserve-3d context. Measured (contact flown 3x): that context
        // (two page-sized faces, each clipped, sorted in 3D) made the GPU composite two 2804x1996 surfaces per frame;
        // the flap cost ~85% of the contact transition (frames: obj 267/226 dropped, flap hidden 166/161, fade 148/148)
        // with no extra raster. Here only the face that shows is drawn, each carrying the whole transform itself:
        // front = the hinge's rotation; back = the same, then its own flip about its centre (CSS rotateX(180deg) at
        // 50% 50%), written about the face's top edge as translateY(H/2) rotateX(180deg) translateY(-H/2).
        var tf = 'perspective(' + P + ') rotateX(' + r2(a) + 'deg)', hh = r2(H / 2) + 'px';
        S.set(flap, 'transformStyle', 'flat'); S.set(flap, 'transform', 'none');
        S.set(ff, 'transformOrigin', '50% 0'); S.set(ff, 'transform', tf); S.set(ff, 'display', a < 90 ? 'block' : 'none');
        S.set(fb, 'transformOrigin', '50% 0'); S.set(fb, 'transform', tf + ' translateY(' + hh + ') rotateX(180deg) translateY(-' + hh + ')');
        S.set(fb, 'display', a < 90 ? 'none' : 'block');
      } else S.set(flap, 'transform', 'perspective(' + P + ') rotateX(' + r2(a) + 'deg)');
      [].concat(fsh).forEach(function (e) { S.set(e, 'opacity', String(r2(0.4 * Math.sin(a * PI / 180)))); });
      if (LITE) { var sk = r2(Math.atan(0.48 * H / W) * 180 / PI); halves.forEach(function (e) { S.set(e, 'transform', 'skewY(' + (/tx-fh-l/.test(e.className) ? sk : -sk) + 'deg)'); }); }
      S.set(words, 'transform', 'scale(' + r2(1 / k * 1000) / 1000 + ')');
      // Once open, the flap's inside lies behind the letter.
      S.set(flap, 'zIndex', a > 90 ? '1' : '4');
      // The letter (the page): tucked in the envelope, slides up out of it, then comes forward and fills the frame.
      var sc = 0.86 + 0.14 * land, y = (0.1 * H - 0.62 * H * rise) * (1 - land);
      S.set(x.zs, 'position', 'relative');
      S.set(x.zs, 'zIndex', '2');
      S.set(x.zs, 'transformOrigin', '50% 0');
      S.set(x.zs, 'transform', 'translate(0, ' + r2(y + (1 - sc) * 0.5 * H * (1 - land)) + 'px) scale(' + r2(sc * 1000) / 1000 + ')');
      // (No box-shadow on the letter: .zs is clipped to (0,0)-(W,Hs) inside its own box, which is at least that big,
      // so a shadow there was always clipped away; it only made the page repaint every frame.)
      S.set(x.zs, 'visibility', open > 0.3 ? '' : 'hidden');
    },
  };
}

var BUILD = { projects: tama, map: map, writing: book, timeline: doors, photos: photos, guestbook: note, contact: envelope };
// A/B variants of a builder, picked by URL param (the Looks picker rewrites it and asks zoom-tx.js to set up again).
var ALT = { guestbook: function () { return /[?&]gb=sign(&|$)/.test(location.search) ? signNote : null; } };

// A window resize re-lays the panels out: each page re-measures its panel on its next frame.
var resized = 0, PREP = typeof location === 'undefined' || !/[?&]prep=0(&|$)/.test(location.search);
if (typeof window !== 'undefined') window.addEventListener('resize', function () { resized++; });

// One object transition per page. Returns { page(op, w, h, cs), destroy() } (cs: the camera's world scale).
export function objectTx(key, pg, cover) {
  var mk = (ALT[key] && ALT[key]()) || BUILD[key];
  if (!mk || !pg || !pg.querySelector('.zs')) return null;
  var x = context(pg, cover), b = mk(x), S = Styler(), prev = 0, sized = -1, prepped = -1;
  function rest(op) {
    S.reset();
    if (b.rest) b.rest(op);
    pg.classList.remove('tx-obj-on');
    b.hide.forEach(function (e) { e.style.display = 'none'; });
    var o = op >= 1 ? '1' : '0';
    if (pg.style.opacity !== o) pg.style.opacity = o;
  }
  rest(0);
  return {
    hideCover: !!b.hideCover,
    hideCoverAt: b.hideCoverAt || 0,
    // A builder may pace itself: its own op window over the zoom (z), over a click flight (fin), a minimum flight
    // time (flight, ms) and an auto-scroll speed factor at op (pace).
    z: b.z || null, fin: b.fin || null, flight: b.flight || 0, pace: b.pace || null,
    // ?prep=0 turns off. A transition starting this frame used to measure (refresh, the panel's size, the builder's
    // own reads) inside page(), after the camera's and the other pages' style writes, so every read forced a style +
    // layout pass mid-frame (30-40 ms on a fast scroll, once per section crossed). prep() runs at the top of the
    // camera frame, before any write, so the same reads find the layout already up to date.
    prep: function (op) {
      if (!PREP || !(op > 0 && op < 1)) return;
      var again = (b.refreshAt || []).some(function (t) { return prev < t && op >= t; });
      var start = prev <= 0 || prev >= 1;
      // Reads first (the panel, the builder's cached boxes: the layout is still clean), then the writes (refresh's
      // clones and styles), then the builder's own write-then-read pass (photos' probes), so at most one layout.
      if (start || !x.pw || sized !== resized) { x.pw = x.panel.offsetWidth; x.ph = boxH(x.panel); sized = resized; x.geo = null; }
      if (b.read) b.read();
      if ((start || again) && b.refresh) b.refresh();
      if (b.prep) b.prep();
      prepped = op;
    },
    page: function (op, W, H, cs) {
      var mid = op > 0 && op < 1;
      var pre = prepped === op; prepped = -1;
      // At either end it rests once: every camera frame calls this for all 7 pages, and re-resting an already
      // resting page rewrote its class and styles each frame for nothing.
      if (!mid) { if (op !== prev) rest(op); prev = op; return; }
      // Starting from rest (either end): refresh clones / measurements so they match the page as it is now.
      // Also at set points on the way in, for content that loads late (the Places map's tiles).
      var again = (b.refreshAt || []).some(function (t) { return prev < t && op >= t; });
      var start = prev <= 0 || prev >= 1;
      if (!pre && (start || again) && b.refresh) b.refresh();
      // The panel's laid-out size, measured when the transition starts (and after a resize), not every frame: read
      // after the frame's style writes (the camera's, the other pages'), it forced a style + layout pass per page.
      if (!pre && (start || !x.pw || sized !== resized)) { x.pw = x.panel.offsetWidth; x.ph = boxH(x.panel); sized = resized; x.geo = null; }
      prev = op;
      if (!pg.classList.contains('tx-obj-on')) pg.classList.add('tx-obj-on');
      var k = x.pw / W;
      // The page is laid out at the screen's shape and scaled to the panel's width, so unless the screen is 16:10 it
      // is shorter or taller than the panel (the piece's art). Hs: the sheet the builders draw on, exactly the
      // panel; a taller page opens out below it only at the very end (a shorter one is extended with its own paper).
      var Hp = x.Hp = x.ph / k;
      x.Hs = H > Hp ? Hp + (H - Hp) * seg(op, 0.85, 1) : Hp;
      S.set(pg, 'opacity', '1');
      S.set(x.zs, 'minHeight', x.Hs > H ? r2(x.Hs) + 'px' : '');
      S.set(x.zs, 'clipPath', clipRect(0, 0, W, x.Hs));
      b.draw(S, op, W, H, k, cs);
      S.flush();
    },
    destroy: function () {
      if (b.destroy) b.destroy();
      rest(0);
      pg.style.opacity = '';
      var all = pg.querySelectorAll('.tx-o');
      Array.prototype.forEach.call(all, function (e) { e.remove(); });
      Array.prototype.forEach.call(x.panel.querySelectorAll(':scope > .tx-o'), function (e) { e.remove(); });
    },
  };
}
