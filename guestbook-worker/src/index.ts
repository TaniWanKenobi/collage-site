// Guestbook API for the collage site (static, on Cloudflare Pages and GitHub Pages). Cloudflare Worker + D1.
//   GET  /entries?before=<id>&limit=30  newest visible entries (no doodle bytes, just `doodle: true`)
//   POST /entries                       { name, message, link?, doodle? }  -> the created entry
//   GET  /doodle/:id                    the entry's doodle as image/png, cached
// Rate limit: 1 post / 30 s and 10 posts / day per SHA-256(IP_SALT + CF-Connecting-IP).
//
// Leaderboard for the 404 mini-games (schema: scores.sql):
//   POST /scores/round   { game }                        -> { token, seed, day }   (a signed, stateless round token)
//   POST /scores         { token, name, score, taps? }   -> the player's rank on today's and the all-time board
//   GET  /scores?game=&board=today|all&near=<score>&name=&limit=   -> top N + the rows around you
// See the "scores" section below for the checks.
import { daySeed, replayStack, utcDay } from '../../src/scripts/games/stack-sim';
import { replayRunner } from '../../src/scripts/games/runner-sim';

interface D1Result<T> { results: T[] }
interface D1Stmt {
  bind(...v: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<{ meta: { last_row_id: number } }>;
}
interface Env { DB: { prepare(sql: string): D1Stmt }; IP_SALT?: string; SCORE_SECRET?: string; EXTRA_ORIGINS?: string }

const ORIGINS = new Set(['https://taniwankenobi.github.io', 'https://tanishq.quest', 'https://www.tanishq.quest', 'https://tanishq-quest.pages.dev', 'http://localhost:4321', 'http://[::1]:4321']);
// Optional comma-separated extra origins (e.g. another local dev port), from a var or .dev.vars.
let extraOrigins = new Set<string>();
const MAX_BODY = 260_000;            // bytes of JSON accepted at all
const MAX_DOODLE_B64 = 200_000;      // ~150 KB of PNG once decoded
const COOLDOWN_MS = 30_000;
const DAY_MS = 86_400_000;
const PER_DAY = 10;
const DOODLE_PREFIX = 'data:image/png;base64,';

type Row = { id: number; name: string; message: string; link: string | null; created_at: number; has_doodle: number };

function cors(req: Request): Record<string, string> {
  const o = req.headers.get('Origin') || '';
  const h: Record<string, string> = { Vary: 'Origin' };
  if (ORIGINS.has(o) || extraOrigins.has(o)) {
    h['Access-Control-Allow-Origin'] = o;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function json(req: Request, body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(req), ...extra },
  });
}
const fail = (req: Request, status: number, error: string, message: string, extra: Record<string, string> = {}) =>
  json(req, { error, message }, status, extra);

const shape = (r: Row) => ({
  id: r.id, name: r.name, message: r.message, link: r.link, created_at: r.created_at, doodle: !!r.has_doodle,
});

// Trim, drop control characters (newlines kept in messages), and count length in code points.
function clean(v: unknown, multiline: boolean): string {
  if (typeof v !== 'string') return '';
  const s = v.replace(/\r\n?/g, '\n').replace(multiline ? /[\u0000-\u0009\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g, '');
  return (multiline ? s.replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ')).trim();
}
const len = (s: string) => [...s].length;

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function decodeB64(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch { return null; }
}
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

async function list(req: Request, env: Env, url: URL): Promise<Response> {
  const before = Number.parseInt(url.searchParams.get('before') || '', 10);
  const limit = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '30', 10) || 30));
  const where = Number.isFinite(before) && before > 0 ? 'AND id < ?2' : '';
  const stmt = env.DB.prepare(
    `SELECT id, name, message, link, created_at, doodle IS NOT NULL AS has_doodle
       FROM entries WHERE hidden = 0 ${where} ORDER BY id DESC LIMIT ?1`,
  );
  // Fetch one extra row to know whether there is another page.
  const { results } = await (where ? stmt.bind(limit + 1, before) : stmt.bind(limit + 1)).all<Row>();
  const more = results.length > limit;
  const page = results.slice(0, limit).map(shape);
  return json(req, { entries: page, next: more ? page[page.length - 1].id : null }, 200, { 'Cache-Control': 'no-store' });
}

async function create(req: Request, env: Env): Promise<Response> {
  if (!env.IP_SALT) return fail(req, 500, 'not_configured', 'The guestbook is missing its IP_SALT secret.');
  if (!(req.headers.get('Content-Type') || '').includes('application/json'))
    return fail(req, 415, 'bad_content_type', 'Send JSON (Content-Type: application/json).');
  const declared = Number(req.headers.get('Content-Length') || 0);
  if (declared > MAX_BODY) return fail(req, 413, 'too_large', 'That note is too big (the doodle may be too detailed).');
  const raw = await req.text();
  if (raw.length > MAX_BODY) return fail(req, 413, 'too_large', 'That note is too big (the doodle may be too detailed).');
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    body = parsed;
  } catch { return fail(req, 400, 'bad_json', 'The request body is not valid JSON.'); }

  const fields: Record<string, string> = {};
  const name = clean(body.name, false);
  const message = clean(body.message, true);
  const linkIn = clean(body.link, false);
  if (!name) fields.name = 'Add your name.';
  else if (len(name) > 40) fields.name = 'Names can be up to 40 characters.';
  if (!message) fields.message = 'Write a message.';
  else if (len(message) > 500) fields.message = 'Messages can be up to 500 characters.';

  let link: string | null = null;
  if (linkIn) {
    if (linkIn.length > 200) fields.link = 'Links can be up to 200 characters.';
    else {
      try {
        const u = new URL(linkIn);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
        link = u.href.length <= 200 ? u.href : linkIn;
      } catch { fields.link = 'Links must start with http:// or https://.'; }
    }
  }

  let doodle: string | null = null;
  if (body.doodle != null && body.doodle !== '') {
    const d = body.doodle;
    if (typeof d !== 'string' || !d.startsWith(DOODLE_PREFIX)) fields.doodle = 'Doodles must be a PNG image.';
    else {
      const b64 = d.slice(DOODLE_PREFIX.length);
      if (b64.length > MAX_DOODLE_B64) fields.doodle = 'That doodle is too big (about 150 KB max).';
      else if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) fields.doodle = 'That doodle is not valid base64.';
      else {
        const bytes = decodeB64(b64);
        if (!bytes || bytes.length < 8 || !PNG_MAGIC.every((b, i) => bytes[i] === b)) fields.doodle = 'Doodles must be a PNG image.';
        else doodle = b64;
      }
    }
  }
  if (Object.keys(fields).length) return json(req, { error: 'invalid', message: 'Some fields need a fix.', fields }, 400);

  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const ipHash = await sha256(env.IP_SALT + '|' + ip);
  const now = Date.now();
  const rate = await env.DB.prepare(
    'SELECT COUNT(*) AS n, MAX(created_at) AS last FROM entries WHERE ip_hash = ?1 AND created_at > ?2',
  ).bind(ipHash, now - DAY_MS).first<{ n: number; last: number | null }>();
  if (rate?.last && now - rate.last < COOLDOWN_MS) {
    const wait = Math.ceil((COOLDOWN_MS - (now - rate.last)) / 1000);
    return fail(req, 429, 'slow_down', `Please wait ${wait} seconds before posting again.`, { 'Retry-After': String(wait) });
  }
  if ((rate?.n ?? 0) >= PER_DAY)
    return fail(req, 429, 'daily_limit', 'You have left 10 notes today. Come back tomorrow!', { 'Retry-After': '3600' });

  const res = await env.DB.prepare(
    'INSERT INTO entries (name, message, link, doodle, created_at, ip_hash) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
  ).bind(name, message, link, doodle, now, ipHash).run();
  const id = res.meta.last_row_id;
  return json(req, { entry: { id, name, message, link, created_at: now, doodle: !!doodle } }, 201);
}

async function doodle(req: Request, env: Env, id: number): Promise<Response> {
  const row = await env.DB.prepare('SELECT doodle FROM entries WHERE id = ?1 AND hidden = 0')
    .bind(id).first<{ doodle: string | null }>();
  const bytes = row?.doodle ? decodeB64(row.doodle) : null;
  if (!bytes) return new Response('Not found', { status: 404, headers: { ...cors(req), 'Cache-Control': 'no-store' } });
  return new Response(bytes, {
    headers: {
      'Content-Type': 'image/png',
      // A doodle never changes; a week keeps moderation (hiding) effective within a reasonable time.
      'Cache-Control': 'public, max-age=604800',
      'X-Content-Type-Options': 'nosniff',
      ...cors(req),
    },
  });
}

// ===================================================================================================== scores
// A round token is `game.day.iat.nonce.sig`, sig = HMAC-SHA256(SCORE_SECRET (or IP_SALT), the rest). Nothing is
// stored until a score is posted; the nonce goes in scores.nonce (UNIQUE), so a token works once. Checks on POST:
// a valid unexpired token for that game, a minimum time since the round was issued, a per-game cap on the score for
// that time, a name filter, 1 score / 3 s and 300 / day per IP hash. Desk Dash ('runner', the 404's one game now) and
// Tape Tower ('stack') also send their input log, and the round is re-run with the shared rules (src/scripts/games/
// runner-sim.ts, stack-sim.ts) from the day's seed: the score must match exactly, and the run must have ended within
// the time since the token was issued. Boards rank each name's best (case-insensitive); ties go to whoever got there first.

const TOKEN_TTL = 60 * 60_000;
const SCORE_COOLDOWN_MS = 3_000;
const SCORES_PER_DAY = 300;
// Minimum ms from the round token to the score (a round includes a ~2 s countdown), and the most a score can be for
// a round that took `s` seconds. Generous on purpose: they stop absurd numbers; the replay stops the rest (runner,
// stack). Only 'runner' ships on the site; the others stay so old clients / the dev game lab still work.
const RULES: Record<string, { minMs: number; cap(s: number): number }> = {
  lightsout: { minMs: 28_000, cap: () => 250 },        // 30 s round, +1 / +3 a tap
  toss:      { minMs: 28_000, cap: () => 400 },        // 30 s round, up to +5 a throw
  keepy:     { minMs: 1_000,  cap: (s) => 6 * s + 5 }, // taps before it lands
  wiring:    { minMs: 5_000,  cap: () => 1_000 },      // 5 levels x (100 + up to 90)
  maze:      { minMs: 8_000,  cap: () => 1_500 },      // stickers + time bonus over 3 mazes
  hunt:      { minMs: 3_000,  cap: () => 975 },        // 999 - 10 a second
  stack:     { minMs: 1_000,  cap: (s) => 4 * s + 10 },
  glider:    { minMs: 1_500,  cap: (s) => 1.5 * s + 3 },
  // Desk Dash: the first sticker arrives ~2 s in (a quick replay skips the countdown); at most ~40 points / s of
  // distance at full speed plus trophies (+10 each, under one a second)
  runner:    { minMs: 1_800,  cap: (s) => 50 * s + 30 },
  merge:     { minMs: 2_000,  cap: (s) => 12 * s + 60 },
  breakout:  { minMs: 1_500,  cap: (s) => 8 * s + 10 },
  snake:     { minMs: 1_500,  cap: (s) => 4 * s + 5 },
};

const enc = (s: string) => new TextEncoder().encode(s);
const b64u = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function sign(secret: string, msg: string) {
  const key = await crypto.subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc(msg)));
}
function sameStr(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const scoreSecret = (env: Env) => env.SCORE_SECRET || env.IP_SALT || '';

async function readJSON(req: Request, max = 64_000): Promise<Record<string, unknown> | null> {
  if (!(req.headers.get('Content-Type') || '').includes('application/json')) return null;
  const raw = await req.text();
  if (raw.length > max) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

// Names: 1-12 characters, no control characters, and a small word filter (leetspeak folded, letters only).
const BAD = /(fuck|shit|cunt|nigg|fag|bitch|whore|slut|rape|nazi|hitler|kike|chink|spic|retard|tranny|porn|penis|vagina|dick|cock|pussy|asshole)/;
const cleanName = (v: unknown) => [...clean(v, false)].slice(0, 12).join('').trim();
function nameOk(n: string) {
  const folded = n.toLowerCase().replace(/[0]/g, 'o').replace(/[@4]/g, 'a').replace(/[1!|]/g, 'i').replace(/3/g, 'e')
    .replace(/[5$]/g, 's').replace(/7/g, 't').replace(/[^a-z]/g, '');
  return !BAD.test(folded);
}

type Board = 'today' | 'all';
type RankRow = { rank: number; name: string; score: number };
// each name's best (case-insensitive), ranked; ?1 = game, ?2 = day ('' for all time)
const CTE = `WITH b AS (
    SELECT name, score, created_at, ROW_NUMBER() OVER (PARTITION BY lower(name) ORDER BY score DESC, created_at ASC) AS rn
      FROM scores WHERE game = ?1 AND hidden = 0 AND (?2 = '' OR day = ?2)
  ), r AS (
    SELECT name, score, ROW_NUMBER() OVER (ORDER BY score DESC, created_at ASC) AS rank FROM b WHERE rn = 1
  )`;

const youRow = (env: Env, game: string, dayArg: string, name: string) =>
  env.DB.prepare(`${CTE} SELECT rank, name, score FROM r WHERE lower(name) = lower(?3)`).bind(game, dayArg, name).first<RankRow>();

/** a board: the top `limit`, the total, your row (by name), where `near` would rank, and the rows around you / it */
async function view(env: Env, game: string, board: Board, day: string, o: { name?: string; near?: number | null; limit?: number }) {
  const dayArg = board === 'today' ? day : '';
  const limit = Math.min(100, Math.max(3, o.limit ?? 10));
  const total = (await env.DB.prepare(`${CTE} SELECT COUNT(*) AS n FROM r`).bind(game, dayArg).first<{ n: number }>())?.n ?? 0;
  const you = o.name ? await youRow(env, game, dayArg, o.name) : null;
  let at: number | null = null;
  if (o.near != null && (!you || you.score < o.near)) {
    // where a score of `near` would land (your own older best doesn't count against it)
    const c = await env.DB.prepare(`${CTE} SELECT COUNT(*) AS n FROM r WHERE score >= ?3 AND lower(name) != lower(?4)`)
      .bind(game, dayArg, o.near, o.name || '').first<{ n: number }>();
    at = (c?.n ?? 0) + 1;
  }
  const center = at ?? you?.rank ?? 0;
  const { results } = await env.DB.prepare(`${CTE} SELECT rank, name, score FROM r WHERE rank <= ?3 OR rank BETWEEN ?4 AND ?5 ORDER BY rank`)
    .bind(game, dayArg, limit, Math.max(1, center - 2), center ? center + 2 : 0).all<RankRow>();
  const top = results.filter((r) => r.rank <= limit);
  const near = center ? results.filter((r) => r.rank >= center - 2 && r.rank <= center + 2) : [];
  return { board, day, total, top, near, you: you ?? null, at };
}

async function round(req: Request, env: Env): Promise<Response> {
  const secret = scoreSecret(env);
  if (!secret) return fail(req, 500, 'not_configured', 'The leaderboard is missing its SCORE_SECRET.');
  const body = await readJSON(req, 2_000);
  const game = typeof body?.game === 'string' ? body.game : '';
  if (!RULES[game]) return fail(req, 400, 'bad_game', 'No such game.');
  const iat = Date.now();
  const day = utcDay(iat);
  const nonce = crypto.randomUUID().replace(/-/g, '');
  const msg = `${game}.${day}.${iat}.${nonce}`;
  const token = `${msg}.${await sign(secret, msg)}`;
  return json(req, { token, seed: daySeed(day, game), day, ttl: TOKEN_TTL }, 200, { 'Cache-Control': 'no-store' });
}

async function submit(req: Request, env: Env): Promise<Response> {
  const secret = scoreSecret(env);
  if (!secret || !env.IP_SALT) return fail(req, 500, 'not_configured', 'The leaderboard is missing its secrets.');
  const body = await readJSON(req);
  if (!body) return fail(req, 400, 'bad_json', 'Send JSON (Content-Type: application/json).');
  const now = Date.now();

  // the token
  const parts = typeof body.token === 'string' ? body.token.split('.') : [];
  if (parts.length !== 5) return fail(req, 400, 'bad_token', 'That round token is not valid.');
  const [game, day, iatS, nonce, sig] = parts;
  if (!sameStr(sig, await sign(secret, `${game}.${day}.${iatS}.${nonce}`))) return fail(req, 400, 'bad_token', 'That round token is not valid.');
  const iat = Number(iatS);
  const rules = RULES[game];
  if (!rules || !Number.isFinite(iat)) return fail(req, 400, 'bad_token', 'That round token is not valid.');
  const elapsed = now - iat;
  if (elapsed > TOKEN_TTL) return fail(req, 400, 'expired', 'That round is too old to save. Play another!');
  // (the UNIQUE nonce below is the real guard; this just answers a reuse with the right error before the rate limit)
  if (await env.DB.prepare('SELECT 1 AS x FROM scores WHERE nonce = ?1').bind(nonce).first())
    return fail(req, 409, 'token_used', 'That round was already saved.');

  // the score
  const score = body.score;
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 1_000_000)
    return fail(req, 400, 'bad_score', 'That score is not valid.');
  if (elapsed < rules.minMs) return fail(req, 400, 'too_fast', 'That round was too quick to count.');
  if (score > rules.cap(elapsed / 1000)) return fail(req, 400, 'too_high', 'That score is too high for the time played.');
  if (game === 'stack') {
    const taps = body.taps;
    const r = replayStack(daySeed(day, game), taps);
    const lastTap = Array.isArray(taps) && taps.length ? Number(taps[taps.length - 1]) : 0;
    if (!r.ok || r.score !== score || lastTap > elapsed + 1_000)
      return fail(req, 400, 'replay_mismatch', "That tower doesn't add up, so it wasn't saved.");
  }
  if (game === 'runner') {
    // re-run the press / release log; it must end (a hit) within the time since the token, and score the same
    const r = replayRunner(daySeed(day, game), body.taps, elapsed + 1_000);
    if (!r.ok || r.score !== score)
      return fail(req, 400, 'replay_mismatch', "That run doesn't add up, so it wasn't saved.");
  }

  // the name
  const name = cleanName(body.name);
  if (!name) return json(req, { error: 'invalid', message: 'Add your name.', fields: { name: 'Add your name.' } }, 400);
  if (!nameOk(name)) return json(req, { error: 'invalid', message: 'Pick another name.', fields: { name: 'Pick another name.' } }, 400);

  // rate limit
  const ipHash = await sha256(env.IP_SALT + '|' + (req.headers.get('CF-Connecting-IP') || 'unknown'));
  const rate = await env.DB.prepare('SELECT COUNT(*) AS n, MAX(created_at) AS last FROM scores WHERE ip_hash = ?1 AND created_at > ?2')
    .bind(ipHash, now - DAY_MS).first<{ n: number; last: number | null }>();
  if (rate?.last && now - rate.last < SCORE_COOLDOWN_MS) {
    const wait = Math.ceil((SCORE_COOLDOWN_MS - (now - rate.last)) / 1000);
    return fail(req, 429, 'slow_down', `Wait ${wait} s and try again.`, { 'Retry-After': String(wait) });
  }
  if ((rate?.n ?? 0) >= SCORES_PER_DAY) return fail(req, 429, 'daily_limit', 'That is a lot of games today. Come back tomorrow!', { 'Retry-After': '3600' });

  const prevToday = await youRow(env, game, day, name);
  const prevAll = await youRow(env, game, '', name);
  try {
    await env.DB.prepare('INSERT INTO scores (game, name, score, day, created_at, ip_hash, nonce, elapsed_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
      .bind(game, name, score, day, now, ipHash, nonce, elapsed).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e))) return fail(req, 409, 'token_used', 'That round was already saved.');
    throw e;
  }
  const today = await view(env, game, 'today', day, { name });
  const all = await view(env, game, 'all', day, { name });
  return json(req, {
    saved: { game, name, score, day },
    today, all,
    prev: { today: prevToday?.rank ?? null, all: prevAll?.rank ?? null, todayBest: prevToday?.score ?? null, best: prevAll?.score ?? null },
  }, 201);
}

async function boards(req: Request, env: Env, url: URL): Promise<Response> {
  const game = url.searchParams.get('game') || '';
  if (!RULES[game]) return fail(req, 400, 'bad_game', 'No such game.');
  const board: Board = url.searchParams.get('board') === 'all' ? 'all' : 'today';
  const nearS = url.searchParams.get('near');
  const near = nearS != null && /^\d{1,7}$/.test(nearS) ? Number(nearS) : null;
  const name = cleanName(url.searchParams.get('name') || '') || undefined;
  const limit = Number.parseInt(url.searchParams.get('limit') || '10', 10) || 10;
  return json(req, await view(env, game, board, utcDay(), { name, near, limit }), 200, { 'Cache-Control': 'no-store' });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    extraOrigins = new Set((env.EXTRA_ORIGINS || '').split(',').map((x) => x.trim()).filter(Boolean));
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
    try {
      if (path === '/scores/round') {
        if (req.method === 'POST') return await round(req, env);
        return fail(req, 405, 'method_not_allowed', 'Use POST.', { Allow: 'POST, OPTIONS' });
      }
      if (path === '/scores') {
        if (req.method === 'GET') return await boards(req, env, url);
        if (req.method === 'POST') return await submit(req, env);
        return fail(req, 405, 'method_not_allowed', 'Use GET or POST.', { Allow: 'GET, POST, OPTIONS' });
      }
      if (path === '/entries') {
        if (req.method === 'GET') return await list(req, env, url);
        if (req.method === 'POST') return await create(req, env);
        return fail(req, 405, 'method_not_allowed', 'Use GET or POST.', { Allow: 'GET, POST, OPTIONS' });
      }
      const m = path.match(/^\/doodle\/(\d+)(?:\.png)?$/);
      if (m && req.method === 'GET') return await doodle(req, env, Number(m[1]));
      if (path === '/') return json(req, { ok: true, service: 'guestbook' });
      return fail(req, 404, 'not_found', 'No such route.');
    } catch (e) {
      console.error(e);
      return fail(req, 500, 'server_error', 'Something went wrong on our side. Try again in a bit.');
    }
  },
};
