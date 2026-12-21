// "wiring": a tiny breadboard puzzle (a nod to the Breadboard project). Each level is a breadboard with a battery and
// one or two LEDs already plugged in; drag jumper wires between holes until the loop runs + → (resistor) → LED(s) → −
// and the LED lights. Like a real breadboard, the 5 holes of a column strip are joined, and the middle gap splits
// each column into a top and a bottom strip. Five short levels; score = 100 per level cleared + a time bonus.
// Input: drag hole to hole (mouse or touch), or tap one hole then another; tap a wire to pull it out. Keyboard:
// arrows move a cursor over the holes, Enter / Space picks a hole, Delete pulls the wire at the cursor.
// Visuals are plain SVG shapes; the only animation is the LED glow's opacity (off under reduced motion).
import type { Game, GameCtx } from './types';

type Hole = [number, number]; // [column, row]; rows 0-4 = top strip, 5-9 = bottom strip
interface Part { kind: 'led' | 'res'; a: Hole; b: Hole } // led: a = anode (+, long leg), b = cathode
interface Level { cols: number; bat: [Hole, Hole]; parts: Part[]; dead?: Hole[]; pre?: [Hole, Hole][]; max: number; tip: string }

const LEVELS: Level[] = [
  { cols: 6, bat: [[0, 0], [5, 0]], parts: [{ kind: 'led', a: [2, 2], b: [3, 2] }], max: 3,
    tip: 'Wire + to the LED and the LED to −. Holes in a column strip are already joined.' },
  { cols: 7, bat: [[0, 0], [6, 0]], parts: [{ kind: 'led', a: [4, 7], b: [2, 7] }], max: 3,
    tip: 'The middle gap splits each column. Mind the long (+) leg.' },
  { cols: 9, bat: [[0, 0], [8, 0]], parts: [{ kind: 'res', a: [2, 7], b: [5, 7] }, { kind: 'led', a: [6, 2], b: [7, 2] }], max: 3,
    tip: 'An LED needs its resistor in the loop, or it pops.' },
  { cols: 10, bat: [[0, 0], [9, 0]], max: 4,
    parts: [{ kind: 'res', a: [1, 6], b: [3, 6] }, { kind: 'led', a: [4, 7], b: [5, 7] }, { kind: 'led', a: [6, 2], b: [7, 2] }],
    dead: [[1, 7], [1, 8], [1, 9], [5, 8], [5, 9], [9, 1], [9, 2], [4, 9]],
    tip: 'Two LEDs, one loop. Crossed-out holes are broken.' },
  { cols: 10, bat: [[0, 0], [9, 0]], max: 3, pre: [[[0, 4], [9, 4]]],
    parts: [{ kind: 'res', a: [1, 7], b: [4, 7] }, { kind: 'led', a: [4, 9], b: [5, 9] }, { kind: 'led', a: [7, 3], b: [6, 3] }],
    dead: [[2, 5], [3, 5], [8, 1], [8, 2], [8, 3]],
    tip: 'Someone left a short in. Tap a wire to pull it out.' },
];

const S = 24, PAD = 14, GAP = 14, TOP = 58; // hole pitch, board padding, middle gap, room above the board for the battery
const NS = 'http://www.w3.org/2000/svg';
const WIRE_COLORS = ['#8DB580', '#E0A33A', '#6FA8DC', '#C9A0DC', '#E07A5F'];
const key = (h: Hole) => h[0] + ',' + h[1];
const same = (a: Hole, b: Hole) => a[0] === b[0] && a[1] === b[1];
const net = (h: Hole) => h[0] * 2 + (h[1] >= 5 ? 1 : 0);
const hx = (c: number) => PAD + c * S + S / 2;
const hy = (r: number) => TOP + PAD + r * S + S / 2 + (r >= 5 ? GAP : 0);

const CSS = `
.gw { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 64px 12px 16px; box-sizing: border-box; color: var(--text); font-family: var(--font-display); }
.gw-head { text-align: center; max-width: 560px; }
.gw-lv { margin: 0; font-family: var(--font-mono); font-size: 12px; letter-spacing: .04em; color: var(--accent-ink); }
.gw-tip { margin: 4px 0 0; font-size: 15px; line-height: 1.35; }
.gw-st { margin: 4px 0 0; min-height: 1.3em; font-family: var(--font-mono); font-size: 13px; color: var(--muted); }
.gw-st.is-bad { color: #E07A5F; } .gw-st.is-ok { color: var(--accent-ink); }
.gw-svg { flex: 1 1 auto; min-height: 0; width: 100%; max-width: 760px; touch-action: none; user-select: none; -webkit-user-select: none; }
.gw-foot { display: flex; gap: 10px; }
.gw-btn { min-height: 40px; padding: 0 16px; border-radius: 999px; border: 1px solid var(--line); background: var(--bg-2); color: var(--text); font: 13px var(--font-mono); cursor: pointer; }
.gw-btn:hover, .gw-btn:focus-visible { border-color: var(--accent); outline: none; }
.gw-glow { opacity: 0; transition: opacity .3s; pointer-events: none; }
.gw-lit .gw-glow { opacity: 1; }
.gw-pop .gw-glow { opacity: 1; transition: none; }
.gw-wire { cursor: pointer; }
.gw-hit { stroke: transparent; fill: none; pointer-events: stroke; }
.gw-cur { fill: none; stroke: var(--accent); stroke-width: 2; opacity: 0; }
.gw-kb .gw-cur { opacity: 1; }
@media (prefers-reduced-motion: reduce) { .gw-glow { transition: none; } }
`;

const game: Game = {
  id: 'wiring',
  name: 'Wire It Up',
  blurb: 'Drag wires between holes to close the loop and light the LED. Five boards.',
  start(ctx: GameCtx) {
    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = document.createElement('div');
    wrap.className = 'gw';
    wrap.innerHTML = `<div class="gw-head"><p class="gw-lv"></p><p class="gw-tip"></p><p class="gw-st" aria-live="polite"></p></div>
      <svg class="gw-svg" xmlns="${NS}" role="img" aria-label="Breadboard"></svg>
      <div class="gw-foot"><button type="button" class="gw-btn" data-act="reset">reset board</button><button type="button" class="gw-btn" data-act="end">end run</button></div>`;
    ctx.root.append(style, wrap);
    const svg = wrap.querySelector('svg') as SVGSVGElement;
    const lvEl = wrap.querySelector('.gw-lv') as HTMLElement, tipEl = wrap.querySelector('.gw-tip') as HTMLElement, stEl = wrap.querySelector('.gw-st') as HTMLElement;

    let li = 0, score = 0, t0 = 0, done = false, sel: Hole | null = null, dragging = false, cursor: Hole = [0, 0];
    let wires: { a: Hole; b: Hole; el: SVGGElement }[] = [];
    let used = new Set<string>(), deadSet = new Set<string>();
    let wireLayer: SVGGElement, rubber: SVGLineElement, selMark: SVGCircleElement, curMark: SVGRectElement, ledEls: SVGGElement[] = [];
    let colorI = 0, nextTimer = 0, popTimer = 0, clock = 0;

    const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) => {
      const e = document.createElementNS(NS, tag);
      for (const k in attrs) e.setAttribute(k, String(attrs[k]));
      if (parent) parent.appendChild(e);
      return e;
    };
    const status = (msg: string, cls = '') => { stEl.textContent = msg; stEl.className = 'gw-st' + (cls ? ' ' + cls : ''); };
    const lv = () => LEVELS[li];

    function build() {
      const L = lv();
      svg.textContent = '';
      wires = []; used = new Set(); deadSet = new Set((L.dead || []).map(key)); ledEls = []; sel = null; colorI = 0;
      const W = PAD * 2 + L.cols * S, H = TOP + PAD * 2 + 10 * S + GAP;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      const defs = el('defs', {}, svg);
      const g = el('radialGradient', { id: 'gw-glow' }, defs);
      el('stop', { offset: '0', 'stop-color': '#FF6B5A', 'stop-opacity': '.95' }, g);
      el('stop', { offset: '.35', 'stop-color': '#FF6B5A', 'stop-opacity': '.45' }, g);
      el('stop', { offset: '1', 'stop-color': '#FF6B5A', 'stop-opacity': '0' }, g);
      // the board, its middle gap, and faint lines showing which holes each strip joins
      el('rect', { x: 0, y: TOP, width: W, height: H - TOP, rx: 8, fill: '#E9E3D8' }, svg);
      el('rect', { x: 4, y: TOP + PAD + 5 * S, width: W - 8, height: GAP, rx: 3, fill: '#CFC7B8' }, svg);
      for (let c = 0; c < L.cols; c++) for (const r0 of [0, 5]) {
        el('line', { x1: hx(c), y1: hy(r0), x2: hx(c), y2: hy(r0 + 4), stroke: '#D6CEC0', 'stroke-width': 9, 'stroke-linecap': 'round' }, svg);
      }
      for (let c = 0; c < L.cols; c++) for (let r = 0; r < 10; r++) {
        const x = hx(c), y = hy(r);
        if (deadSet.has(key([c, r]))) {
          el('path', { d: `M${x - 4} ${y - 4}L${x + 4} ${y + 4}M${x + 4} ${y - 4}L${x - 4} ${y + 4}`, stroke: '#B0574A', 'stroke-width': 2, 'stroke-linecap': 'round' }, svg);
        } else el('rect', { x: x - 3.5, y: y - 3.5, width: 7, height: 7, rx: 1.5, fill: '#4A4652' }, svg);
      }
      // battery: a box above the board, red lead to +, dark lead to −
      const [bp, bn] = L.bat;
      used.add(key(bp)); used.add(key(bn));
      const bx = (hx(bp[0]) + hx(bn[0])) / 2;
      el('path', { d: `M${hx(bp[0])} ${hy(bp[1])}V${TOP - 22}H${bx - 34}`, stroke: '#D9483B', 'stroke-width': 3, fill: 'none', 'stroke-linejoin': 'round' }, svg);
      el('path', { d: `M${hx(bn[0])} ${hy(bn[1])}V${TOP - 22}H${bx + 34}`, stroke: '#9C98A6', 'stroke-width': 3, fill: 'none', 'stroke-linejoin': 'round' }, svg);
      el('rect', { x: bx - 36, y: TOP - 38, width: 72, height: 32, rx: 5, fill: '#2B2933', stroke: '#8E8A96', 'stroke-width': 1.5 }, svg);
      el('rect', { x: bx - 36, y: TOP - 38, width: 22, height: 32, rx: 5, fill: '#D9483B' }, svg);
      const lab = (x: number, t: string, fill: string) => { const e = el('text', { x, y: TOP - 16, 'text-anchor': 'middle', 'font-size': 14, 'font-family': 'var(--font-mono)', fill }, svg); e.textContent = t; };
      lab(bx - 25, '+', '#fff'); lab(bx + 22, '−', '#E9E3D8'); lab(bx + 2, '9V', '#E9E3D8');
      // parts
      for (const p of L.parts) {
        used.add(key(p.a)); used.add(key(p.b));
        const ax = hx(p.a[0]), ay = hy(p.a[1]), bx2 = hx(p.b[0]), by = hy(p.b[1]);
        const mx = (ax + bx2) / 2, my = Math.min(ay, by) - 16;
        if (p.kind === 'res') {
          el('path', { d: `M${ax} ${ay}L${ax} ${my}L${bx2} ${my}L${bx2} ${by}`, stroke: '#8E8A96', 'stroke-width': 2, fill: 'none' }, svg);
          el('rect', { x: mx - 17, y: my - 6, width: 34, height: 12, rx: 6, fill: '#D8B98A', stroke: '#9C7F55', 'stroke-width': 1 }, svg);
          for (const [dx, c] of [[-9, '#8B4A2B'], [-3, '#2B2933'], [3, '#C0392B'], [10, '#C9A227']] as const) el('rect', { x: mx + dx - 1.5, y: my - 6, width: 3, height: 12, fill: c }, svg);
        } else {
          const gEl = el('g', {}, svg);
          // the anode leg is the long one, and it gets a small "+"
          el('path', { d: `M${ax} ${ay}L${ax} ${my + 2}L${mx - 4} ${my + 2}`, stroke: '#8E8A96', 'stroke-width': 2, fill: 'none' }, gEl);
          el('path', { d: `M${bx2} ${by}L${bx2} ${my + 6}L${mx + 4} ${my + 6}`, stroke: '#8E8A96', 'stroke-width': 2, fill: 'none' }, gEl);
          el('circle', { class: 'gw-glow', cx: mx, cy: my - 4, r: 34, fill: 'url(#gw-glow)' }, gEl);
          el('path', { d: `M${mx - 8} ${my + 4}V${my - 6}A8 8 0 0 1 ${mx + 8} ${my - 6}V${my + 4}Z`, fill: '#B8463C', stroke: '#7A2A23', 'stroke-width': 1 }, gEl);
          const plus = el('text', { x: ax + (ax < bx2 ? -8 : 8), y: ay - 7, 'text-anchor': 'middle', 'font-size': 11, 'font-family': 'var(--font-mono)', fill: '#B0574A' }, gEl);
          plus.textContent = '+';
          ledEls.push(gEl);
        }
      }
      wireLayer = el('g', {}, svg);
      rubber = el('line', { stroke: '#8DB580', 'stroke-width': 4, 'stroke-linecap': 'round', 'stroke-dasharray': '6 6', opacity: 0, 'pointer-events': 'none' }, svg);
      selMark = el('circle', { r: 9, fill: 'none', stroke: '#8DB580', 'stroke-width': 2.5, opacity: 0, 'pointer-events': 'none' }, svg);
      curMark = el('rect', { class: 'gw-cur', width: 18, height: 18, rx: 4, 'pointer-events': 'none' }, svg);
      cursor = [Math.min(cursor[0], L.cols - 1), cursor[1]];
      moveCursor(0, 0);
      for (const [a, b] of L.pre || []) addWire(a, b, '#D9483B');
      lvEl.textContent = `board ${li + 1} of ${LEVELS.length} · wires ${wires.length}/${L.max}`;
      tipEl.textContent = L.tip;
      t0 = performance.now();
      check();
    }

    const wirePath = (a: Hole, b: Hole) => {
      const x1 = hx(a[0]), y1 = hy(a[1]), x2 = hx(b[0]), y2 = hy(b[1]);
      const d = Math.hypot(x2 - x1, y2 - y1), bow = Math.min(26, d * .18);
      // bow the jumper a little to the side, so crossing wires stay readable
      return `M${x1} ${y1}Q${(x1 + x2) / 2 + (y2 - y1) / d * bow} ${(y1 + y2) / 2 - (x2 - x1) / d * bow - bow * .4} ${x2} ${y2}`;
    };
    function addWire(a: Hole, b: Hole, color?: string) {
      const g = el('g', { class: 'gw-wire' }, wireLayer);
      const d = wirePath(a, b);
      const c = color || WIRE_COLORS[colorI++ % WIRE_COLORS.length];
      el('path', { d, stroke: c, 'stroke-width': 5, 'stroke-linecap': 'round', fill: 'none' }, g);
      el('path', { d, class: 'gw-hit', 'stroke-width': 16 }, g);
      for (const h of [a, b]) el('circle', { cx: hx(h[0]), cy: hy(h[1]), r: 4.5, fill: c, stroke: '#2B2933', 'stroke-width': 1 }, g);
      const w = { a, b, el: g };
      wires.push(w); used.add(key(a)); used.add(key(b));
    }
    function removeWire(w: { a: Hole; b: Hole; el: SVGGElement }) {
      w.el.remove();
      wires = wires.filter((x) => x !== w);
      used.delete(key(w.a)); used.delete(key(w.b));
      check();
    }
    const holeAt = (x: number, y: number): Hole | null => {
      const L = lv();
      const c = Math.round((x - PAD - S / 2) / S);
      let best: Hole | null = null, bd = S * .62;
      for (let r = 0; r < 10; r++) {
        if (c < 0 || c >= L.cols) break;
        const d = Math.hypot(x - hx(c), y - hy(r));
        if (d < bd) { bd = d; best = [c, r]; }
      }
      return best;
    };
    const toSvg = (e: PointerEvent) => {
      const m = svg.getScreenCTM();
      if (!m) return { x: 0, y: 0 };
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
      return { x: p.x, y: p.y };
    };
    const free = (h: Hole) => !deadSet.has(key(h)) && !used.has(key(h));
    const wireAt = (h: Hole) => wires.find((w) => same(w.a, h) || same(w.b, h));

    function showSel() {
      if (sel) { selMark.setAttribute('cx', String(hx(sel[0]))); selMark.setAttribute('cy', String(hy(sel[1]))); selMark.setAttribute('opacity', '1'); }
      else { selMark.setAttribute('opacity', '0'); rubber.setAttribute('opacity', '0'); }
    }
    // pick a hole: first pick selects it, the second one lays the wire
    function pick(h: Hole) {
      if (done) return;
      const L = lv();
      if (!sel) {
        const w = wireAt(h);
        if (w) { removeWire(w); return; }
        if (!free(h)) { status(deadSet.has(key(h)) ? 'that hole is broken' : 'a part is already in that hole', 'is-bad'); return; }
        if (wires.length >= L.max) { status(`out of wires (${L.max}). tap one to pull it out`, 'is-bad'); return; }
        sel = h; showSel(); return;
      }
      if (same(sel, h)) { sel = null; showSel(); return; }
      if (!free(h)) { status(deadSet.has(key(h)) ? 'that hole is broken' : 'that hole is taken', 'is-bad'); return; }
      if (net(sel) === net(h)) { status('those holes are on the same strip: already joined', 'is-bad'); sel = null; showSel(); return; }
      addWire(sel, h);
      sel = null; showSel();
      check();
    }

    // does the loop close? nets = strips merged by wires; resistors join two nets, LEDs only conduct anode → cathode
    function solve(flip: boolean) {
      const L = lv();
      const par = new Map<number, number>();
      const find = (n: number): number => { const p = par.get(n); if (p === undefined || p === n) return n; const r = find(p); par.set(n, r); return r; };
      for (const w of wires) par.set(find(net(w.a)), find(net(w.b)));
      const P = find(net(L.bat[0])), N = find(net(L.bat[1]));
      if (P === N) return 'short';
      const parts = L.parts.map((p) => ({ p, a: find(net(p.a)), b: find(net(p.b)) }));
      let best = '';
      const seen = new Set<number>([P]), usedParts = new Set<number>();
      const dfs = (at: number) => {
        if (at === N) {
          // every LED in the loop, and every resistor too (or the LEDs pop)
          const leds = parts.every((x, i) => x.p.kind !== 'led' || usedParts.has(i));
          const res = parts.every((x, i) => x.p.kind !== 'res' || usedParts.has(i));
          if (leds && res) best = 'lit'; else if (leds) best = 'pop';
          return;
        }
        parts.forEach((x, i) => {
          if (usedParts.has(i) || best === 'lit') return;
          let to = -1;
          if (x.p.kind === 'res' || flip) { if (x.a === at) to = x.b; else if (x.b === at) to = x.a; }
          else if (x.a === at) to = x.b;
          if (to < 0 || seen.has(to)) return;
          seen.add(to); usedParts.add(i);
          dfs(to);
          seen.delete(to); usedParts.delete(i);
        });
      };
      dfs(P);
      return best || 'open';
    }
    function check() {
      const L = lv();
      lvEl.textContent = `board ${li + 1} of ${LEVELS.length} · wires ${wires.length}/${L.max}`;
      if (done) return;
      const r = solve(false);
      ledEls.forEach((g) => g.classList.toggle('gw-lit', r === 'lit'));
      if (r === 'lit') {
        done = true;
        const secs = (performance.now() - t0) / 1000;
        const bonus = Math.max(0, Math.round((45 - secs) * 2));
        score += 100 + bonus;
        ctx.score(score);
        status(`lit! +100${bonus ? `, +${bonus} time bonus` : ''}`, 'is-ok');
        nextTimer = window.setTimeout(() => {
          if (li + 1 >= LEVELS.length) { ctx.end(score); return; }
          li++; done = false; build();
        }, 1100);
        return;
      }
      if (r === 'short') { status('short circuit: + and − are joined directly', 'is-bad'); return; }
      if (r === 'pop') {
        status('pop! that LED needs its resistor in the loop', 'is-bad');
        if (!ctx.reducedMotion) {
          ledEls.forEach((g) => g.classList.add('gw-pop'));
          clearTimeout(popTimer);
          popTimer = window.setTimeout(() => ledEls.forEach((g) => g.classList.remove('gw-pop')), 140);
        }
        return;
      }
      const f = solve(true);
      if (f === 'lit' || f === 'pop') status('the loop closes, but an LED is in backwards (long leg goes to +)', 'is-bad');
      else status(wires.length ? 'the loop is still open' : '');
    }

    function moveCursor(dc: number, dr: number) {
      const L = lv();
      cursor = [Math.max(0, Math.min(L.cols - 1, cursor[0] + dc)), Math.max(0, Math.min(9, cursor[1] + dr))];
      curMark.setAttribute('x', String(hx(cursor[0]) - 9));
      curMark.setAttribute('y', String(hy(cursor[1]) - 9));
      if (sel) { rubber.setAttribute('x2', String(hx(cursor[0]))); rubber.setAttribute('y2', String(hy(cursor[1]))); }
    }

    const onDown = (e: PointerEvent) => {
      if (done || e.button > 0) return;
      wrap.classList.remove('gw-kb');
      const p = toSvg(e);
      let h = holeAt(p.x, p.y);
      // on a wire's body, a tap pulls the wire out, unless it's right on a free hole (wires can cross over holes)
      const onWire = wires.some((x) => x.el.contains(e.target as Node));
      if (h && onWire && !sel && (!free(h) || Math.hypot(p.x - hx(h[0]), p.y - hy(h[1])) > S * .25)) h = null;
      if (!h) {
        // a tap on a wire's body pulls it out
        const w = wires.find((x) => x.el.contains(e.target as Node));
        if (w && !sel) removeWire(w);
        else if (sel) { sel = null; showSel(); }
        return;
      }
      const had = sel;
      pick(h);
      if (!had && sel) {
        dragging = true;
        try { svg.setPointerCapture(e.pointerId); } catch { /* fine without */ }
        rubber.setAttribute('x1', String(hx(sel[0]))); rubber.setAttribute('y1', String(hy(sel[1])));
        rubber.setAttribute('x2', String(p.x)); rubber.setAttribute('y2', String(p.y));
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging || !sel) return;
      const p = toSvg(e);
      rubber.setAttribute('x2', String(p.x)); rubber.setAttribute('y2', String(p.y));
      rubber.setAttribute('opacity', '.8');
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      rubber.setAttribute('opacity', '0');
      if (!sel) return;
      const p = toSvg(e);
      const h = holeAt(p.x, p.y);
      // released on the start hole: stay selected (tap, then tap the other end); elsewhere on a hole: lay the wire
      if (h && !same(h, sel)) pick(h);
      else if (!h) { sel = null; showSel(); }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return;
      const k = e.key;
      const dirs: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (dirs[k]) { e.preventDefault(); wrap.classList.add('gw-kb'); moveCursor(...dirs[k]); if (sel) rubber.setAttribute('opacity', '.8'); return; }
      if (k === 'Enter' || k === ' ') {
        e.preventDefault(); wrap.classList.add('gw-kb');
        const had = sel; pick(cursor);
        if (!had && sel) { rubber.setAttribute('x1', String(hx(sel[0]))); rubber.setAttribute('y1', String(hy(sel[1]))); moveCursor(0, 0); }
        return;
      }
      if (k === 'Delete' || k === 'Backspace') { const w = wireAt(cursor); if (w && !done) { e.preventDefault(); removeWire(w); } }
    };
    const onClick = (e: MouseEvent) => {
      const act = (e.target as HTMLElement).closest('[data-act]')?.getAttribute('data-act');
      if (act === 'reset' && !done) build();
      if (act === 'end') ctx.end(score);
    };
    const tickClock = () => ctx.time?.(Math.floor((performance.now() - t0) / 1000));

    build();
    ctx.score(0);
    tickClock();
    clock = window.setInterval(tickClock, 500);
    svg.addEventListener('pointerdown', onDown);
    svg.addEventListener('pointermove', onMove);
    svg.addEventListener('pointerup', onUp);
    svg.addEventListener('pointercancel', onUp);
    wrap.addEventListener('click', onClick);
    window.addEventListener('keydown', onKey);

    return () => {
      clearTimeout(nextTimer); clearTimeout(popTimer); clearInterval(clock);
      window.removeEventListener('keydown', onKey);
      ctx.time?.(null);
      wrap.remove(); style.remove();
    };
  },
};

export default game;
