// Places map. Leaflet (~40 KB gz + CSS) is imported only when a map container is actually showing: the Places
// page is open in the zoom world, or scrolled to in the phone layout. Tiles: label-free land/water (TILES below),
// recoloured dark (onyx water, grape land) in CSS (global.css, "Places map").
type Place = { id: string; name: string; lat: number; lng: number; when: string; note: string; home?: boolean; placeholder?: boolean };

// Map tiles without place names: NASA GIBS "OSM_Land_Water_Map", OpenStreetMap's land/water polygons only, two flat
// greys, no names or borders (native to zoom 9, upscaled past it). Picked over Esri Shaded Relief (choppier zoom
// flights through its SVG filter) and OSM standard (names) on 2026-12-05; scripts/map/render-card.mjs MTILE= still
// bakes the others for comparison.
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const TILES = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/OSM_Land_Water_Map/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png';
const TILE_OPTS = { maxZoom: 19, maxNativeZoom: 9, attribution: `Imagery: <a href="https://earthdata.nasa.gov/gibs">NASA EOSDIS GIBS</a>; data ${OSM_ATTR}` };

export function mountPlaces() {
  document.querySelectorAll<HTMLElement>('[data-places-map]').forEach((el) => {
    if (el.dataset.watch) return;
    el.dataset.watch = '1';
    const page = el.closest<HTMLElement>('[data-page]');
    const ready = () => el.offsetWidth > 0 && !(page && page.getAttribute('aria-hidden') === 'true');
    let started = false, seen = false;
    const go = () => {
      if (started || !seen || !ready()) return;
      started = true; io.disconnect(); mo?.disconnect(); init(el);
    };
    const io = new IntersectionObserver((es) => { seen = es.some((e) => e.isIntersecting); go(); });
    io.observe(el);
    const mo = page ? new MutationObserver(go) : null;
    if (page && mo) mo.observe(page, { attributes: true, attributeFilter: ['aria-hidden'] });
  });
  prefetchLeaflet();
}

// Fetch, parse and run Leaflet (145 KB, ~110 ms to run on a slow CPU) while the page is idle, shortly before the map
// can show: imported only when the map first shows, its download and evaluation landed in the middle of a scroll (a
// 300-800 ms hitch at that section). It used to be prefetched 1.5 s after load for every visitor; now only once the
// map is near: the zoom camera heading for Places or a section next to it, a pointer/focus on a Places link, or (phone
// layout) the map within about a screen of the viewport. Lite mode and Data Saver skip the prefetch: init() imports
// it when the map actually shows.
let prefetched = false;
const NEAR = ['writing', 'map', 'guestbook']; // zoom keys around Places (scripts/zoom-camera.js ORDER)
function prefetchLeaflet() {
  const maps = Array.from(document.querySelectorAll<HTMLElement>('[data-places-map]'));
  if (prefetched || !maps.length) return;
  prefetched = true;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (document.documentElement.hasAttribute('data-lite') || conn?.saveData) return;
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 300));
  let io: IntersectionObserver | null = null, fired = false;
  const LINK = '[data-fly="map"], a[href$="/map"], a[href$="/map/"]';
  const onCam = (e: Event) => {
    const c = (e as CustomEvent<{ key?: string; prog?: number; flying?: boolean }>).detail;
    if (c && c.key && NEAR.includes(c.key) && ((c.prog ?? 0) > 0.01 || c.flying)) go();
  };
  const onPoint = (e: Event) => { if ((e.target as Element | null)?.closest?.(LINK)) go(); };
  function go() {
    if (fired) return;
    fired = true;
    window.removeEventListener('zoomcam', onCam);
    document.removeEventListener('pointerover', onPoint, true);
    document.removeEventListener('focusin', onPoint, true);
    io?.disconnect();
    idle(() => { import('leaflet').catch(() => { /* init() retries the import when the map shows */ }); });
  }
  window.addEventListener('zoomcam', onCam);
  document.addEventListener('pointerover', onPoint, { capture: true, passive: true });
  document.addEventListener('focusin', onPoint, true);
  // Maps in normal page flow (phone sections): the zoom world's maps sit inside a [data-page] and are always "on screen".
  const flow = maps.filter((el) => !el.closest('[data-page]'));
  if (flow.length) {
    io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting && x.target.getBoundingClientRect().width > 0)) go(); }, { rootMargin: '100% 0px' });
    flow.forEach((el) => io!.observe(el));
  }
  // Deep link straight onto a section near Places: the camera is already there (its first "zoomcam" may have fired).
  onCam(new CustomEvent('zoomcam', { detail: (window as unknown as { __zoomCam?: unknown }).__zoomCam }));
}

async function init(el: HTMLElement) {
  const { default: L } = await import('leaflet');
  const root = el.closest('.places') as HTMLElement;
  const data: Place[] = JSON.parse(root.parentElement?.querySelector('[data-places-data]')?.textContent || '[]');
  el.querySelector('.places-fallback')?.remove();
  const map = L.map(el, {
    center: [30, -20], zoom: 2, minZoom: 2, maxZoom: 12, worldCopyJump: true,
    zoomControl: false, scrollWheelZoom: false, dragging: !L.Browser.mobile,
  });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer(TILES, TILE_OPTS).addTo(map);
  // The wheel zooms the map only after it is clicked, so scrolling the page never gets trapped by it.
  map.on('click', () => map.scrollWheelZoom.enable());
  map.on('mouseout', () => map.scrollWheelZoom.disable());

  const pins: Record<string, ReturnType<typeof L.marker>> = {};
  const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-place]'));
  const mark = (id: string) => {
    Object.entries(pins).forEach(([k, m]) => m.getElement()?.classList.toggle('is-on', k === id));
    rows.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.place === id)));
  };
  const open = (p: Place) => {
    mark(p.id);
    map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), p.home ? 6 : 5), { duration: 0.8 });
  };
  // A card or pin also opens that place's post, a modal <dialog> (top layer, so the zoom world's transforms don't clip
  // it). showModal moves focus in and makes the page inert; Esc, the close buttons and a click on the backdrop close
  // it, and focus goes back to the card or pin that opened it. The pin stays lit.
  const dlg = root.querySelector<HTMLDialogElement>('[data-places-post]');
  const titleId = dlg?.getAttribute('aria-labelledby') || '';
  let opener: HTMLElement | null = null;
  const post = (p: Place, from: HTMLElement | null) => {
    if (!dlg || dlg.open) return;
    dlg.querySelectorAll<HTMLElement>('[data-post]').forEach((a) => { a.hidden = a.dataset.post !== p.id; });
    dlg.querySelectorAll('[data-post-title]').forEach((h) => h.removeAttribute('id'));
    dlg.querySelector<HTMLElement>(`[data-post="${p.id}"] [data-post-title]`)?.setAttribute('id', titleId);
    opener = from;
    dlg.showModal();
    dlg.scrollTop = 0;
  };
  if (dlg) {
    dlg.querySelectorAll('[data-places-post-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // the backdrop is the dialog box itself
    dlg.addEventListener('close', () => { opener?.focus({ preventScroll: true }); opener = null; });
  }
  for (const p of data) {
    const cls = 'places-pin' + (p.home ? ' is-home' : '') + (p.placeholder ? ' is-ph' : '');
    const icon = L.divIcon({ className: cls, html: '<i></i>', iconSize: [22, 22], iconAnchor: [11, 11] });
    const m = L.marker([p.lat, p.lng], { icon, title: p.name, keyboard: true }).addTo(map);
    m.bindTooltip(p.name, { direction: 'top', offset: [0, -12], className: 'places-tip' });
    m.on('click', () => { open(p); post(p, m.getElement() || null); });
    if (p.placeholder) m.getElement()?.setAttribute('data-ph', '');
    // a11y: a pin reached by Tab may be outside the map's view; bring it in and show its name, like a hover (2.4.7, 2.4.11)
    m.getElement()?.addEventListener('focus', () => { map.panInside(m.getLatLng(), { padding: [48, 48], animate: false }); m.openTooltip(); });
    m.getElement()?.addEventListener('blur', () => m.closeTooltip());
    pins[p.id] = m;
  }
  // A dashed arc from home to each place, with a small plane glyph at its peak (a few SVG paths; styles/places.css).
  const home = data.find((p) => p.home);
  if (home) for (const p of data) {
    if (p === home) continue;
    const [a, b] = [[home.lat, home.lng], [p.lat, p.lng]];
    const dx = b[1] - a[1], dy = b[0] - a[0], len = Math.hypot(dx, dy) || 1;
    const c = [(a[0] + b[0]) / 2 + (dx / len) * len * 0.22, (a[1] + b[1]) / 2 - (dy / len) * len * 0.22]; // bend to the left of travel
    const pts: [number, number][] = [];
    for (let i = 0; i <= 32; i++) {
      const t = i / 32, u = 1 - t;
      pts.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
    }
    L.polyline(pts, { className: 'places-route', interactive: false, weight: 2, dashArray: '6 7' }).addTo(map);
    const mid = pts[16], prev = pts[15];
    const deg = (Math.atan2(-(mid[0] - prev[0]), mid[1] - prev[1]) * 180) / Math.PI; // screen angle of travel
    L.marker(mid, {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: 'places-plane', html: `<i style="transform: rotate(${deg.toFixed(1)}deg)">✈</i>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
    }).addTo(map);
  }
  rows.forEach((b) => b.addEventListener('click', () => {
    const p = data.find((x) => x.id === b.dataset.place);
    if (p) { open(p); post(p, b); }
  }));
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') mark(''); });
  // The zoom world resizes pages with the viewport: keep Leaflet's idea of its size current.
  new ResizeObserver(() => map.invalidateSize()).observe(el);
}
