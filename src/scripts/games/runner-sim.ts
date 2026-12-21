// Desk Dash's rules as a pure, deterministic module. The client game (runner.ts) drives its round with it and only
// draws; the guestbook Worker (guestbook-worker/src/index.ts) imports the same file to re-run a submitted round from
// the day's seed and the input log, so a score that wasn't actually played is rejected (the same way as stack-sim.ts).
//
// Determinism: no DOM, no Math.random, no Math.sin / hypot & co (only + - * / and Math.floor / min / max / abs / sqrt,
// which IEEE-754 makes exact in every engine). The world is in logical units (the runner is RH units tall, whatever
// the screen; the client scales it). Time advances in fixed STEP ms steps, so the result depends only on the integer
// input times, never on the frame rate. The course (where the stickers and trophies are) comes from the seed, and
// how far you've run at a given time doesn't depend on the input, so everyone gets the same course today.
//
// The input log is a list of integer ms since the round started, alternating press, release, press, release...
// (non-decreasing; it may end on a press that was still held when the round ended). Inputs at time T apply after the
// sim has stepped up to the last step boundary <= T.
//
// Feel: tap to jump, hold for a higher one (lighter gravity while held and rising, up to HOLD_MS); a press just before
// landing is remembered for BUFFER ms; the hitbox is the middle of the runner. Score = distance (1 per 30 units) + 10
// per trophy. Curve: a slow, wide-gapped start (the first 3 stickers are single and far apart, so nearly everyone
// scores), then the speed ramps and pairs / stacks (hold to clear) mix in, so a typical run lasts 15-60 s.
import { mulberry32 } from './seed';

export const STEP = 5; // ms per sim step
export const RH = 110, RW = 60; // the runner, logical units
export const ROCK = 46; // a sticker to jump (its box; the hit circle is a bit smaller)
export const GEM = 34; // a trophy
export const AHEAD = 2400; // the course is laid out this far ahead of the runner
export const PER_POINT = 30; // distance units per point
const G = 0.0026, V0 = 0.7, HOLD = 0.0012, HOLD_MS = 260, BUFFER = 120;
const MAX_MS = 30 * 60_000; // a replay that hasn't ended by now is not a real round

/** running speed (units / ms) at t ms into the round: a gentle 4 s, a steady ramp to 0.9 (~52 s), then a slow
 * creep to 1.2 (~150 s), so even a very good run ends */
export function speedAt(t: number): number {
  if (t < 4000) return 0.32;
  const v = 0.32 + (t - 4000) * 0.000012;
  if (v <= 0.9) return v;
  return Math.min(1.2, 0.9 + (t - 52_333) * 0.000003);
}

export interface Thing {
  id: number;
  kind: 'rock' | 'gem';
  /** left edge, world units along the course */
  x: number;
  /** bottom, units above the ruler */
  y: number;
  w: number;
  h: number;
  r: number;
  /** which sticker image (0 / 1) */
  look: number;
  done: boolean;
  /** the closest the hitbox came to it (units), for "close!" */
  clear: number;
}
export type SimEvent =
  | { type: 'jump'; t: number }
  | { type: 'gem'; t: number; id: number; x: number; y: number }
  | { type: 'close'; t: number; id: number; clear: number }
  | { type: 'hit'; t: number; id: number };

export class RunnerSim {
  readonly seed: number;
  t = 0;
  dist = 0;
  /** height of the runner's feet above the ruler, and its upward speed */
  jy = 0;
  vy = 0;
  onGround = true;
  held = false;
  alive = true;
  pickups = 0;
  things: Thing[] = [];
  /** what happened since the client last drained this (the replay ignores it) */
  events: SimEvent[] = [];
  private holdT = 0;
  private buffer = -1;
  private nextX = 760;
  private n = 0;
  private ids = 0;
  private rnd: () => number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.rnd = mulberry32(this.seed);
    this.layout();
  }

  get score(): number { return Math.floor(this.dist / PER_POINT) + this.pickups * 10; }
  get speed(): number { return speedAt(this.t); }

  /** the distance at which the score passes `s` (no more trophies assumed) */
  distFor(s: number): number { return (s + 1 - this.pickups * 10) * PER_POINT; }

  press(): boolean {
    if (!this.alive || this.held) return false;
    this.held = true;
    if (this.onGround) this.jump(); else this.buffer = this.t;
    return true;
  }
  release(): boolean {
    if (!this.held) return false;
    this.held = false;
    return true;
  }

  /** step up to the last step boundary <= T (ms since round start) */
  advance(T: number) {
    while (this.alive && this.t + STEP <= T) this.step();
  }

  private jump() {
    this.onGround = false; this.vy = V0; this.holdT = 0; this.buffer = -1;
    this.events.push({ type: 'jump', t: this.t });
  }

  // the course: obstacles are laid out AHEAD units in front, from fixed draws per obstacle (5, always in this order)
  private layout() {
    while (this.nextX < this.dist + AHEAD) {
      const k = this.n++;
      const x = this.nextX;
      const a = this.rnd(), b = this.rnd(), c = this.rnd(), d = this.rnd(), e = this.rnd();
      const v = speedAt(this.t + (x - this.dist) / speedAt(this.t)); // about the speed when you get there
      const look = e < 0.5 ? 0 : 1;
      const stackP = k >= 14 ? Math.min(0.28, 0.08 + (k - 14) * 0.01) : 0;
      const pairP = k >= 7 ? Math.min(0.25, 0.1 + (k - 7) * 0.01) : 0;
      let gap: number;
      if (k < 3) {
        this.rock(x, 0, look);
        gap = v * (1300 + b * 500) + 160;
      } else {
        if (a < stackP) { this.rock(x, 0, look); this.rock(x + 4, ROCK - 2, 1 - look); gap = v * 200; }
        else if (a < stackP + pairP) { this.rock(x, 0, look); this.rock(x + ROCK + 4, 0, 1 - look); gap = v * 150; }
        else { this.rock(x, 0, look); gap = 0; }
        gap += v * (700 + b * 900) + 120;
      }
      if (k >= 1 && c < 0.45) {
        const lift = RH * (0.5 + d * 0.9);
        this.things.push({ id: this.ids++, kind: 'gem', x: x + gap * 0.5, y: lift, w: GEM, h: GEM, r: GEM * 0.55, look: 0, done: false, clear: 0 });
      }
      this.nextX = x + gap;
    }
  }
  private rock(x: number, y: number, look: number) {
    this.things.push({ id: this.ids++, kind: 'rock', x, y, w: ROCK, h: ROCK, r: ROCK * 0.46, look, done: false, clear: 1e9 });
  }

  step() {
    if (!this.alive) return;
    const dt = STEP;
    this.dist += speedAt(this.t) * dt;
    this.t += dt;
    this.layout();

    // the jump: lighter gravity while held and rising, for a short while
    if (!this.onGround) {
      this.holdT += dt;
      const g = this.held && this.vy > 0 && this.holdT < HOLD_MS ? HOLD : G;
      this.vy -= g * dt;
      this.jy += this.vy * dt;
      if (this.jy <= 0) {
        this.jy = 0; this.vy = 0; this.onGround = true;
        if (this.buffer >= 0 && this.t - this.buffer < BUFFER) this.jump();
      }
    }

    // the runner's hitbox: its middle
    const hx0 = this.dist + RW * 0.3, hx1 = this.dist + RW * 0.7, hy0 = this.jy + 2, hy1 = this.jy + RH * 0.9;
    for (let i = 0; i < this.things.length; i++) {
      const o = this.things[i];
      if (o.done) continue;
      const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
      if (cx - o.r > hx1 + 4) break; // things are in course order; the rest are further ahead
      const nx = Math.max(hx0, Math.min(cx, hx1)), ny = Math.max(hy0, Math.min(cy, hy1));
      const dx = cx - nx, dy = cy - ny, d2 = dx * dx + dy * dy;
      if (o.kind === 'rock') {
        if (cx + o.r > hx0 && cx - o.r < hx1) o.clear = Math.min(o.clear, Math.sqrt(d2) - o.r);
        if (d2 < o.r * o.r) {
          o.done = true;
          this.alive = false;
          this.events.push({ type: 'hit', t: this.t, id: o.id });
          return;
        }
        if (cx + o.r < hx0) {
          o.done = true;
          if (o.clear < 12) this.events.push({ type: 'close', t: this.t, id: o.id, clear: o.clear });
        }
      } else if (d2 < o.r * o.r) {
        o.done = true;
        this.pickups++;
        this.events.push({ type: 'gem', t: this.t, id: o.id, x: o.x, y: o.y });
      }
    }
    // forget what's well behind
    let cut = 0;
    while (cut < this.things.length && this.things[cut].x + this.things[cut].w < this.dist - 400) cut++;
    if (cut) this.things.splice(0, cut);
  }
}

/** Re-run a round from its seed and input log. ok = false if the log isn't a possible round, or it hasn't ended by
 * maxMs (the Worker passes the time since the round token, so a crafted endless log can't burn its CPU). */
export function replayRunner(seed: number, log: unknown, maxMs = MAX_MS): { ok: boolean; score: number; endT: number; error?: string } {
  const bad = (error: string) => ({ ok: false, score: 0, endT: 0, error });
  if (!Array.isArray(log) || log.length > 20_000) return bad('bad_log');
  const sim = new RunnerSim(seed);
  let prev = 0;
  for (let i = 0; i < log.length; i++) {
    const t = log[i];
    if (typeof t !== 'number' || !Number.isInteger(t) || t < prev || t > maxMs) return bad('bad_log');
    sim.advance(t);
    if (!sim.alive) return bad('input_after_end');
    if (!(i % 2 === 0 ? sim.press() : sim.release())) return bad('bad_log');
    prev = t;
    sim.events.length = 0;
  }
  while (sim.alive && sim.t < maxMs) sim.step();
  if (sim.alive) return bad('no_end');
  return { ok: true, score: sim.score, endT: sim.t };
}
