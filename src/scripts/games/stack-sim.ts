// Tape Tower's rules as a pure, deterministic module. The client game (stack.ts) drives its round with it, and the
// guestbook Worker (guestbook-worker/src/index.ts) imports the same file to re-run a submitted round from its seed and
// tap times, so a score that wasn't actually played is rejected.
//
// Determinism: no DOM, no Math.random, no Math.sin & co (only + - * / and Math.floor / min / max / abs / round, which
// IEEE-754 makes exact in every engine). The world is a fixed logical field FW units wide, whatever the screen; the
// client only scales it. The moving scrap's position is a closed-form triangle wave of the time since it appeared,
// so the result depends only on the integer tap times (ms since the round started), never on the frame rate.
//
// The daily seed comes from the UTC day, so everyone stacks the same tower today (same start sides, offsets and
// speeds). Speed curve: the first 3 drops are slow so nearly everyone gets ~5, then it ramps so runs end in 15-60 s.

export const FW = 400; // field width, logical units
export const W0 = 220; // starting scrap width
export const MISS = 3; // an overlap under this many units is a clean miss

export interface Floor { x: number; w: number }
export interface Drop {
  kind: 'perfect' | 'cut' | 'miss';
  /** floor index the scrap landed on (or would have) */
  i: number;
  /** where the scrap was when tapped */
  at: number;
  /** the new top floor (for a miss: the falling scrap) */
  x: number;
  w: number;
  /** offcuts that fall: [x, w] */
  cuts: [number, number][];
  /** how far from a perfect drop, in units (for a miss: the gap to the tower; 0 when it touched) */
  off: number;
  gain: number;
  streak: number;
  /** a perfect streak grew the scrap back by this much */
  grew: number;
}

// the daily seed, the UTC day and the PRNG live in seed.ts (shared with runner-sim.ts)
import { daySeed as seedFor, mulberry32, utcDay } from './seed';
export { utcDay };
/** FNV-1a, 32 bit: the public daily seed for a game */
export const daySeed = (day: string, game = 'stack') => seedFor(day, game);

/** sliding speed (units / ms) for the scrap that becomes floor i (1 = the first one dropped) */
export function baseSpeed(i: number): number {
  if (i <= 3) return 0.12;
  return Math.min(0.42, 0.17 + (i - 4) * 0.013);
}

export class StackSim {
  floors: Floor[] = [{ x: (FW - W0) / 2, w: W0 }];
  score = 0;
  streak = 0;
  alive = true;
  /** the moving scrap: width, when it appeared (ms since round start), start phase, direction, speed */
  mw = W0;
  spawnT = 0;
  private p0 = 0;
  private dir = 1;
  private v = 0.12;
  private rnd: () => number;
  readonly seed: number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.rnd = mulberry32(this.seed);
    this.spawn(0);
  }

  private spawn(t: number) {
    const i = this.floors.length;
    // two draws per floor, always in this order, so the sequence only depends on the seed and the floor
    const a = this.rnd(), b = this.rnd();
    this.dir = a < 0.5 ? 1 : -1;
    this.p0 = b * 0.3; // start a little way into the sweep
    this.v = baseSpeed(i) * (0.94 + ((a * 1000) % 1) * 0.12);
    this.spawnT = t;
  }

  /** the sweep's ends for the current scrap */
  private range() {
    const lo = -this.mw * 0.25, hi = FW + this.mw * 0.25 - this.mw;
    return { lo, hi, span: hi - lo };
  }

  /** x of the moving scrap at time t (ms since round start) */
  posAt(t: number): number {
    const { lo, hi, span } = this.range();
    const d = this.p0 * span + this.v * Math.max(0, t - this.spawnT);
    const p = d - Math.floor(d / (2 * span)) * 2 * span;
    const f = p < span ? p : 2 * span - p; // 0..span
    return this.dir > 0 ? lo + f : hi - f;
  }

  get top(): Floor { return this.floors[this.floors.length - 1]; }

  /** tap at time t: lands (or misses) the moving scrap, then the next one appears at t */
  drop(t: number): Drop {
    const i = this.floors.length;
    const top = this.top;
    let mx = this.posAt(t);
    let mw = this.mw;
    const at = mx;
    const L = Math.max(mx, top.x), R = Math.min(mx + mw, top.x + top.w);
    const ov = R - L;
    if (ov < MISS) {
      this.alive = false;
      this.streak = 0;
      const gap = mx < top.x ? top.x - (mx + mw) : mx - (top.x + top.w);
      return { kind: 'miss', i, at, x: mx, w: mw, cuts: [[mx, mw]], off: Math.max(0, gap), gain: 0, streak: 0, grew: 0 };
    }
    const tol = Math.max(4, mw * 0.03);
    const off = Math.abs(mx - top.x);
    const cuts: [number, number][] = [];
    let gain = 1, grew = 0, kind: Drop['kind'];
    if (off <= tol) {
      kind = 'perfect';
      mx = top.x;
      this.streak++;
      gain = 2;
      if (this.streak % 3 === 0 && mw < W0) {
        grew = Math.min(W0 - mw, 14);
        mw += grew; mx -= grew / 2;
      }
    } else {
      kind = 'cut';
      this.streak = 0;
      if (mx < L) cuts.push([mx, L - mx]);
      if (mx + mw > R) cuts.push([R, mx + mw - R]);
      mx = L; mw = ov;
    }
    this.floors.push({ x: mx, w: mw });
    this.score += gain;
    this.mw = mw;
    this.spawn(t);
    return { kind, i, at, x: mx, w: mw, cuts, off, gain, streak: this.streak, grew };
  }
}

/** Re-run a round from its seed and tap times. ok = false if the taps aren't a possible round. */
export function replayStack(seed: number, taps: unknown): { ok: boolean; score: number; floors: number; error?: string } {
  if (!Array.isArray(taps) || taps.length > 5000) return { ok: false, score: 0, floors: 0, error: 'bad_taps' };
  const sim = new StackSim(seed);
  let prev = -1;
  for (const t of taps) {
    if (typeof t !== 'number' || !Number.isInteger(t) || t <= prev || t < 0) return { ok: false, score: 0, floors: 0, error: 'bad_taps' };
    if (!sim.alive) return { ok: false, score: 0, floors: 0, error: 'tap_after_end' };
    sim.drop(t);
    prev = t;
  }
  return { ok: true, score: sim.score, floors: sim.floors.length - 1 };
}
