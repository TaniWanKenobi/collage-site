// Places map. Leaflet (~40 KB gz + CSS) is imported only when a map container is actually showing: the Places
// page is open in the zoom world, or scrolled to in the phone layout. Tiles: standard OpenStreetMap, recoloured
// dark (onyx water, grape land) in CSS (global.css, "Places map").
type Place = { id: string; name: string; lat: number; lng: number; when: string; note: string; home?: boolean; placeholder?: boolean };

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
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  // The wheel zooms the map only after it is clicked, so scrolling the page never gets trapped by it.
  map.on('click', () => map.scrollWheelZoom.enable());
  map.on('mouseout', () => map.scrollWheelZoom.disable());

  const card = root.querySelector('[data-places-card]') as HTMLElement; // sits under the map, not on it
  const set = (k: string, v: string) => { (card.querySelector(`[data-f="${k}"]`) as HTMLElement).textContent = v; };
  const pins: Record<string, ReturnType<typeof L.marker>> = {};
  const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-place]'));
  let openId = '';
  const mark = (id: string) => {
    Object.entries(pins).forEach(([k, m]) => m.getElement()?.classList.toggle('is-on', k === id));
    rows.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.place === id)));
  };
  const open = (p: Place) => {
    openId = p.id;
    set('name', p.name); set('when', p.when); set('note', p.note);
    card.hidden = false;
    mark(p.id);
    map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), p.home ? 6 : 5), { duration: 0.8 });
  };
  const close = () => { openId = ''; card.hidden = true; mark(''); };
  for (const p of data) {
    const cls = 'places-pin' + (p.home ? ' is-home' : '') + (p.placeholder ? ' is-ph' : '');
    const icon = L.divIcon({ className: cls, html: '<i></i>', iconSize: [22, 22], iconAnchor: [11, 11] });
    const m = L.marker([p.lat, p.lng], { icon, title: p.name, keyboard: true }).addTo(map);
    m.bindTooltip(p.name, { direction: 'top', offset: [0, -12], className: 'places-tip' });
    m.on('click', () => (openId === p.id ? close() : open(p)));
    if (p.placeholder) m.getElement()?.setAttribute('data-ph', '');
    pins[p.id] = m;
  }
  card.querySelector('[data-places-close]')?.addEventListener('click', close);
  rows.forEach((b) => b.addEventListener('click', () => {
    const p = data.find((x) => x.id === b.dataset.place);
    if (p) open(p);
  }));
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  // The zoom world resizes pages with the viewport: keep Leaflet's idea of its size current.
  new ResizeObserver(() => map.invalidateSize()).observe(el);
}
