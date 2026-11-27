import { inertClone } from './zoom-tx-object.js';

// GPU warm-up for the section transitions (called once at idle by zoom-camera.js prewarm()).
// Chrome's GPU rasteriser (Skia Graphite) compiles a drawing program the first time it meets each kind of draw (a
// 5-stop gradient, an image under a gradient mask, an anti-aliased rotated quad, a path in a multisampled layer...),
// and the first flight into a section met ~15 of them at once: 0.3-1.3 s of compiles, seen as 50-400 ms freezes.
// This draws the transitions' own kinds of draws for a few frames, invisibly, so those compiles happen while idle.
// The sheet is its own layer at 1% opacity (will-change: opacity): its contents raster at full strength, which is what
// a flight draws. Opacity on the elements themselves would fold into each draw and compile different programs.
// Two sub-layers: one with only boxes, one with paths (SVG / clip-path polygons), which Chrome rasters multisampled;
// the same draw in each needs its own program. Each kind also appears at part opacity, as the builders fade things.

function html(src) {
  const img = (style) => (src ? `<img alt="" src="${src}" style="position:absolute;object-fit:cover;${style}">` : '');
  // The transitions' real classes (styles/transitions.css), shown and sized here.
  const B = 'position:absolute;display:block;';
  const boxes = `
    <div class="tx-scan" style="${B}left:2%;top:4%;width:40%;height:30%"></div>
    <div class="tx-scan" style="${B}left:45%;top:4%;width:30%;height:20%;opacity:.6"></div>
    <div class="tx-lcdgrid" style="${B}left:2%;top:40%;width:20%;height:20%;background-size:6px 6px"></div>
    <div class="tx-shade" style="${B}left:25%;top:40%;width:20%;height:25%;opacity:1"></div>
    <div class="tx-shade" style="${B}left:50%;top:40%;width:20%;height:25%;opacity:.4"></div>
    <div class="tx-crease" style="${B}left:2%;top:66%;width:30%;height:30%;background-size:50% 50%"></div>
    <div class="tx-print" style="${B}left:35%;top:66%;width:25%;height:30%"></div>
    <div class="tx-foot" style="${B}left:64%;top:66%;width:25%;height:25%;background:var(--bg)"></div>
    <div class="tx-flap" style="${B}left:75%;top:30%;width:20%;height:30%;transform:rotate(-8deg)"></div>
    <div style="${B}left:30%;top:20%;width:40%;height:40%;background:var(--bg);box-shadow:0 20px 60px rgba(0,0,0,.3)"></div>
    <div style="${B}left:10%;top:10%;width:25%;height:25%;background:var(--bg);transform:rotate(6deg)"></div>
    <div style="${B}left:40%;top:30%;width:25%;height:25%;background:var(--accent);transform:rotate(-4deg);opacity:.5"></div>
    <div style="${B}left:8%;top:30%;width:30%;height:40%;perspective:1800px"><div style="${B}inset:0;transform-style:preserve-3d;transform:rotateY(35deg)">
      <div style="${B}inset:0;overflow:hidden;backface-visibility:hidden;background:var(--bg)">${img('inset:0;width:100%;height:100%')}</div>
      <div style="${B}inset:0;backface-visibility:hidden;transform:rotateY(180deg);background:#333"></div></div></div>
    <div style="${B}left:55%;top:50%;width:30%;height:40%;perspective:1800px"><div style="${B}inset:0;transform-origin:50% 0;transform:rotateX(60deg);background:var(--bg)"></div></div>
    ${img('left:60%;top:8%;width:30%;height:35%;transform:rotate(3deg)')}
    ${img('left:62%;top:45%;width:25%;height:30%;opacity:.5')}
    ${img('left:30%;top:5%;width:20%;height:25%;border-radius:14px')}
    ${img('left:30%;top:45%;width:20%;height:25%;border-radius:14px;opacity:.5')}
    ${img('left:80%;top:5%;width:15%;height:20%;clip-path:inset(0 0 8% 0);opacity:.5')}
    ${img('left:80%;top:50%;width:15%;height:20%;clip-path:inset(0 round 10px)')}
    ${img('left:5%;top:70%;width:25%;height:25%;-webkit-mask-image:linear-gradient(#000,transparent);mask-image:linear-gradient(#000,transparent)')}
    <div style="${B}left:35%;top:72%;width:30%;height:20%;background:linear-gradient(90deg,transparent 30%,rgba(0,0,0,.85) 30%,rgba(0,0,0,.85) 40%,transparent 40%)"></div>
    <div style="${B}left:70%;top:72%;width:25%;height:20%;background:linear-gradient(135deg,transparent 40px,rgba(255,255,255,.25) 60px,rgba(0,0,0,.22) 70px,transparent 71px)"></div>`;
  const paths = `
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" style="${B}inset:0;width:100%;height:100%">
      <polygon points="0,0 100,0 100,100 0,100" fill="color-mix(in srgb, var(--bg) 78%, #000)"/>
      <polygon points="0,34 50,60 100,34 100,100 0,100" fill="var(--bg)"/>
      <path d="M0,100 L50,60 L100,100" fill="none" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/>
      <polygon points="0,0 100,0 100,68 50,92 0,68" fill="var(--bg)" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    </svg>
    <div style="${B}inset:10%;clip-path:polygon(0 0,100% 0,100% 68%,50% 92%,0 68%);background:color-mix(in srgb, var(--bg) 70%, #000)"></div>
    <div style="${B}inset:20%;perspective:1800px"><div style="${B}inset:0;transform-origin:50% 0;transform:rotateX(70deg);clip-path:polygon(0 0,100% 0,100% 68%,50% 92%,0 68%);background:var(--bg)"></div></div>
    <div class="tx-shade" style="${B}left:30%;top:30%;width:30%;height:30%;opacity:.4"></div>
    <div class="tx-scan" style="${B}left:5%;top:5%;width:30%;height:20%"></div>
    <div style="${B}left:60%;top:60%;width:25%;height:25%;background:var(--accent);transform:rotate(5deg)"></div>
    <div style="${B}left:62%;top:20%;width:25%;height:25%;background:var(--bg);box-shadow:0 20px 60px rgba(0,0,0,.3)"></div>
    ${img('left:5%;top:60%;width:25%;height:30%;transform:rotate(-3deg)')}
    ${img('left:35%;top:62%;width:20%;height:25%;opacity:.5')}`;
  // The Places map (Leaflet, built on first open): its tiles under the theme's colour filter and colour-blend overlay
  // (global.css, .places-map), the costliest page to open the first time (~1 s of compiles).
  const tile = (x, y) => img(`left:${x}%;top:${y}%;width:50%;height:50%;object-fit:fill;transform:translate3d(0,0,0)`);
  const map = `
    <div class="places-map" style="position:absolute;left:5%;top:5%;width:60%;height:60%;min-height:0">
      <div class="leaflet-tile-pane" style="position:absolute;inset:0"><div style="position:absolute;inset:0;transform:translate3d(0,0,0) scale(1.02)">
        ${tile(0, 0)}${tile(50, 0)}${tile(0, 50)}${tile(50, 50)}</div></div>
    </div>`;
  const L = 'position:absolute;inset:0;will-change:transform;';
  return `<div style="${L}">${boxes}</div><div style="${L}">${paths}</div><div style="${L}">${map}</div>`;
}

// One invisible full-screen sheet: its own layer at 1% opacity, so what is in it rasters at full strength, at
// screen scale (as in a flight). Waits for its images (up to 1.5 s), draws a few frames, removes itself, calls done().
// Returns abort(), which removes it at once (any camera frame calls it first).
function warmShow(fill, done) {
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.inert = true;
  box.style.cssText = "position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483646;pointer-events:none;opacity:.01;will-change:opacity;overflow:hidden;contain:strict";
  fill(box);
  // Inside #zm-root, so the page styles scoped to it apply.
  (document.getElementById("zm-root") || document.body).appendChild(box);
  let live = true, n = 0;
  const end = () => { if (!live) return; live = false; box.remove(); };
  const imgs = Array.from(box.querySelectorAll("img"));
  const t0 = performance.now();
  (function frame() {
    if (!live) return;
    const loaded = imgs.every((im) => im.complete);
    if (!loaded && performance.now() - t0 < 1500) { setTimeout(frame, 100); return; }
    if (++n < 4) { requestAnimationFrame(frame); return; }
    end();
    done();
  })();
  return end;
}

// The transitions' own kinds of draws, and the Places map stand-in.
export function warmTransitions(done) {
  const pic = document.querySelector("#zm-world img[src]");
  return warmShow((box) => { box.innerHTML = html(pic ? pic.currentSrc || pic.src : ""); }, done);
}

// A copy of one section page at full screen size: its rounded cards, gradients, images, blend modes and filters.
// (Drawn where it sits in the zoomed-out collage, its corner radii shrink below a pixel and it draws plain rects:
// other programs.)
export function warmPage(pg, done) {
  return warmShow((box) => {
    const c = inertClone(pg);
    c.classList.remove("is-held");
    c.style.left = "0"; c.style.top = "0"; c.style.transform = "none";
    c.style.opacity = "1"; c.style.contentVisibility = "visible"; c.style.willChange = "";
    c.querySelectorAll("img[loading=lazy]").forEach((im) => { im.loading = "eager"; });
    box.appendChild(c);
  }, done);
}
