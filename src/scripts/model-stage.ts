// One WebGL renderer for every 3D model on the home page (lazy-loaded by models-boot.js).
// Each slot is drawn into an offscreen buffer and copied into the slot's own 2D canvas, so models keep
// their place in the collage's stacking order while the page holds a single GL context.
// World slots follow the zoom camera (window.__zoomCam + "zoomcam" event): they render only while on
// screen and no section page is open, at a pixel ratio that tracks the camera zoom so they stay sharp.
// Cost control (a weak laptop GPU was spending most of every frame here):
//  - meshes decode in meshopt's Web Workers, and each .glb is fetched only once a slot first wants to draw;
//  - drags, hover and damping draw every display frame; the idle spin draws at 30 fps (every other frame at 60 Hz,
//    an even cadence), woken by a timer, so there is no animation frame between spin frames and none at all once
//    everything is settled; a machine where a draw is really expensive spins slower (under ~25% of the main thread);
//  - while the zoom camera moves, slots keep their last frame (CSS scales it) and re-render sharp at rest,
//    so scroll and fly-to frames carry no WebGL work and no canvas reallocations;
//  - every shader compiles in parallel without blocking the page.
// Look: "cel + ink" (src/scripts/toon.js): the models carry baked crease lines, AO and palette colours
// (scripts/models/stylize-bake.mjs), and two tiny shaders with their own lighting draw them. No lights, no
// environment map, one draw per model plus one for its lines and one for its contact shadow.
import { WebGLRenderer, Scene, PerspectiveCamera, Box3, Vector3, Sphere, SRGBColorSpace, MathUtils, Group, Matrix4, type Object3D, type Mesh } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { worldRect, onScreen } from './slot-view.js';
import { prepare, applyStyle, contactBlob, setLineFade, setThemeColors, setBlobColor, DEFAULT_STYLE } from './toon.js';
import { readTheme, onTheme, rgbOf, rgba, DEFAULT_THEME, type Theme } from './theme-vars';

type Kind = 'world' | 'page' | 'flow';
// key/prog: which piece the camera is heading for, and how far into it (0 = overview, 1 = landed).
interface Cam { s: number; open: boolean; cx: number; cy: number; r: number; vw: number; h: number; key?: string; prog?: number; still?: boolean }
interface Slot {
  el: HTMLElement; kind: Kind; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D;
  scene: Scene; camera: PerspectiveCamera; controls: OrbitControls;
  wr: ReturnType<typeof worldRect> | null; inView: boolean; ready: boolean; active: boolean;
  requested: boolean; drawn: number; userUntil: number; dragging: boolean; turned: boolean; w: number; h: number; cost: number; flyW?: number; flyH?: number;
  // data-spin="0": no auto-rotate, a gentle sway around the front instead (the pivot turns, not the camera).
  pivot: Group | null; sway: boolean;
  // World slots draw their own drop shadow (see SHADOW): hover state, eased like the old CSS transition.
  hovFrom: number; hovTo: number; hovAt: number;
  // A colour theme changed: draw once even if the slot is asleep or between spin frames.
  repaint?: boolean;
  // data-morph: how far the model was turned square to the camera in its last draw (0..1).
  mDrawn?: number;
  // Page slots: on-screen px per CSS px at the last layout read (view()), reused while the camera moves.
  pk?: number;
  // World slots: the model's pixels from the last draw, snapshotted once from the WebGL canvas (see MSS).
  scratch?: HTMLCanvasElement; sctx?: CanvasRenderingContext2D | null;
}

// World slots (collage objects): the soft drop shadow is drawn into the 2D canvas with the model, not a CSS
// `filter: drop-shadow` on .m3d--world. The canvas is a composited layer, and the GPU re-ran a CSS filter on it
// every frame of a scroll or flight at the zoomed size; drawn here, it costs one blur per model redraw, and there
// are none while the camera moves. Same look: canvas shadowBlur is a gaussian of sigma blur/2, like CSS.
// The canvas hangs out of its slot by PAD (CSS px, keep in sync with Model3D.astro) so the shadow has room.
const PAD = { l: 34, r: 34, t: 28, b: 60 };
const SHADOW = {
  rest: { dy: 16, blur: 18, a: 0.6 },              // was drop-shadow(0 16px 18px rgba(4,8,3,.6))
  hover: { dy: 24, blur: 22, a: 0.55, glow: 18, glowA: 0.18 }, // was ...(0 24px 22px rgba(4,8,3,.55)) drop-shadow(0 0 18px rgba(194,249,112,.18))
  ms: 250,
};
// Colour theme (scripts/theme.ts; there is always one, THEME_DEF by default): the toon materials, the contact blob and
// the drawn shadow/glow follow it. The models' baked vertex colours are the site's old palette (toon.js REF), only ever
// shown remapped onto the theme. The page is light enough for the shadow colour to show clearly, so the drawn shadow is
// lighter (shadowK) and the contact blob kept faint (the model's frame clips the blob, which would show as a hard edge).
// Keep the blob alpha in step with scripts/models/render.html (the posters).
let shadowRgb = rgbOf(DEFAULT_THEME.shadow).join(','), glowRgb = rgbOf(DEFAULT_THEME.accent).join(','), shadowK = 0.8;
function useTheme(c: Theme) {
  const light = document.documentElement.getAttribute('data-theme-mode') === 'light';
  setThemeColors({ accent: c.accent, surface: c.surface, bg: c.bg });
  shadowRgb = rgbOf(c.shadow).join(',');
  glowRgb = rgbOf(c.accent).join(',');
  shadowK = light ? 0.55 : 0.8;
  setBlobColor(rgba(c.shadow, light ? 0.07 : 0.2));
}
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const hoverAmt = (s: Slot, t: number) => {
  const p = reduceMotion ? 1 : Math.min(1, (t - s.hovAt) / SHADOW.ms), e = p * p * (3 - 2 * p);
  return s.hovFrom + (s.hovTo - s.hovFrom) * e;
};

const MAX_PX = +((/[?&]mbuf=(\d+)/.exec(location.search) || [])[1] || 1536); // ?mbuf=: ablation knob; largest backing-store edge per slot
// ?core=1 (A/B): a slot that goes inactive (off screen, or under an open page) keeps its last frame and still counts as
// drawn, so it is not redrawn the moment it shows again. Before, going inactive reset s.drawn, and every world model
// that came back into view in the middle of a flight home (the page closing) did a full-resolution first draw plus its
// canvas shadow passes inside a flight frame: 60-140 ms GPU bursts 400-800 ms into each zoom-out (traced). A slot that
// has never been drawn and first shows mid-flight draws at the flight size, not full size.
const CORE = !/[?&]core=0(&|$)/.test(location.search);
// Ablation knobs (measurement only): ?maa=0 no MSAA on the shared buffer; ?mfly=0 the morphing model is not redrawn in flight.
const MAA = !/[?&]maa=0/.test(location.search), MFLY = !/[?&]mfly=0/.test(location.search);
// ?nlr=0 turns off: no layout reads in a camera frame (see view()).
const NLR = !/[?&]nlr=0(&|$)/.test(location.search);
// ?mss=0 turns off: one WebGL snapshot per world-slot draw instead of one per pass (see tick).
const MSS = !/[?&]mss=0(&|$)/.test(location.search);
// ?dbuf=0 turns off. The shared WebGL drawing buffer is sized to what the slots on screen draw, in buckets (512 /
// 1024 / MAX_PX), not always MAX_PX (1536) square. Every drawImage from a WebGL canvas snapshots its WHOLE drawing
// buffer (an MSAA resolve of all of it, then a copy), whatever part was drawn: the home page's two models draw ~250 x
// 300 px, yet each spin frame (30/s) resolved and copied 1536^2 twice. Measured (Edge, home page at rest, pointer moving,
// Windows GPU 3D-engine utilisation of the tab): 56 % -> 46 % at a 512 buffer. Same pixels: each draw sets the same
// viewport/scissor w x h and reads the same w x h back; only the unused part of the buffer goes. The buffer grows the
// moment a draw needs more (a flight draws <= FLY_MAX wide, so that is ~never mid-flight) and shrinks only after the
// camera has rested SHRINK_MS with nothing needing the bigger size.
const DBUF = !/[?&]dbuf=0(&|$)/.test(location.search);
const SHRINK_MS = 4000;
const bucket = (n: number) => Math.min(MAX_PX, n <= 512 ? 512 : n <= 1024 ? 1024 : MAX_PX);
let bigAt = 0;
// Idle spin: 30 fps. The slow turn (about a minute per revolution) moves well under a pixel per frame, so this reads
// as smooth as 60; the old 24 fps read as choppy because 24 does not divide 60 (frames alternated 2 and 3 vsyncs).
// Each spin frame is woken by a timer SPIN_LEAD ms early, so no animation frame runs in between; a frame counts as
// due SPIN_SLACK ms early so a vsync's own jitter never skips it.
const SPIN_MS = 1000 / 30, SPIN_LEAD = 14, SPIN_SLACK = 9;
// No input for this long: auto-spin stops and the loop sleeps (an idle open tab costs ~0 CPU/GPU); any input wakes it.
const SLEEP_MS = 20000;
let lastInput = performance.now();
// The camera counts as moving until this long after its last frame. Longer than the world's own settle delay in
// zoom-camera.js (180 ms), so the sharp redraw at rest does not land on the same frame as the world's repaint.
const REST_MS = 320;
// Largest canvas width (device px) a model zooms at in flight, before its sharp redraw at rest.
const FLY_MAX = 512;
const cam = (): Cam | null => (window as unknown as { __zoomCam?: Cam }).__zoomCam ?? null;

let renderer: WebGLRenderer | null = null;
let loader: GLTFLoader;
const cache = new Map<string, Promise<Object3D>>();
const slots: Slot[] = [];
let bufH = 1, raf = 0, camAt = 0, restTimer = 0, spunAt = 0, beatTimer = 0;
let io: IntersectionObserver;
const now = () => performance.now();
const camMoving = () => now() - camAt < REST_MS;
// Last scroll of a section page's own scroller. While it scrolls, its models keep their last frame (every draw was a
// WebGL render plus a canvas copy per model per frame. Projects page wheel test, 22 s: script 1.2-1.9 s -> 0.35-0.6 s,
// GPU busy 3.7-5.4 s -> 0.5-0.7 s). They spin again REST_MS after the page stops.
let pageAt = -1e9;
// Every camera frame: note the time, and schedule one tick just after the camera comes to rest.
// The camera marks the frame where it stops for good (still: the end of a flight, or the scroll smoothing's final
// snap). Then the sharp redraw runs at once instead of REST_MS later. Nothing heavy is drawn while the camera still
// moves, and the world's own repaint (180 ms after its last frame) lands on a different frame.
// A model morphing into its page (data-morph) is drawn right here, inside the camera's own frame and from the camera
// it has just published, so the object transition's layers (zoom-tx-object.js tama, which follow every draw through
// the "m3d:screen" event) and the drawn model always show the same pose in the same frame. Drawn from its own
// animation frame instead, it ran before the camera's and showed the pose of the frame before.
let syncing = false;
const morphing = (s: Slot) => !!s.el.dataset.morph && (morphOf(s) > 0 || (s.mDrawn ?? 0) > 0);
function onCam() {
  const still = !!cam()?.still;
  if (still) {
    if (camMoving()) { camAt = now() - REST_MS; clearTimeout(restTimer); }
  } else {
    camAt = now();
    clearTimeout(restTimer);
    restTimer = window.setTimeout(kick, REST_MS + 10);
  }
  if (slots.some((s) => s.ready && morphing(s))) {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    syncing = true;
    try { tick(); } finally { syncing = false; }
  } else kick();
}

function init(): boolean {
  if (renderer) return true;
  try {
    renderer = new WebGLRenderer({ antialias: MAA, alpha: true, powerPreference: 'low-power' });
  } catch {
    return false;
  }
  // three.js checks every new shader with gl.getError / getShaderInfoLog, and each check waits for the GPU to finish
  // everything queued (a 30-100 ms stall when a section's model first shows up mid-scroll). The shaders are fixed and
  // known to compile, so skip the checks.
  renderer.debug.checkShaderErrors = false;
  renderer.setPixelRatio(1); // all sizes below are device pixels already
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  renderer.setScissorTest(true);
  // One drawing buffer for every slot. Resizing it stalls the GPU for 100-150 ms on an integrated GPU, so it used to
  // grow in steps as the camera zoomed in, right in the middle of a scroll; then it was allocated once at MAX_PX.
  // (dbuf) Now it starts at the smallest bucket and is resized only while the camera rests (see fitBuf).
  bufH = DBUF ? bucket(1) : MAX_PX;
  renderer.setSize(bufH, bufH, false);
  // Decode meshopt buffers in Web Workers (decodeGltfBufferAsync), not on the main thread.
  try { MeshoptDecoder.useWorkers(Math.min(2, Math.max(1, (navigator.hardwareConcurrency || 2) - 1))); } catch { /* main-thread fallback */ }
  loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  io = new IntersectionObserver((es) => {
    es.forEach((e) => { const s = slots.find((x) => x.el === e.target); if (s) s.inView = e.isIntersecting; });
    kick();
  }, { rootMargin: '100px' });
  window.addEventListener('zoomcam', onCam);
  useTheme(readTheme());
  onTheme((c) => { useTheme(c); slots.forEach((s) => { s.repaint = true; }); kick(); });
  window.addEventListener('resize', () => { slots.forEach((s) => { if (s.kind === 'world') s.wr = worldRect(s.el); }); kick(); });
  document.addEventListener('visibilitychange', kick);
  // A section page scrolling on its own (the camera holds still): its models pause like they do for camera motion.
  const wake = (e: Event) => {
    lastInput = performance.now();
    if (e.type === 'scroll' && (e.target as Element | null)?.classList?.contains('zpage')) pageAt = lastInput;
    kick();
  };
  for (const ev of ['pointermove', 'pointerdown', 'wheel', 'scroll', 'keydown', 'touchstart']) window.addEventListener(ev, wake, { passive: true, capture: true });
  return true;
}

const load = (src: string) => {
  // Toon materials go on the cached copy once; every slot's clone shares them (two programs for the whole page).
  if (!cache.has(src)) cache.set(src, loader.loadAsync(src).then((g) => { prepare(g.scene); applyStyle(g.scene, DEFAULT_STYLE); return g.scene; }));
  return cache.get(src)!.then((o) => o.clone(true));
};

export function addSlots(els: HTMLElement[]) {
  if (!init()) { els.forEach((el) => el.classList.add('no-webgl')); return; }
  for (const el of els) {
    if (slots.some((s) => s.el === el)) continue;
    const canvas = el.querySelector<HTMLCanvasElement>('canvas');
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) continue;
    const kind = (el.dataset.m3d as Kind) || 'flow';
    const scene = new Scene(); // no lights: the toon shaders carry their own key, fill and rim
    const camera = new PerspectiveCamera(30, 1, 0.01, 1000);
    // World slots: the canvas is larger than the slot (shadow room) and lets pointers through, so drags and
    // clicks hit the slot itself, exactly where the canvas used to be.
    const controls = new OrbitControls(camera, kind === 'world' ? el : canvas);
    controls.enableZoom = false;
    controls.enablePan = false;
    controls.enableDamping = true;
    const sway = el.dataset.spin === '0';
    controls.autoRotate = !sway;
    controls.autoRotateSpeed = 1.1;
    const s: Slot = { el, kind, canvas, ctx, scene, camera, controls, wr: kind === 'world' ? worldRect(el) : null, inView: false, ready: false, active: false, requested: false, drawn: 0, userUntil: 0, dragging: false, turned: false, w: 0, h: 0, cost: 0, pivot: null, sway, hovFrom: 0, hovTo: 0, hovAt: 0 };
    // A drag draws at full frame rate, and keeps doing so while the damping settles. A plain click (which
    // flies the camera to the section) is not a drag and must not hold the slot at full rate.
    controls.addEventListener('start', () => { s.dragging = true; s.turned = false; });
    // Only a drag's own changes wake the loop: the auto-rotate fires 'change' from inside every draw (controls.update),
    // and kicking on it asked for an animation frame between every two spin frames.
    controls.addEventListener('change', () => { if (s.dragging) { s.turned = true; kick(); } });
    controls.addEventListener('end', () => { s.dragging = false; if (s.turned) s.userUntil = now() + 1200; kick(); });
    if (kind === 'world') {
      const hov = (to: number) => { const t = now(); s.hovFrom = hoverAmt(s, t); s.hovTo = to; s.hovAt = t; s.userUntil = Math.max(s.userUntil, t + SHADOW.ms + 50); kick(); };
      el.addEventListener('pointerenter', () => hov(1));
      el.addEventListener('pointerleave', () => hov(0));
    }
    slots.push(s);
    if (el.dataset.morph) (el as HTMLElement & { __pose?: () => unknown }).__pose = () => poseNow(s);
    if (kind !== 'world') io.observe(el);
    // Collage objects: fetch and decode now, not on the next frame (their .glb is usually preloaded already).
    if (kind === 'world') { wireClick(s); request(s); }
  }
  kick();
}

// Fetch and decode a slot's model the first time the slot is worth drawing (a deep link to a section does not
// download the collage's models until the camera goes there).
function request(s: Slot) {
  s.requested = true;
  load(s.el.dataset.src!).then(async (obj) => {
    // data-upright: the CAD lies flat with its face up (+Y); stand it up so that face looks at the camera (+Z).
    if (s.el.dataset.upright) obj.rotation.x = Math.PI / 2;
    const pivot = new Group();
    pivot.add(obj);
    const box = frame(s, pivot);
    s.pivot = pivot;
    s.scene.add(pivot);
    // data-toy: a clickable screen and buttons on the model (src/scripts/tama-toy.ts).
    if (s.el.dataset.toy) {
      const { attachToy } = await import('./tama-toy.ts');
      attachToy({ el: s.el, canvas: s.canvas, camera: s.camera, model: obj, redraw: () => { s.userUntil = now() + 400; kick(); } });
    }
    if (s.el.dataset.blob !== '0') s.scene.add(contactBlob(box));
    // Compile the model's shaders off the main thread where the browser supports it (KHR_parallel_shader_compile).
    try { await renderer!.compileAsync(s.scene, s.camera); } catch { /* falls back to compiling on first render */ }
    s.ready = true;
    kick();
  }).catch(() => s.el.classList.add('is-missing'));
}

// A press that barely moves is a click (fly to the section); anything more is an orbit drag.
function wireClick(s: Slot) {
  let x = 0, y = 0, moved = 0;
  s.el.addEventListener('pointerdown', (e) => { x = e.clientX; y = e.clientY; moved = 0; });
  s.el.addEventListener('pointermove', (e) => { if (e.buttons) moved = Math.max(moved, Math.hypot(e.clientX - x, e.clientY - y)); });
  s.el.addEventListener('click', (e) => { if (moved > 6) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}

// Centre the model and back the camera off until its bounding sphere fills the slot.
function frame(s: Slot, obj: Object3D): Box3 {
  const box = new Box3().setFromObject(obj);
  const c = box.getCenter(new Vector3());
  // Centre the model inside its pivot, so a sway turns it about its own middle.
  (obj.children[0] ?? obj).position.sub(c);
  box.translate(c.negate());
  const r = box.getBoundingSphere(new Sphere()).radius || 1;
  const fill = Number(s.el.dataset.fill ?? 0.9);
  const dist = r / Math.sin(MathUtils.degToRad(s.camera.fov / 2)) / fill;
  const el = MathUtils.degToRad(Number(s.el.dataset.elev ?? 22));
  const az = MathUtils.degToRad(Number(s.el.dataset.azim ?? 35));
  s.camera.position.set(dist * Math.cos(el) * Math.sin(az), dist * Math.sin(el), dist * Math.cos(el) * Math.cos(az));
  s.camera.near = dist / 100; s.camera.far = dist * 10;
  s.camera.updateProjectionMatrix();
  s.controls.target.set(0, 0, 0);
  s.controls.update();
  return box;
}

// Is the slot worth drawing now, and how many screen pixels does one CSS pixel of it cover?
function view(s: Slot): number {
  const c = cam();
  if (s.kind === 'world') {
    if (!c || !s.wr) return 0;
    // A page covering the world stops the slot, except a model still turning into that page: it finishes its turn
    // (one more draw at the full morph), so the layers on its screen never sit on a pose from an earlier frame.
    if (c.open && !(s.el.dataset.morph && c.key === s.el.dataset.morph && (s.mDrawn ?? 0) < 1)) return 0;
    if (!onScreen(s.wr, c)) return 0;
    return c.s;
  }
  if (!s.inView) return 0;
  if (s.kind === 'page') {
    const page = s.el.closest<HTMLElement>('.zpage');
    if (!c || !c.open || !page || parseFloat(page.style.opacity || '0') < 0.5) return 0;
    // This runs inside the camera's frame (onCam), after the camera and the page transition have written their
    // styles, so a layout read here forced a style + layout pass on every frame of a page opening or closing (traced:
    // 1-3 ms a frame through the Projects zoom). While the camera moves a drawn slot keeps its last frame anyway, so
    // the scale measured last time is enough; it is read again once the camera rests.
    if (NLR && s.pk && s.drawn && camMoving()) return s.pk;
    const w = s.el.offsetWidth;
    return (s.pk = w ? s.el.getBoundingClientRect().width / w : 0);
  }
  return 1;
}

// data-morph: how far the model has turned square to the camera (0..1) for the zoom camera as it is now.
function morphOf(s: Slot): number {
  const cm = cam(), mk = s.el.dataset.morph;
  const mp = mk && cm && cm.key === mk ? Math.min(1, (cm.prog ?? 0) / 0.6) : 0;
  return mp * mp * (3 - 2 * mp);
}
// Swing the camera m of the way square onto the screen mesh. Returns the orbit camera's own position to restore after
// the draw (the orbit controls own the camera), or null if it did not move.
function aim(s: Slot, m: number): Vector3 | null {
  if (!(m > 0) || !s.pivot) return null;
  const scr = s.pivot.getObjectByName('tama-screen');
  if (!scr) return null;
  s.pivot.updateMatrixWorld();
  const f = scr.getWorldPosition(new Vector3());
  const back = s.camera.position.clone();
  const front = new Vector3(f.x, f.y, f.z + back.length());
  s.camera.position.lerpVectors(back, front, m);
  s.camera.lookAt(f.multiplyScalar(m));
  return back;
}
// Where the screen mesh is, for the camera as it is set now: the matrix from the screen's own plane to clip space, the
// slot's CSS size and the screen's size (zoom-tx-object.js tama maps its layers through it).
function screenOf(s: Slot) {
  const scr = s.pivot?.getObjectByName('tama-screen') as Mesh | undefined;
  if (!scr) return null;
  s.pivot!.updateMatrixWorld();
  s.camera.updateMatrixWorld();
  const g = (scr.geometry as unknown as { parameters: { width: number; height: number } }).parameters;
  const M = new Matrix4().multiplyMatrices(s.camera.projectionMatrix, s.camera.matrixWorldInverse).multiply(scr.matrixWorld);
  const [cw, ch] = slotSize(s);
  return { m: M.elements.slice(), cw, ch, w: g.width, h: g.height };
}
// For the alignment check (scripts/check-tx-align.mjs): the screen as the model's pose is right now (the zoom camera's
// current progress), computed without drawing, to compare with what the layers show in the same frame.
function poseNow(s: Slot) {
  if (!s.pivot) return null;
  const back = aim(s, morphOf(s));
  const sc = screenOf(s);
  if (back) { s.camera.position.copy(back); s.camera.lookAt(s.controls.target); s.camera.updateMatrixWorld(); }
  return sc;
}

// A slot's CSS size. World slots use the size measured with their world rect (on load and resize): read from layout
// inside the camera's frame, after its style writes, it forced a style + layout pass on every draw.
function slotSize(s: Slot): [number, number] {
  return s.kind === 'world' && s.wr ? [s.wr.w, s.wr.h] : [s.el.offsetWidth, s.el.offsetHeight];
}

function kick() { if (beatTimer) { clearTimeout(beatTimer); beatTimer = 0; } if (!raf) raf = requestAnimationFrame(tick); }
// The next spin frame: a timer wakes the loop just before it is due (no animation frames in between).
function beat(at: number) {
  if (raf || beatTimer) return;
  beatTimer = window.setTimeout(() => { beatTimer = 0; kick(); }, Math.max(0, at - SPIN_LEAD - now()));
}
let sizeKey = '';
function tick() {
  raf = 0;
  if (document.hidden || !renderer) return;
  // The camera re-anchors edge pieces when the screen size changes: re-measure world slots then.
  const c = cam(), key = c ? `${c.vw}x${c.h}` : '';
  if (key !== sizeKey) { sizeKey = key; slots.forEach((s) => { if (s.kind === 'world') s.wr = worldRect(s.el); }); }
  const t = now(), moving = camMoving(), pageMoving = t - pageAt < REST_MS;
  // Idle spin: every visible slot redraws together, at SPIN_MS, or slower when a draw is very expensive
  // (each slot keeps a running average of what its draw costs, which is far higher on a slow CPU):
  // spin may use up to ~25% of the main thread (it was ~40%; on a slow CPU the spin gets fewer frames instead).
  const spinCost = slots.reduce((n, s) => n + (s.active ? s.cost : 0), 0);
  const spinIv = Math.max(SPIN_MS, spinCost * 4);
  const spinDue = t - spunAt >= spinIv - SPIN_SLACK;
  // spin: a visible slot is turning on its own (next frame on the spin timer); soon: something needs the very next
  // display frame (a drag or its damping, a hover easing, a first draw held back a frame).
  let spin = false, soon = false;
  const todo: [Slot, number, number, number][] = [];
  let firsts = 0; // a slot's first draw uploads its meshes: at most one per frame
  for (const s of slots) {
    const scale = view(s);
    if (scale > 0 && !s.requested) request(s);
    s.active = s.ready && scale > 0;
    if (!s.active) { if (!CORE) s.drawn = 0; continue; }
    const user = s.dragging || (t < s.userUntil && !moving);
    // Asleep (no input for SLEEP_MS): keep the last frame and stop the loop.
    if (s.drawn && !user && !s.repaint && t - lastInput > SLEEP_MS) continue;
    spin = true; // auto-rotate / sway keep visible slots moving
    if (user) soon = true;
    // Camera in motion (scroll or fly-to): no WebGL work at all, the slot keeps its last frame and CSS scales it.
    // On a weak integrated GPU the spin was what made scrolling stutter. Exceptions: a drag, and the model the
    // zoom is heading into when it morphs to face the camera (data-morph), which must turn with the zoom.
    const morph = morphing(s);
    if ((moving || (s.kind !== 'world' && pageMoving)) && s.drawn && !s.dragging && !morph) continue;
    // The morphing model, while the camera moves, draws only in the camera's frame (onCam), and always does there.
    if (morph && moving && !syncing && s.drawn && !s.dragging) continue;
    if (!MFLY && morph && moving && s.drawn) continue;
    const forced = morph && syncing;
    // Camera in motion: the models keep spinning, but at their current canvas size (CSS scales it), so a zoom
    // never reallocates canvases mid-flight. They pick up the sharp size for the new zoom once the camera rests.
    // A drag redraws every frame when a draw is cheap, and leaves frames free in between when it is not.
    if (!forced && s.drawn && !s.repaint && (user ? t - s.drawn < Math.min(s.cost * 1.5, 100) - 2 : !spinDue)) continue;
    const [cw, ch] = slotSize(s);
    if (!cw || !ch) continue;
    if (!s.drawn && !s.el.classList.contains('is-live') && firsts++) { soon = true; continue; }
    // Device pixels per CSS pixel, stepped to 0.25 so a camera flight does not resize the canvas every frame.
    const k = Math.min(MAX_PX / Math.max(cw, ch), Math.max(1, Math.round((window.devicePixelRatio || 1) * scale * 4) / 4));
    // In flight: half resolution (motion hides it; it halves the GPU's fill and upload work). The size follows the
    // zoom in coarse steps (x1.4), so a zoom into the model resizes the canvas a handful of times instead of
    // stretching its take-off pixels up to full screen, and never resizes it every frame.
    const fly = moving && (CORE || s.drawn > 0);
    if (fly) {
      const fw = Math.min(FLY_MAX, Math.max(64, Math.round(cw * k / 2)));
      // Capped at FLY_MAX px wide, so the pixels drawn per frame in flight stay bounded on any machine.
      if (!s.flyW || (fw > s.flyW * 1.4 && s.flyW < FLY_MAX) || fw < s.flyW / 2) { s.flyW = fw; s.flyH = Math.max(1, Math.round(fw * ch / cw)); }
    } else s.flyW = s.flyH = 0;
    const w = fly ? s.flyW! : Math.round(cw * k);
    const h = fly ? s.flyH! : Math.round(ch * k);
    todo.push([s, w, h, cw]);
  }
  if (spinDue && todo.some(([s]) => !s.dragging)) spunAt = t;
  if (DBUF && todo.length) {
    const need = bucket(todo.reduce((n, [, w, h]) => Math.max(n, w, h), 1));
    if (need >= bufH) bigAt = t;
    // Grow at once (the draw needs it); shrink only at rest, SHRINK_MS after the last draw that needed this size.
    if (need > bufH || (need < bufH && !moving && t - bigAt > SHRINK_MS)) { renderer.setSize(need, need, false); bufH = need; }
  }
  for (const [s, w, h, cw] of todo) {
    const t0 = now();
    // World slots: canvas px per CSS px for this draw (half in flight), and the shadow padding in canvas px.
    const kk = w / cw, world = s.kind === 'world';
    const pl = world ? Math.round(PAD.l * kk) : 0, pt = world ? Math.round(PAD.t * kk) : 0;
    const cwPx = w + (world ? pl + Math.round(PAD.r * kk) : 0), chPx = h + (world ? pt + Math.round(PAD.b * kk) : 0);
    if (s.canvas.width !== cwPx || s.canvas.height !== chPx) { s.canvas.width = cwPx; s.canvas.height = chPx; }
    if (s.camera.aspect !== w / h) { s.camera.aspect = w / h; s.camera.updateProjectionMatrix(); }
    // deltaTime keeps the spin speed the same at 30, 60 or 120 Hz.
    s.controls.update(s.drawn ? Math.min(t - s.drawn, 250) / 1000 : 0);
    // data-morph: when the zoom heads into this piece, the model stops swaying and the camera swings square onto
    // its screen, so the section page can fade in exactly over it (the page sits on a flat panel over the screen).
    const mk = s.el.dataset.morph, m = morphOf(s);
    if (s.sway && s.pivot) s.pivot.rotation.y = Math.sin(t / 1900) * 0.2 * (1 - m);
    const back = aim(s, m);
    s.drawn = t; s.w = w; s.h = h; s.repaint = false; s.mDrawn = m;
    renderer.setViewport(0, 0, w, h);
    renderer.setScissor(0, 0, w, h);
    renderer.clear();
    // Ink thins out on small slots so it never turns into hatching (a 1 px line is a bigger share of a small model).
    setLineFade(Math.min(1, Math.max(0.45, (Math.min(w, h) - 120) / 360)));
    renderer.render(s.scene, s.camera);
    // A morphing slot publishes where its screen is in this very frame: the matrix from the screen mesh's own
    // plane to clip space, and the slot's CSS size. The object transition (zoom-tx-object.js, tama) maps its glass
    // and the page through it, so they sit on the drawn OLED at every zoom, mid-turn and mid-sway included.
    if (mk && s.pivot) {
      const sc = screenOf(s);
      if (sc) {
        (s.el as HTMLElement & { __screen?: unknown }).__screen = sc;
        window.dispatchEvent(new CustomEvent('m3d:screen', { detail: mk }));
      }
    }
    if (back) { s.camera.position.copy(back); s.camera.lookAt(s.controls.target); } // the orbit controls own the camera
    const ctx = s.ctx;
    let src: HTMLCanvasElement = renderer.domElement, sy = bufH - h;
    // World slots read the drawn model 2-3 times (shadow, hover glow, the model). Each drawImage from the WebGL canvas
    // is a fresh snapshot of its whole drawing buffer (MSAA resolve + copy of all MAX_PX^2, whatever w x h is), on the
    // GPU thread that also rasters and composites. So it is snapshotted once, into the slot's own 2D scratch canvas
    // (w x h, same pixels at 1:1), and the passes read that. ?mss=0 turns off. (Not for tiny draws: a 2D canvas under
    // ~128x128 px may be kept in CPU memory, and copying WebGL pixels into it would read them back from the GPU.)
    if (world && MSS && w * h >= 16384) {
      let sc = s.scratch;
      if (!sc) { sc = s.scratch = document.createElement('canvas'); s.sctx = sc.getContext('2d'); }
      if (sc.width !== w || sc.height !== h) { sc.width = w; sc.height = h; } else s.sctx!.clearRect(0, 0, w, h);
      s.sctx!.drawImage(src, 0, bufH - h, w, h, 0, 0, w, h);
      src = sc; sy = 0;
    }
    ctx.clearRect(0, 0, cwPx, chPx);
    if (world) {
      // Shadow-only passes: the model is drawn far off the canvas and its shadow offset back onto it, so the
      // model's own pixels are drawn once, on top, with no shadow.
      const hv = hoverAmt(s, t), R = SHADOW.rest, H = SHADOW.hover, off = cwPx + 64;
      const pass = (color: string, blur: number, dy: number) => {
        ctx.shadowColor = color; ctx.shadowBlur = blur * kk; ctx.shadowOffsetX = off; ctx.shadowOffsetY = dy * kk;
        ctx.drawImage(src, 0, sy, w, h, pl - off, pt, w, h);
      };
      if (hv > 0.001) pass(`rgba(${glowRgb},${(H.glowA * hv).toFixed(3)})`, H.glow, 0);
      pass(`rgba(${shadowRgb},${((R.a + (H.a - R.a) * hv) * shadowK).toFixed(3)})`, R.blur + (H.blur - R.blur) * hv, R.dy + (H.dy - R.dy) * hv);
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
    }
    ctx.drawImage(src, 0, sy, w, h, pl, pt, w, h);
    if (!s.el.classList.contains('is-live')) s.el.classList.add('is-live');
    const d = now() - t0;
    s.cost = s.cost ? s.cost * 0.8 + Math.min(d, 100) * 0.2 : Math.min(d, 20); // first draws upload meshes: not typical
  }
  // Camera in motion: its own "zoomcam" events and the rest timer drive the loop, so nothing is scheduled for it here.
  if (soon && !(moving && !slots.some((s) => s.active && s.dragging))) kick();
  // A section page scrolling holds the spin (see pageAt): the next spin frame waits until it rests.
  else if (spin) beat(moving ? camAt + REST_MS + 10 : Math.max(spunAt + spinIv, pageMoving ? pageAt + REST_MS + 10 : 0));
}
