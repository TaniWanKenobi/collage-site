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

function html(src, off) {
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
  // (?wfx) html(src, t): only the boxes and paths again under transform t, as a sheet of its own (see warmTransitions).
  if (off) return `<div style="${L}"><div style="${B}inset:0;transform-origin:0 0;transform:${off}">${boxes}</div></div>`
    + `<div style="${L}"><div style="${B}inset:0;transform-origin:0 0;transform:${off}">${paths}</div></div>`;
  const rr = CORE2 ? rounded(src, B) : '';
  return `<div style="${L}">${boxes}</div><div style="${L}">${paths}</div><div style="${L}">${map}</div>`
    + (rr ? `<div style="${L}">${rr}</div><div style="${L}transform:translateZ(0) scale(.913)">${rr}</div>` : '');
}

// OFF by default; ?wfx=1 turns on. It halves the wheel stutter (dropped frames 59 -> 33 avg, worst frame ~170 -> 90 ms,
// cold), but (1) it adds ~1.2 s of long frames in the first 15 s after load (the extra compiles, while the page is
// idle), and (2) in ~5 of 17 test loads the Breadboard card image on /projects rastered slightly differently (max
// 60/255 per channel, persistent; 0 of 8 with it off), cause not found. So it stays off until that is understood.
// The sheet's boxes sit on whole pixels at scale 1, but in a flight the same elements land on fractional
// pixels at every zoom, and Graphite draws those with other programs: an anti-aliased rect step (AnalyticRRect /
// PerEdgeAAQuad) instead of the pixel-aligned one, and blurs (box-shadows) with a kernel sized to the blur in screen px,
// so each zoom range has its own blur program. Traced in a wheel test 22 s after load (sheet done): the Projects
// close compiled `AnalyticRRect + LinearGradient8` (.tx-scan, 354 ms) and `2DBlur28` (its glow, 40 ms) mid-scroll, the
// 467 ms frame. So the boxes and paths are drawn again on fractional pixels at a few scales (x0.08 .. x1.71: blur kernels from ~2 px to ~40 px).
const WFX = typeof location !== 'undefined' && /[?&]wfx=1(&|$)/.test(location.search);
const OFF = ['translate(.31px,.27px) scale(.08)', 'translate(.43px,.19px) scale(.25)', 'translate(.37px,.41px) scale(.61)', 'translate(.29px,.63px) scale(1.07)', 'translate(.53px,.17px) scale(1.71)'];

// ?core=2: the Places map as the display compositor draws it when the page lands: its Leaflet panes are layers inside
// the map's 4px rounded clip, under the theme's filter, with the colour-blend ::after and fading tiles over them. Those
// composite programs (blend on a rounded clip 0.31 s, rounded-clip quads ~0.1 s each, the filter chains ~0.05 s) were
// compiled at landing; here every piece is its own layer, in a sheet that is one render pass at 1% (filter: opacity).
function mapLayers(src) {
  const tile = (x, y, st) => `<img alt="" src="${src}" style="position:absolute;left:${x}%;top:${y}%;width:50%;height:50%;object-fit:fill;transform:translate3d(0,0,0);will-change:transform;${st || ''}">`;
  const map = (l, t, op) => `<div class="places-map" style="position:absolute;left:${l}%;top:${t}%;width:40%;height:40%;min-height:0;will-change:transform${op ? ';opacity:' + op : ''}">`
    + `<div class="leaflet-tile-pane" style="position:absolute;inset:0;will-change:transform"><div style="position:absolute;inset:0;transform:translate3d(0,0,0) scale(1.02);will-change:transform">`
    + `${tile(0, 0)}${tile(50, 0, 'opacity:.5')}${tile(0, 50, 'mix-blend-mode:plus-lighter;opacity:.6')}${tile(50, 50)}</div></div>`
    + `<div style="position:absolute;left:10%;top:10%;width:20%;height:20%;background:var(--accent);will-change:transform"></div></div>`;
  const F = ['grayscale(1) brightness(.48) contrast(2.6)', 'grayscale(1) brightness(.48) contrast(2.6) sepia(.55) hue-rotate(212deg) saturate(1.9)', 'grayscale(1) brightness(1.15) contrast(1.6)'];
  const box = (l, t, st) => `<div style="position:absolute;left:${l}%;top:${t}%;width:15%;height:20%;${st}">`;
  const plain = (l, t, f) => box(l, t, 'border-radius:4px;overflow:hidden;will-change:transform;background:var(--bg)') + `<div style="position:absolute;inset:0;will-change:transform;filter:${f}">${tile(0, 0)}${tile(50, 50)}</div></div>`;
  const flat = (l, t, f) => box(l, t, `filter:${f}`) + `<img alt="" src="${src}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:fill"></div>`;
  const scl = (l, t, f) => box(l, t, 'border-radius:4px;overflow:hidden;will-change:transform;transform:scale(1.173) translate(.3px,.6px)')
    + `<div style="position:absolute;inset:0;will-change:transform;transform:translate3d(.4px,0,0) scale(1.02);filter:${f}">${tile(0, 0)}</div>`
    + `<div style="position:absolute;inset:20%;will-change:transform;background:var(--accent)"></div></div>`;
  return F.map((f, i) => flat(2 + i * 16, 78, f) + scl(50 + i * 16, 78, f) + plain(50 + i * 16, 55, f)).join('') + map(2, 2) + map(50, 2, '.6')
    + `<div style="position:absolute;left:2%;top:50%;width:40%;height:40%;transform:scale(1.37);transform-origin:0 0;will-change:transform">${map(0, 0)}</div>`;
}

// ?core=2: the same kinds of draws on rounded (or rotated) boxes. Graphite draws those with another program (its
// AnalyticRRect step), so the warm-ups above, on square boxes, never compiled it: cold-flight traces showed it compiled
// mid-flight (Wins doors' shade gradient: 0.5-0.8 s; Places: a 4-stop gradient 0.47 s and the recoloured tiles 0.27 s).
// Gradients of 2-4 stops and with implicit end stops, map-like tiles under each theme's filter in a 4px rounded clip
// with the colour-blend layer over them, also with layers inside the clip. Twice, the second at a fractional scale.
const CORE2 = typeof location !== 'undefined' && !/[?&]core=[01](&|$)/.test(location.search);
function rounded(src, B) {
  const grads = ['linear-gradient(90deg, transparent, rgba(0,0,0,.55))', 'linear-gradient(90deg, transparent 30%, rgba(0,0,0,.55) 46%, transparent 46%)',
    'linear-gradient(90deg, transparent 30%, rgba(0,0,0,.85) 30%, rgba(0,0,0,.85) 40%, transparent 40%)',
    'linear-gradient(135deg, transparent 40px, rgba(255,255,255,.25) 60px, rgba(0,0,0,.22) 70px, transparent 71px)'];
  const rr = (l, t, r) => grads.map((g, i) => `<div style="${B}left:${l + i * 6}%;top:${t}%;width:5%;height:12%;border-radius:${r}px;background:${g}"></div>`).join('');
  const pic = (st) => (src ? `<img alt="" src="${src}" style="position:absolute;${st}">` : '');
  const card = (l, t) => `<div style="${B}left:${l}%;top:${t}%;width:18%;height:22%;border-radius:4px;overflow:hidden;isolation:isolate;background:var(--bg)">`;
  const blend = `<div style="${B}inset:0;background:var(--surface);mix-blend-mode:color"></div></div>`;
  const tiles = (l, t, f) => card(l, t) + `<div style="${B}inset:0;${f}">${pic('inset:0;width:100%;height:100%;object-fit:cover')}</div>` + blend
    + pic(`left:${l}%;top:${t + 24}%;width:18%;height:12%;object-fit:cover;border-radius:4px;mix-blend-mode:color`)
    + card(l, t + 58) + `<div style="${B}inset:0;transform:translate3d(0,0,0);${f}">${pic('left:-3px;top:-2px;width:110%;height:100%;object-fit:fill;transform:translate3d(0,0,0) scale(1.02)')}`
    + `<div style="${B}left:10%;top:10%;width:30%;height:30%;background:var(--accent)"></div>${pic('left:40%;top:40%;width:40%;height:40%;mix-blend-mode:plus-lighter')}</div>` + blend;
  const flt = ['filter:grayscale(1) brightness(.48) contrast(2.6)', 'filter:grayscale(1) brightness(.48) contrast(2.6) sepia(.55) hue-rotate(212deg) saturate(1.9)', 'filter:grayscale(1) brightness(1.15) contrast(1.6)'];
  return rr(2, 4, 4) + rr(2, 20, 14) + `<div style="${B}left:2%;top:36%;width:30%;height:20%;transform:scale(1.37) rotate(.4deg);transform-origin:0 0">${rr(0, 0, 4)}</div>`
    + flt.map((f, i) => tiles(40 + i * 19, 4, f)).join('');
}

// One invisible full-screen sheet: its own layer at 1% opacity, so what is in it rasters at full strength, at
// screen scale (as in a flight). Waits for its images (up to 1.5 s), draws a few frames, removes itself, calls done().
// Returns abort(), which removes it at once (any camera frame calls it first).
function warmShow(fill, done, fx) {
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.inert = true;
  box.style.cssText = "position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483646;pointer-events:none;overflow:hidden;contain:strict;"
    + (fx === "cx" ? "" : fx ? "filter:opacity(.01);will-change:filter" : "opacity:.01;will-change:opacity");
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
  const src = pic ? pic.currentSrc || pic.src : "";
  // ?core=2: then the Places map's composite layers (mapLayers), as a second sheet; abort() stops whichever is up.
  // (?wfx) The fractional-pixel copies go one scale per sheet, each after the last: as one big sheet they compiled ~2 s
  // of programs in one go, a GPU stall long enough to freeze the spinning models while the page sat idle.
  const steps = [(d) => warmShow((box) => { box.innerHTML = html(src); }, d)];
  if (WFX) OFF.forEach((t) => steps.push((d) => warmShow((box) => { box.innerHTML = html(src, t); }, d)));
  if (CORE2 && src) steps.push((d) => warmShow((box) => { box.innerHTML = mapLayers(src); }, d, true));
  if (CORE2 && src && WFX) steps.push((d) => warmShow((box) => composite(box, src), d, "cx"));
  let i = 0, stop = () => {};
  const next = () => { if (i < steps.length) stop = steps[i++](next); else done(); };
  next();
  return () => stop();
}

// (?wfx) The display compositor's own programs. When a page opens, its layers are drawn into the screen's render pass
// inside the panel's rounded clip, partly faded (the page is one render surface at opacity < 1) and on fractional
// pixels: rounded / anti-aliased / pixel-aligned quads of a tile or of a render surface, with and without the clip,
// faded and opaque. None of that is in the sheets above (each sheet is itself one faded render surface, so everything in
// it is drawn into an offscreen pass, which has other programs). Traced: 4-5 of these compiled as Projects opened,
// 43-187 ms each. Here each kind is a small layer straight in the screen's pass: faded ones at 1% opacity, opaque ones
// showing an image whose pixels are all but transparent (alpha 1/255, noise so it is not taken for one flat colour).
let faint = "";
function faintImg() {
  if (faint) return faint;
  const c = document.createElement("canvas"); c.width = c.height = 32;
  const g = c.getContext("2d"), d = g.createImageData(32, 32);
  for (let i = 0; i < d.data.length; i += 4) { d.data[i] = (i * 37) & 255; d.data[i + 1] = (i * 91) & 255; d.data[i + 2] = (i * 13) & 255; d.data[i + 3] = 1; }
  g.putImageData(d, 0, 0);
  return (faint = c.toDataURL());
}
function composite(box, src) {
  const f = faintImg(), P = "position:absolute;width:48px;height:36px;";
  const lay = (st, inner) => `<div style="${P}will-change:transform;${st}">${inner || ""}</div>`;
  const pic = (u, st) => `<img alt="" src="${u}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;${st || ""}">`;
  // A render surface: a faded box with two layers inside.
  const surf = (st, u) => `<div style="${P}opacity:.01;will-change:opacity;${st}">${lay("left:0;top:0", pic(u))}${lay("left:6px;top:4px", pic(u))}</div>`;
  const clip = (l, inner) => `<div style="position:absolute;left:${l}px;top:0;width:60px;height:46px;border-radius:6px;overflow:hidden;will-change:transform">${inner}</div>`;
  const xf = ["", "transform:translate(.37px,.41px)", "transform:translate(.29px,.63px) rotate(.4deg)", "border-radius:5px;overflow:hidden"];
  let h = "", x = 0;
  for (const t of xf) {
    for (const u of [src, f]) {
      const fade = u === src ? "opacity:.01;" : ""; // the real image only faded; the faint one also opaque
      h += `<div style="position:absolute;left:${x}px;top:0">` + surf(t, u) + lay(fade + t, pic(u)) + "</div>";
      h += clip(x + 60, surf(t, u) + lay(fade + t, pic(u)));
      x += 130;
    }
  }
  box.innerHTML = h;
}

// A copy of one section page at full screen size: its rounded cards, gradients, images, blend modes and filters.
// (Drawn where it sits in the zoomed-out collage, its corner radii shrink below a pixel and it draws plain rects:
// other programs.)
// ?wew: every page in one invisible box at once (the early warm-up at load, zoom-camera.js prewarm).
export function warmPages(pgs, done) {
  return warmShow((box) => { pgs.forEach((pg) => fillPage(box, pg)); }, done);
}
export function warmPage(pg, done) {
  return warmShow((box) => fillPage(box, pg), done);
}
function fillPage(box, pg) {
  {
    const c = inertClone(pg);
    c.classList.remove("is-held");
    c.style.left = "0"; c.style.top = "0"; c.style.transform = "none";
    c.style.opacity = "1"; c.style.contentVisibility = "visible"; c.style.willChange = "";
    c.querySelectorAll("img[loading=lazy]").forEach((im) => { im.loading = "eager"; });
    box.appendChild(c);
    // (?wfx) And once more on fractional pixels at a smaller scale, as a flight draws it (see WFX above).
    // Each in its own layer: a layer whose tiles also hold paths is rastered multisampled, with other programs again.
    if (WFX) ["translate(.37px,.41px) scale(.62)", "translate(.21px,.33px) scale(.1)"].forEach((t) => {
      const w = document.createElement("div");
      w.style.cssText = "position:absolute;inset:0;will-change:transform";
      const i = document.createElement("div");
      i.style.cssText = "position:absolute;inset:0;transform-origin:0 0;transform:" + t;
      i.appendChild(c.cloneNode(true));
      w.appendChild(i);
      box.appendChild(w);
    });
  }
}
