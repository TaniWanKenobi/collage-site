// Hover look for the collage pieces, picked with ?hover= (the Looks picker's "Hover" group):
//   tilt     (default)  the piece lifts and tilts 2deg (global.css .zm-lift, Model3D.astro); nothing here runs
//   preview             hovering a piece plays the first moment of its own object transition (zoom-tx-object.js)
//                       instead: the book's leaf lifts, the map's bottom fold starts to open, the trophy's seam
//                       parts, the sticky note's corner curls, the envelope's flap lifts, the top photo lifts off the
//                       stack, the Tamagotchi's screen blanks and a refresh line starts down it
// The preview is not a separate animation: it is the object transition itself, held at a small progress POSE[k]
// (the camera draws page k at max(its own op, the hover amount x POSE[k])). So it is pixel for pixel the start of
// the real transition, and scrolling or clicking in carries on from it with no jump: the camera's op passes the
// pose and takes over. Mouse-out eases back to rest. The hover amount eases over MS on a rAF loop that runs only
// while it moves; the camera redraws just that page each frame (redraw(k)), so idle costs nothing.
// Mouse / pen only (no touch: its hover sticks), not on reduced motion, only with the object transition, and only
// starts near the overview (where the tilt would; .zm-lift). Clicking a previewing piece holds the pose through the
// flight, so the page grows out of it even if the pointer slips off the piece on the way.
import '../styles/hover-preview.css';

// Each piece's preview pose: the object transition's progress op (0..1) it is held at while hovered.
var POSE = {
  projects: 0.2, // the LCD has blanked and the refresh line is starting down the screen
  map: 0.14, // the bottom panel swings up off the folded packet, about 30deg
  writing: 0.155, // the right-hand leaf lifts and turns about 17deg
  timeline: 0.16, // the seam, the halves parted by a few px and swung a few degrees (the WINS tape fades)
  photos: 0.3, // the top photo lifts (shadow, a slight turn) and the stack starts to fan under it
  guestbook: 0.2, // the bottom-right corner curls up
  contact: 0.2, // the envelope's lines are drawn and the flap lifts about 40deg
};
var MS = 350;

var clamp = function (v, a, b) { return Math.min(b, Math.max(a, v)); };
var ease = function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
var now = function () { return performance.now(); };
var modeOf = function (search) { return new URLSearchParams(search).get('hover') === 'preview' ? 'preview' : 'tilt'; };

// o: { order, world, redraw(k), tx() -> the live transition api (zoom-tx.js), reduce() }
export function initHoverPreview(o) {
  var mode = modeOf(location.search);
  var fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  var S = {}, raf = 0;
  o.order.forEach(function (k) { S[k] = { from: 0, to: 0, t0: 0, dur: MS, v: 0, over: 0, latch: null }; });

  var on = function () { return mode === 'preview' && o.tx().name === 'object' && !o.reduce() && fine.matches; };
  // CSS hook: the tilt / lift is switched off while the preview is the hover look.
  function mark() {
    var v = on() ? 'preview' : 'tilt';
    if (document.documentElement.getAttribute('data-piece-hover') !== v) document.documentElement.setAttribute('data-piece-hover', v);
  }

  function aim(k, to) {
    var s = S[k];
    if (s.to === to) return;
    // Retarget from where it is now, over the share of MS the remaining distance needs (a quick in-and-out eases
    // back from wherever it got to, not from the full pose).
    s.from = s.v; s.to = to; s.t0 = now();
    s.dur = MS * Math.max(0.35, Math.abs(to - s.from));
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function tick() {
    raf = 0;
    var busy = false;
    o.order.forEach(function (k) {
      var s = S[k];
      if (s.v === s.to) return;
      var t = clamp((now() - s.t0) / s.dur, 0, 1);
      s.v = t >= 1 ? s.to : s.from + (s.to - s.from) * ease(t);
      o.redraw(k);
      if (s.v !== s.to) busy = true;
    });
    if (busy) raf = requestAnimationFrame(tick);
  }
  // Drop every preview at once (the look or the transition was switched, or reduced motion came on).
  function clearAll() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    o.order.forEach(function (k) { var s = S[k]; s.latch = null; s.over = 0; if (s.v || s.to) { s.v = s.from = s.to = 0; o.redraw(k); } });
  }
  // What the pointer wants for piece k now: preview while over it and near the overview (the camera's .zm-lift).
  function want(k) {
    var s = S[k];
    if (s.latch) return;
    aim(k, s.over > 0 && on() && (s.v > 0 || o.world.classList.contains('zm-lift')) ? 1 : 0);
  }

  o.order.forEach(function (k) {
    var targets = Array.prototype.slice.call(o.world.querySelectorAll('[data-jump="' + k + '"], .m3d--world[data-morph="' + k + '"]'));
    targets.forEach(function (el) {
      el.addEventListener('pointerenter', function (e) { if (e.pointerType === 'touch') return; S[k].over++; want(k); });
      el.addEventListener('pointerleave', function (e) { if (e.pointerType === 'touch') return; S[k].over = Math.max(0, S[k].over - 1); want(k); });
      // A click flies to the page: hold the pose until the flight is over (the camera's op takes over from it).
      // No flight (the page is already open, or a flight is under way): the camera sends no frames, so let go here.
      el.addEventListener('click', function () {
        var s = S[k];
        if (!(s.v > 0)) return;
        var l = s.latch = { seen: false };
        setTimeout(function () { if (s.latch === l && !l.seen) { s.latch = null; want(k); } }, 250);
      });
    });
  });

  window.addEventListener('zoomcam', function (e) {
    var c = e.detail || {};
    o.order.forEach(function (k) {
      var s = S[k];
      if (s.latch) {
        if (c.flying) s.latch.seen = true;
        else if (s.latch.seen) { s.latch = null; want(k); }
        return;
      }
      // Zoomed toward another piece: let this one's preview go (the target's own op carries its preview on).
      if (s.to > 0 && c.zoom > 0.3 && c.key !== k) aim(k, 0);
    });
  });

  window.addEventListener('looks:change', function (e) {
    var d = e.detail || {};
    if (d.key === 'hover') mode = d.value === 'preview' ? 'preview' : 'tilt';
    if (d.key !== 'hover' && d.key !== 'tx') return;
    // The camera's own listener swaps the transition; read it once that has run.
    setTimeout(function () { mark(); if (!on()) clearAll(); }, 0);
  });
  var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  var onMq = function () { mark(); if (!on()) clearAll(); };
  if (mq.addEventListener) { mq.addEventListener('change', onMq); fine.addEventListener('change', onMq); }
  mark();

  return {
    // The progress the camera draws page k at: its own op, or the hover pose while that is further along.
    op: function (k, op) {
      var s = S[k];
      if (!s || !s.v || !(POSE[k] > 0)) return op;
      return Math.max(op, s.v * POSE[k]);
    },
  };
}
