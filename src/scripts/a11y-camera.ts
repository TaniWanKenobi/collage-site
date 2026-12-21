// Keyboard and screen-reader fixes for the desktop zoom stage, kept out of the camera's own code (zoom-camera.js):
// everything here reacts to the camera's published state (the "zoomcam" event) and does work only when that state
// flips, so it adds nothing to the camera's frames.
//
// 1. While the camera is zoomed into a piece, the other collage pieces are off-screen (or drawn huge and clipped), but
//    they stayed in the Tab order and the reading order: Tab out of a section page landed on the Spotify card or a 3D
//    model far off-screen, and the browser's focus scroll then moved the window, which flew the camera somewhere
//    unexpected (WCAG 2.4.3 Focus Order, 2.4.7 Focus Visible, 2.4.11 Focus Not Obscured). The camera already makes the
//    in-world header inert past zoom 0.3 (#zm-whead); this takes every other piece's controls out of the Tab order and
//    the accessibility tree at the same point, and puts them back at the overview. Not `inert`: a mouse can still
//    click a neighbouring piece that shows at the edge of a zoomed view. Open section pages (.zpage) are left alone;
//    the camera manages those.
// 2. Flights rewrite the URL (history.replaceState) but left the tab title as it was, so a section reached by flying
//    was still titled "Tanishq" (WCAG 2.4.2 Page Titled). The title now follows the URL, matching the deep-link
//    pages' own titles ("Projects · Tanishq").
import { ORDER, NAMES, type SectionKey } from '../lib/sections';

type Cam = { zoom: number };
const FOCUSABLE = 'a[href], button, input, select, textarea, iframe, [tabindex]';

export function initA11yCamera() {
  const world = document.getElementById('zm-world');
  if (!world) return;

  let zoomed = false;
  let parked: { el: HTMLElement; ti: string | null }[] = [];
  let hidden: HTMLElement[] = [];
  const outsidePages = (el: Element) => !el.closest('.zpage, #zm-whead');
  const park = () => {
    // Controls are found when the camera zooms in, not once at load: the 3D slots and the Spotify card build theirs late.
    parked = [...world.querySelectorAll<HTMLElement>(FOCUSABLE)]
      .filter((el) => outsidePages(el) && el.getAttribute('tabindex') !== '-1')
      .map((el) => ({ el, ti: el.getAttribute('tabindex') }));
    parked.forEach(({ el }) => el.setAttribute('tabindex', '-1'));
    // Hide each piece's own box from screen readers: climb from the control to just below the world, stopping below
    // any box that also holds a section page (that page must stay readable).
    const set = new Set<HTMLElement>();
    parked.forEach(({ el }) => {
      let r: HTMLElement = el;
      while (r.parentElement && r.parentElement !== world && !r.parentElement.querySelector('.zpage')) r = r.parentElement;
      if (!r.hasAttribute('aria-hidden')) set.add(r);
    });
    hidden = [...set];
    hidden.forEach((el) => el.setAttribute('aria-hidden', 'true'));
    // Focus was on a piece as the camera flew off it without a landing target: send it somewhere still on screen.
    const a = document.activeElement;
    if (a && parked.some((p) => p.el === a || p.el.contains(a))) (document.querySelector<HTMLElement>('#zm-hud .hud-dot[aria-current="true"]') || document.querySelector<HTMLElement>('#zm-hud .hud-dot'))?.focus({ preventScroll: true });
  };
  const unpark = () => {
    parked.forEach(({ el, ti }) => (ti === null ? el.removeAttribute('tabindex') : el.setAttribute('tabindex', ti)));
    hidden.forEach((el) => el.removeAttribute('aria-hidden'));
    parked = [];
    hidden = [];
  };
  const apply = (z: boolean) => {
    if (z === zoomed) return;
    zoomed = z;
    if (z) park(); else unpark();
  };
  addEventListener('zoomcam', (e) => apply(((e as CustomEvent<Cam>).detail?.zoom ?? 0) > 0.3));
  const now = (window as unknown as { __zoomCam?: Cam }).__zoomCam;
  if (now) apply(now.zoom > 0.3);

  // Title follows the URL the camera writes.
  const base = (document.getElementById('zm-root')?.dataset.base || '/').replace(/\/$/, '');
  const titleFor = (path: string) => {
    const k = path.slice(base.length).replace(/^\/|\/$/g, '') as SectionKey;
    return (ORDER as readonly string[]).includes(k) ? `${NAMES[k]} · Tanishq` : 'Tanishq';
  };
  const replace = history.replaceState.bind(history);
  history.replaceState = (data: unknown, unused: string, u?: string | URL | null) => {
    replace(data, unused, u);
    if (u != null) document.title = titleFor(new URL(String(u), location.href).pathname);
  };
}
