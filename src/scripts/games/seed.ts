// The daily seed and the seeded PRNG the replay-checked games share (stack-sim.ts, runner-sim.ts), plus the UTC day.
// Pure: the leaderboard Worker (guestbook-worker/src/index.ts) imports these too.

/** FNV-1a, 32 bit: the public daily seed for a game, the same for everyone that UTC day */
export function daySeed(day: string, game: string): number {
  let h = 0x811c9dc5;
  const s = `${game}|${day}`;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** today's UTC day as YYYY-MM-DD */
export const utcDay = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);

/** mulberry32: a small seeded PRNG, [0, 1). Integer ops only, so every engine gives the same sequence */
export function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
