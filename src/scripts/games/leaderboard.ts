// Leaderboard for the 404 games. The shell only talks to the `Leaderboard` interface. The network board talks to the
// guestbook Worker (guestbook-worker/src/index.ts, /scores routes) at PUBLIC_SCORES_URL, else PUBLIC_GUESTBOOK_URL;
// with neither, or whenever the network fails, the same calls fall back to a board kept on this device (localStorage),
// marked `offline` so the shell can say "saved on this device". Nothing here throws.
// Boards rank each name's best (case-insensitive), higher is better for every game (games that time the player convert
// to points before calling ctx.end), and ties go to whoever got there first. "today" = the current UTC day.
import { daySeed, utcDay } from './seed';

export type BoardKind = 'today' | 'all';
export interface Row { rank: number; name: string; score: number }
export interface BoardView {
  board: BoardKind;
  day: string;
  /** players on this board */
  total: number;
  /** the top N, best first */
  top: Row[];
  /** the rows around you (or around where `near` would land): up to 2 above and 2 below */
  near: Row[];
  /** your best on this board, by name */
  you: Row | null;
  /** where a score of `near` would rank (null when your best is already at least that) */
  at: number | null;
  offline?: boolean;
}
export interface Round { game: string; token: string | null; seed: number; day: string; at: number }
export interface Submitted {
  today: BoardView;
  all: BoardView;
  /** your rank / best before this score (null: not on that board yet) */
  prev: { today: number | null; all: number | null; todayBest: number | null; best: number | null };
  offline: boolean;
  /** why it didn't reach the public board (offline only) */
  note?: string;
  /** a name the server refused: the shell asks for another and nothing is saved */
  nameError?: string;
}
export interface Leaderboard {
  /** get a round token (and the day's seed) before a round; never rejects (token null when offline) */
  startRound(game: string): Promise<Round>;
  get(game: string, board: BoardKind, o?: { near?: number; name?: string; limit?: number }): Promise<BoardView>;
  submit(round: Round | null, game: string, name: string, score: number, proof?: { taps: number[] }): Promise<Submitted>;
}

/** trim, drop control characters, collapse spaces, cap at 12 characters */
export const cleanName = (s: string) =>
  Array.from(s.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim()).slice(0, 12).join('');

// ---------------------------------------------------------------------------------------------- on this device
interface Entry { name: string; score: number; at: number; day?: string }
const MAX = 200;
const key = (id: string) => `nf-game-board:${id}`;
const read = (id: string): Entry[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key(id)) || '[]');
    return Array.isArray(v) ? v.filter((e) => e && typeof e.name === 'string' && Number.isFinite(e.score)) : [];
  } catch { return []; }
};
const lc = (s: string) => s.toLowerCase();

function localView(game: string, board: BoardKind, o: { near?: number; name?: string; limit?: number } = {}): BoardView {
  const day = utcDay();
  const best = new Map<string, Entry>();
  for (const e of read(game)) {
    if (board === 'today' && (e.day || utcDay(e.at)) !== day) continue;
    const k = lc(e.name), b = best.get(k);
    if (!b || e.score > b.score || (e.score === b.score && e.at < b.at)) best.set(k, e);
  }
  const rows: Row[] = [...best.values()].sort((a, b) => b.score - a.score || a.at - b.at).map((e, i) => ({ rank: i + 1, name: e.name, score: e.score }));
  const you = o.name ? rows.find((r) => lc(r.name) === lc(o.name!)) ?? null : null;
  let at: number | null = null;
  if (o.near != null && (!you || you.score < o.near)) at = rows.filter((r) => r.score >= o.near! && (!you || r !== you)).length + 1;
  const c = at ?? you?.rank ?? 0;
  const limit = o.limit ?? 10;
  return { board, day, total: rows.length, top: rows.slice(0, limit), near: c ? rows.filter((r) => r.rank >= c - 2 && r.rank <= c + 2) : [], you, at, offline: true };
}

function localSave(game: string, name: string, score: number) {
  const all = read(game).concat({ name, score, at: Date.now(), day: utcDay() }).sort((a, b) => b.score - a.score || a.at - b.at).slice(0, MAX);
  try { localStorage.setItem(key(game), JSON.stringify(all)); } catch { /* storage full or blocked: still show it */ }
}

export const localBoard: Leaderboard = {
  async startRound(game) { const day = utcDay(); return { game, token: null, seed: daySeed(day, game), day, at: Date.now() }; },
  async get(game, board, o) { return localView(game, board, o); },
  async submit(_round, game, rawName, score) {
    const name = cleanName(rawName) || 'anon';
    const s = Math.max(0, Math.round(score));
    const pt = localView(game, 'today', { name }).you, pa = localView(game, 'all', { name }).you;
    localSave(game, name, s);
    return {
      today: localView(game, 'today', { name }), all: localView(game, 'all', { name }),
      prev: { today: pt?.rank ?? null, all: pa?.rank ?? null, todayBest: pt?.score ?? null, best: pa?.score ?? null },
      offline: true,
    };
  },
};

// ---------------------------------------------------------------------------------------------- the Worker
const env = import.meta.env as Record<string, string | undefined>;
const API = String(env.PUBLIC_SCORES_URL || env.PUBLIC_GUESTBOOK_URL || '').trim().replace(/\/+$/, '');

async function call<T>(path: string, init?: RequestInit, ms = 6000): Promise<{ ok: boolean; status: number; data: T | null }> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(API + path, { ...init, signal: ac.signal });
    let data: T | null = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally { clearTimeout(t); }
}
const postJSON = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const netBoard: Leaderboard = {
  async startRound(game) {
    const r = await call<{ token: string; seed: number; day: string }>('/scores/round', postJSON({ game }), 4000);
    if (r.ok && r.data?.token) return { game, token: r.data.token, seed: r.data.seed, day: r.data.day, at: Date.now() };
    return localBoard.startRound(game);
  },
  async get(game, board, o = {}) {
    const q = new URLSearchParams({ game, board });
    if (o.near != null) q.set('near', String(Math.max(0, Math.round(o.near))));
    if (o.name) q.set('name', o.name);
    if (o.limit) q.set('limit', String(o.limit));
    const r = await call<BoardView>(`/scores?${q}`, undefined, 5000);
    if (r.ok && r.data && Array.isArray(r.data.top)) return r.data;
    return localView(game, board, o);
  },
  async submit(round, game, rawName, score, proof) {
    const name = cleanName(rawName) || 'anon';
    const s = Math.max(0, Math.round(score));
    if (round?.token && round.game === game) {
      const r = await call<Submitted & { error?: string; message?: string; fields?: { name?: string } }>(
        '/scores', postJSON({ token: round.token, name, score: s, taps: proof?.taps }), 8000);
      if (r.ok && r.data?.today) { localSave(game, name, s); return { ...r.data, offline: false }; }
      if (r.data?.fields?.name) {
        const v = localView(game, 'today', { name });
        return { today: v, all: localView(game, 'all', { name }), prev: { today: null, all: null, todayBest: null, best: null }, offline: true, nameError: r.data.fields.name };
      }
      const res = await localBoard.submit(round, game, name, s);
      return { ...res, note: r.status ? (r.data?.message || 'the board said no') : undefined };
    }
    return localBoard.submit(round, game, name, s);
  },
};

const board: Leaderboard = API ? netBoard : localBoard;
export default board;
