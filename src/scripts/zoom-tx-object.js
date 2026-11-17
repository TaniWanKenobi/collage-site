// The "object" transition (?tx=object, the default): each collage piece physically turns into its own page.
// One builder per section; each draw(op, W, H) is a pure function of the page's progress op (0..1) and the page's
// layout size W x H (the real viewport; the page is scaled to its .zpanel by the camera), so it scrubs with scroll,
// reverses on the way out and costs nothing while the camera rests. At op 0 and 1 every builder leaves no trace
// (no inline styles, its helper elements hidden), so the landed page is exactly the normal page: no layout shift.
//   projects  (Tamagotchi)  the camera pushes into the LCD; the screen blanks, a refresh line draws the page under a
//                           coarse pixel grid, and the grid refines away (nothing leaves the device)
//   map       (map scrap)   the scrap is a folded map: the bottom panel swings down, then the right half swings
//                           open (CSS 3D, crease shading), and the page is printed on the unfolded sheet
//   writing   (book)        the book's right-hand leaf turns over the spine; its back is the page's left half and the
//                           page's right half lies under it, so the open spread becomes the page
//   timeline  (trophy)      a rolled scroll rises out of the cup, unrolls sideways into a ribbon, then opens out
//                           top and bottom into the page
//   photos    (photo stack) the top photo lifts and flies to its own polaroid in the album (shared element) while
//                           the rest of the stack fans out to their slots
//   guestbook (sticky note) the note peels off the pad from its corner (real fold geometry); the sheet under it is the page
//   contact   (stamp)       the stamp's face is an envelope: the flap opens, the letter slides out, the envelope
//                           drops away and the letter is the page
// Helper elements are made once per page (setup) and only shown mid-transition. Clones of the page (map, book)
// are refreshed whenever a transition starts from rest, so they always match what the real page shows.

var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
var ss = function (t) { return t * t * (3 - 2 * t); };
var seg = function (op, a, b) { return ss(clamp((op - a) / (b - a), 0, 1)); };
var r2 = function (n) { return Math.round(n * 100) / 100; };
var PI = Math.PI;

// Inline-style writes, skipped when unchanged; every element written is remembered so reset() can undo it.
function Styler() {
  var touched = [];
  function set(el, prop, val) {
    if (!el) return;
    var c = el.__txo;
    if (!c) { c = el.__txo = {}; touched.push(el); }
    if (c[prop] === val) return;
    c[prop] = val;
    if (prop.charAt(0) === '-') el.style.setProperty(prop, val); else el.style[prop] = val;
  }
  function reset() {
    touched.forEach(function (el) {
      var c = el.__txo;
      if (c) Object.keys(c).forEach(function (p) { if (p.charAt(0) === '-') el.style.removeProperty(p); else el.style[p] = ''; });
      el.__txo = null;
    });
    touched = [];
  }
  return { set: set, reset: reset };
}

function div(cls, parent, before) {
  var d = document.createElement('div');
  d.className = 'tx-o ' + (cls || '');
  d.setAttribute('aria-hidden', 'true');
  if (parent) parent.insertBefore(d, before || null);
  return d;
}

// A static copy of something, made inert: no ids (no duplicates), no focus, canvases copied pixel for pixel.
function inertClone(src) {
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
// Nothing leaves the device: the camera pushes into the screen (its bezel slides off past the viewport edges by
// itself) while the LCD blanks to its own ink, a refresh line sweeps down drawing the page under a coarse pixel grid,
// and the grid refines away into the crisp UI.
function tama(x) {
  // The OLED glass is a little taller than the 16:10 panel: its edges blank with it (behind the page, in the panel).
  var glass = div('tx-glass', x.panel, x.pg);
  var lcd = div('tx-lcd', x.pg);
  var grid = div('tx-lcdgrid', x.pg);
  var scan = div('tx-scan', x.pg);
  return {
    hide: [glass, lcd, grid, scan],
    draw: function (S, op, W, H, k) {
      // The page layer comes up as the screen's ink (the LCD covers it), so the OLED just blanks.
      var on = String(r2(seg(op, 0, 0.12)));
      S.set(x.pg, 'opacity', on);
      S.set(glass, 'display', 'block'); S.set(glass, 'opacity', on);
      var sw = seg(op, 0.14, 0.62), y = sw * H;
      S.set(lcd, 'display', 'block');
      S.set(lcd, 'clipPath', sw > 0 ? 'inset(' + r2(y) + 'px 0 0 0)' : '');
      S.set(scan, 'display', sw > 0 && sw < 1 ? 'block' : 'none');
      S.set(scan, 'top', r2(y - 0.01 * H) + 'px'); S.set(scan, 'height', r2(0.02 * H) + 'px'); S.set(scan, 'width', W + 'px');
      // Pixel grid: the OLED's 96 columns at first, refining to fine pixels, then gone.
      var cs = 3 + (W / 96 - 3) * (1 - seg(op, 0.4, 0.95));
      S.set(grid, 'display', 'block');
      S.set(grid, 'backgroundSize', r2(cs) + 'px ' + r2(cs) + 'px');
      S.set(grid, 'opacity', String(r2(1 - seg(op, 0.7, 0.97))));
    },
  };
}

// ---------------------------------------------------------------- map: the folded map unfolds
function map(x) {
  var mc = x.cover && x.cover.querySelector('.mapcard');
  var rig = div('tx-rig', x.pg);
  var foot = div('tx-foot', rig);
  // Right half: back = the map print (the outside of the sheet), front = the page's right half (a clone).
  var B = div('tx-hinge', rig), Bf = div('tx-face', B), Bb = div('tx-face tx-print', B);
  // Bottom-left panel (folded up over the top-left at rest): back = the folded map as it lies on the desk (the
  // collage cover), front = the bottom half of the print.
  var A = div('tx-hinge tx-hx', rig), Af = div('tx-face', A), Ab = div('tx-face', A);
  var Afp = div('tx-print', Af), Bbp = div('tx-print', Bb);
  var Ash = div('tx-shade', Af), Abh = div('tx-shade', Ab), Bsh = div('tx-shade', Bf), Bbh = div('tx-shade', Bb);
  var crease = div('tx-crease', rig);
  // The print: the scrap's own map image (theme-images.ts recolours it per theme, so it is read when used).
  function print() {
    var img = (mc && getComputedStyle(mc).backgroundImage) || 'none';
    [Afp, Bbp].forEach(function (p) { p.style.backgroundImage = 'linear-gradient(color-mix(in srgb, var(--accent) 16%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--accent) 16%, transparent) 1px, transparent 1px), ' + img; });
  }
  var coverBox = div('tx-coverbox', Ab), coverClone = null, snap = null, snapBox = div('tx-snapbox', Bf);
  return {
    hide: [rig],
    hideCover: true,
    refreshAt: [0.6, 0.8],
    refresh: function () {
      if (snap) snap.remove();
      snap = inertClone(x.zs); snapBox.appendChild(snap);
      print();
      if (coverClone) { coverClone.remove(); coverClone = null; }
      if (!coverClone && x.cover) { coverClone = inertClone(x.cover); coverClone.style.left = '0'; coverClone.style.top = '0'; coverBox.appendChild(coverClone); }
    },
    draw: function (S, op, W, H, k) {
      var hw = W / 2, hh = H / 2, P = r2(W * 1.8) + 'px';
      var s1 = seg(op, 0.03, 0.46), s2 = seg(op, 0.46, 0.9);
      var a = 180 * (1 - s1), b = -180 * (1 - s2);
      // The packet starts centred on the panel (the scrap's spot) and the sheet slides as it opens.
      S.set(x.pg, 'translate', r2(hw / 2 * (1 - s2) * k) + 'px ' + r2(hh / 2 * (1 - s1) * k) + 'px');
      S.set(rig, 'display', 'block');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      S.set(foot, 'width', r2(hw * (1 + s2)) + 'px'); S.set(foot, 'height', r2(hh * (1 + s1)) + 'px');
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
      S.set(crease, 'width', W + 'px'); S.set(crease, 'height', H + 'px');
      S.set(crease, 'opacity', String(r2(s1 * (1 - seg(op, 0.88, 1)))));
      S.set(crease, 'backgroundSize', r2(hw * (1 + s2)) + 'px ' + r2(hh * (1 + s1)) + 'px');
    },
  };
}

// ---------------------------------------------------------------- writing: a leaf of the book turns over
function book(x) {
  var art = x.zp && x.zp.querySelector('img.sticker-art');
  var rig = div('tx-rig', x.pg);
  var L = div('tx-hinge', rig), Lf = div('tx-face tx-art', L), Lb = div('tx-face', L);
  var Lfs = div('tx-shade', Lf), Lbs = div('tx-shade', Lb);
  var gutter = div('tx-gutter', rig);
  var snapBox = div('tx-snapbox', Lb), snap = null;
  if (art) Lf.style.backgroundImage = 'url("' + art.currentSrc + '")';
  return {
    hide: [rig],
    refresh: function () { if (snap) snap.remove(); snap = inertClone(x.zs); snapBox.appendChild(snap); if (art) Lf.style.backgroundImage = 'url("' + (art.currentSrc || art.src) + '")'; },
    draw: function (S, op, W, H, k) {
      var hw = W / 2, P = r2(W * 1.8) + 'px';
      var t = seg(op, 0.05, 0.7), b = -180 * t;
      S.set(rig, 'display', 'block');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      // The page's right half lies under the leaf; once the leaf lands on the left, the whole page is real.
      S.set(x.zs, 'clipPath', t < 1 ? clipRect(hw, 0, W, H) : clipRect(0, 0, W, H));
      S.set(L, 'display', t < 1 ? 'block' : 'none');
      if (t < 1) {
        S.set(L, 'left', hw + 'px'); S.set(L, 'width', hw + 'px'); S.set(L, 'height', H + 'px');
        S.set(L, 'transformOrigin', '0 50%');
        S.set(L, 'transform', 'perspective(' + P + ') rotateY(' + r2(b) + 'deg)');
        // The leaf's front is the book art itself, cut out of the sticker exactly where it lies under the panel.
        if (art) {
          var ox = (art.offsetLeft - x.panel.offsetLeft) / k - hw, oy = (art.offsetTop - x.panel.offsetTop) / k;
          S.set(Lf, 'backgroundSize', r2(art.offsetWidth / k) + 'px ' + r2(art.offsetHeight / k) + 'px');
          S.set(Lf, 'backgroundPosition', r2(ox) + 'px ' + r2(oy) + 'px');
        }
        S.set(snapBox, 'width', W + 'px'); S.set(snapBox, 'height', H + 'px');
        var sh = Math.abs(Math.sin(b * PI / 180));
        S.set(Lfs, 'opacity', String(r2(0.4 * sh))); S.set(Lbs, 'opacity', String(r2(0.5 * sh)));
      }
      // The spine's shadow down the middle of the spread, fading as the page settles flat.
      S.set(gutter, 'width', W + 'px'); S.set(gutter, 'height', H + 'px');
      S.set(gutter, 'opacity', String(r2(seg(op, 0.05, 0.3) * (1 - seg(op, 0.72, 0.97)))));
    },
  };
}

// ---------------------------------------------------------------- timeline: a scroll rises out of the trophy
function scroll(x) {
  var rig = div('tx-rig', x.pg);
  var rl = div('tx-roll', rig), rr = div('tx-roll', rig);
  var et = div('tx-edge', rig), eb = div('tx-edge', rig);
  return {
    hide: [rig],
    draw: function (S, op, W, H, k) {
      var hs = 0.2 * H, cy = H / 2;
      var r0 = seg(op, 0, 0.12), u1 = seg(op, 0.1, 0.5), u2 = seg(op, 0.5, 0.93);
      var rise = (1 - r0) * 0.22 * H;
      var xw = (W / 2) * u1, x0 = W / 2 - xw, x1 = W / 2 + xw;
      var y0 = (cy - hs / 2) * (1 - u2) + rise, y1 = H - (H - cy - hs / 2) * (1 - u2) + rise;
      S.set(rig, 'display', 'block');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      S.set(x.zs, 'clipPath', clipRect(x0, y0, x1, y1));
      // The two rolls: one at each end of the ribbon, thinning out as the paper runs out.
      var d = 0.06 * W * Math.pow(1 - u1, 0.7) * r0, rh = hs * 1.14;
      [[rl, x0], [rr, x1]].forEach(function (p) {
        S.set(p[0], 'display', d > 0.5 ? 'block' : 'none');
        S.set(p[0], 'width', r2(d) + 'px'); S.set(p[0], 'height', r2(rh) + 'px');
        S.set(p[0], 'left', r2(p[1] - d / 2) + 'px'); S.set(p[0], 'top', r2(cy - rh / 2 + rise) + 'px');
      });
      // Lime edges and fold shading along the ribbon's top and bottom, gone once it has opened out.
      var eo = String(r2(seg(op, 0.06, 0.16) * (1 - u2)));
      [[et, y0, 'to bottom'], [eb, y1 - 0.08 * H, 'to top']].forEach(function (p) {
        S.set(p[0], 'display', 'block');
        S.set(p[0], 'left', r2(x0) + 'px'); S.set(p[0], 'width', r2(x1 - x0) + 'px');
        S.set(p[0], 'top', r2(p[1]) + 'px'); S.set(p[0], 'height', r2(0.08 * H) + 'px');
        S.set(p[0], 'opacity', eo);
      });
    },
  };
}

// ---------------------------------------------------------------- photos: the top photo flies into the album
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
    var r = win && offsetIn(win, x.pg);
    if (!r) { meas = null; return; }
    var im = win.querySelector('img');
    flyB.style.backgroundImage = im ? 'url("' + (im.currentSrc || im.src) + '")' : 'none';
    flyB.style.backgroundPosition = getComputedStyle(im || win).objectPosition || '50% 50%';
    meas = { win: win, r: r, items: pols.map(function (p) { return offsetIn(p, x.pg); }) };
  }
  return {
    hide: [rig],
    hideCover: true,
    refresh: function () { meas = null; },
    draw: function (S, op, W, H, k) {
      if (!meas) measure();
      S.set(rig, 'display', 'block');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      if (!meas) return;
      var q = seg(op, 0.12, 0.84), R = meas.r;
      // The lifted photo: from the whole panel (the stack's top photo) to its own polaroid's window.
      var fx = R.x * q, fy = R.y * q, fw = W + (R.w - W) * q, fh = H + (R.h - H) * q;
      var bump = Math.sin(PI * q);
      S.set(fly, 'display', op < 0.97 ? 'block' : 'none');
      S.set(fly, 'left', r2(fx) + 'px'); S.set(fly, 'top', r2(fy) + 'px');
      S.set(fly, 'width', r2(fw) + 'px'); S.set(fly, 'height', r2(fh) + 'px');
      S.set(fly, 'rotate', r2(-5 * bump) + 'deg');
      S.set(fly, 'boxShadow', '0 ' + r2(40 * bump) + 'px ' + r2(90 * bump) + 'px rgba(0,0,0,' + r2(0.55 * bump) + ')');
      S.set(fly, 'opacity', String(r2(1 - seg(op, 0.86, 0.96))));
      // Same photo, the album's own crop: swapped in mid-flight.
      S.set(flyB, 'opacity', String(r2(seg(op, 0.3, 0.6))));
      S.set(meas.win, 'visibility', op < 0.86 ? 'hidden' : '');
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
    draw: function (S, op, W, H, k) {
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
      S.set(flap, 'left', -H + 'px'); S.set(flap, 'top', -W + 'px');
      S.set(flap, 'width', (2 * W + H) + 'px'); S.set(flap, 'height', (2 * H + W) + 'px');
      S.set(flap, 'clipPath', poly(fl, H, W));
      // Shading runs across the fold: darkest along it, lighter toward the flap's tip.
      var c = (d + H + W) / Math.SQRT2, span = Math.max(40, Math.min(W, H) * 0.5);
      S.set(flap, 'backgroundImage', 'linear-gradient(135deg, transparent ' + r2(c - span) + 'px, rgba(255,255,255,.25) ' + r2(c - span * 0.25) + 'px, rgba(0,0,0,.22) ' + r2(c) + 'px, transparent ' + r2(c + 1) + 'px)');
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
  var ffs = svg(ff, ''), fbs = svg(fb, '');
  var FLAP = '0,0 100,0 100,68 50,92 0,68';
  poly(ffs, FLAP, 'var(--bg)', 'var(--accent)');
  poly(fbs, FLAP, 'color-mix(in srgb, var(--bg) 70%, #000)', 'var(--accent)');
  var words = div('tx-coverbox', ff), clone = null;
  var fsh = div('tx-shade', ff);
  ff.style.clipPath = fb.style.clipPath = 'polygon(0 0, 100% 0, 100% 68%, 50% 92%, 0 68%)';
  return {
    hide: [rig],
    hideCover: true,
    refresh: function () {
      if (clone) clone.remove(); if (x.cover) { clone = inertClone(x.cover); clone.style.cssText = 'position:absolute;left:0;top:0;width:' + x.cover.offsetWidth + 'px;height:' + x.cover.offsetHeight + 'px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;color:var(--accent-ink)'; words.appendChild(clone); }
    },
    draw: function (S, op, W, H, k) {
      var P = r2(W * 1.8) + 'px';
      var lines0 = seg(op, 0, 0.14), open = seg(op, 0.1, 0.4), rise = seg(op, 0.36, 0.66), land = seg(op, 0.62, 0.98);
      var drop = seg(op, 0.6, 0.95);
      S.set(rig, 'display', 'block');
      S.set(rig, 'width', W + 'px'); S.set(rig, 'height', H + 'px');
      // The envelope parts all drop away together at the end.
      var dy = r2(1.3 * H * drop * drop) + 'px';
      [back, pocket, flap].forEach(function (e) { S.set(e, 'translate', '0 ' + dy); S.set(e, 'width', W + 'px'); S.set(e, 'height', H + 'px'); });
      // Lines draw in over the stamp's face (the face itself stays: the flap's outside is the same colour).
      S.set(pocket, 'opacity', String(r2(lines0)));
      S.set(back, 'opacity', String(r2(lines0)));
      S.set(ffs, 'opacity', String(r2(lines0)));
      S.set(flap, 'display', 'block');
      S.set(flap, 'transformOrigin', '50% 0');
      var a = 180 * open;
      S.set(flap, 'transform', 'perspective(' + P + ') rotateX(' + r2(a) + 'deg)');
      S.set(fsh, 'opacity', String(r2(0.4 * Math.sin(a * PI / 180))));
      S.set(words, 'transform', 'scale(' + r2(1 / k * 1000) / 1000 + ')');
      // Once open, the flap's inside lies behind the letter.
      S.set(flap, 'zIndex', a > 90 ? '1' : '4');
      // The letter (the page): tucked in the envelope, slides up out of it, then comes forward and fills the frame.
      var sc = 0.86 + 0.14 * land, y = (0.1 * H - 0.62 * H * rise) * (1 - land);
      S.set(x.zs, 'position', 'relative');
      S.set(x.zs, 'zIndex', '2');
      S.set(x.zs, 'transformOrigin', '50% 0');
      S.set(x.zs, 'transform', 'translate(0, ' + r2(y + (1 - sc) * 0.5 * H * (1 - land)) + 'px) scale(' + r2(sc * 1000) / 1000 + ')');
      S.set(x.zs, 'boxShadow', rise > 0 ? '0 20px 60px rgba(0,0,0,' + r2(0.45 * rise * (1 - land)) + ')' : '');
      S.set(x.zs, 'visibility', open > 0.3 ? '' : 'hidden');
    },
  };
}

var BUILD = { projects: tama, map: map, writing: book, timeline: scroll, photos: photos, guestbook: note, contact: envelope };

// One object transition per page. Returns { page(op, w, h, cover), destroy() }.
export function objectTx(key, pg, cover) {
  var mk = BUILD[key];
  if (!mk || !pg || !pg.querySelector('.zs')) return null;
  var x = context(pg, cover), b = mk(x), S = Styler(), prev = 0;
  function rest(op) {
    S.reset();
    pg.classList.remove('tx-obj-on');
    b.hide.forEach(function (e) { e.style.display = 'none'; });
    var o = op >= 1 ? '1' : '0';
    if (pg.style.opacity !== o) pg.style.opacity = o;
  }
  rest(0);
  return {
    hideCover: !!b.hideCover,
    page: function (op, W, H) {
      var mid = op > 0 && op < 1;
      if (!mid) { rest(op); prev = op; return; }
      // Starting from rest (either end): refresh clones / measurements so they match the page as it is now.
      // Also at set points on the way in, for content that loads late (the Places map's tiles).
      var again = (b.refreshAt || []).some(function (t) { return prev < t && op >= t; });
      if (((prev <= 0 || prev >= 1) || again) && b.refresh) b.refresh();
      prev = op;
      if (!pg.classList.contains('tx-obj-on')) pg.classList.add('tx-obj-on');
      var k = x.panel.offsetWidth / W;
      S.set(pg, 'opacity', '1');
      S.set(x.zs, 'clipPath', clipRect(0, 0, W, H));
      b.draw(S, op, W, H, k);
    },
    destroy: function () {
      rest(0);
      pg.style.opacity = '';
      var all = pg.querySelectorAll('.tx-o');
      Array.prototype.forEach.call(all, function (e) { e.remove(); });
      Array.prototype.forEach.call(x.panel.querySelectorAll(':scope > .tx-o'), function (e) { e.remove(); });
    },
  };
}
