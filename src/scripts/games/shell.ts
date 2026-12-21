// The 404 easter egg's shell: one game, Desk Dash (runner.ts). The trigger opens it with a "you found Desk Dash" stamp
// on the 3-2-1 countdown card, then the HUD (score, clock, the next rival on today's board with a "passed <name>!" pop)
// and the end screen (score, best, a one-tap name + submit, and the leaderboard: Today / All-time tabs, top 3 + the rows
// around you, "N to pass <name>", the rank climb). Replay is instant (the button, Space / Enter, or a tap outside the
// card); quitting (✕ / Esc) closes the layer back to the 404. The board is leaderboard.ts (the guestbook Worker, or
// this device when offline). The other game modules in this folder stay on disk but aren't in GAMES / the glob below,
// so they aren't bundled. Styles: styles/404.css (the .gm block). Opened by pages/404.astro once the trigger fires
// (or ?game=runner).
import type { Game, GameCtx, GameSticker } from './types';
import board, { cleanName, type BoardKind, type BoardView, type Round, type Row, type Submitted } from './leaderboard';
import { daySeed, utcDay } from './seed';

interface Rivals { list: Row[]; ready: boolean; subs: Set<() => void> }

export interface ShellOpts {
  stickers: GameSticker[];
  me: string;
  /** "back to the collage" link */
  home: string;
  /** the game to open (only 'runner' ships, so anything here opens it) */
  game?: string | null;
  /** the trigger's stamp: true when it was found by playing (shows "you found it") */
  found?: boolean;
  onClose?(): void;
}

export const GAMES: { id: string; name: string; blurb: string }[] = [
  { id: 'runner', name: 'Desk Dash', blurb: 'Tap, Space or ↑ to jump the stickers. Hold to jump higher. Esc quits.' },
];
const GAME = GAMES[0].id;

const loaders = import.meta.glob<{ default: Game }>(['./runner.ts']);
const loaderFor = (id: string) => loaders[`./${id}.ts`];

const bestKey = (id: string) => `nf-game-best:${id}`;
const NAME_KEY = 'nf-game-name';
const store = {
  get(k: string) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* blocked */ } },
};

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

let open = false;
let uidN = 0;

export function openGames(opts: ShellOpts) {
  if (open) return;
  open = true;
  const rm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const prevFocus = document.activeElement as HTMLElement | null;
  const prevOverflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';

  const wrap = h('div', 'gm');
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', '404 mini-games');
  if (rm) wrap.classList.add('gm-rm');
  const root = h('div', 'gm-root');
  const hud = h('div', 'gm-hud mono');
  const hudName = h('span', 'gm-hud-name');
  const hudScore = h('span', 'gm-hud-score', '0');
  const hudTime = h('span', 'gm-hud-time');
  const hudNext = h('span', 'gm-hud-next');
  const quit = h('button', 'gm-x', '✕');
  quit.type = 'button';
  quit.setAttribute('aria-label', 'Quit the game (Esc)');
  hudScore.setAttribute('aria-live', 'off');
  hud.append(hudName, hudScore, hudTime, hudNext, quit);
  hud.hidden = true;
  const panel = h('div', 'gm-panel');
  // One polite status line for what the screen shows but a screen reader would not hear: the round's end and score.
  const status = h('p', 'sr-only');
  status.setAttribute('role', 'status');
  wrap.append(root, hud, panel, status);
  document.body.append(wrap);
  // A real modal (WCAG 2.4.3, 2.4.11, 4.1.2): the page behind goes inert while the game is open, so Tab stays inside and
  // a key press can't follow the link that had focus under the layer; focus moves into the layer and returns on close.
  const behind = [...document.body.children].filter((el): el is HTMLElement => el !== wrap && el instanceof HTMLElement && !el.inert);
  behind.forEach((el) => { el.inert = true; });
  wrap.tabIndex = -1;
  wrap.style.outline = 'none'; // the layer itself takes focus only as a holding place; no ring around the whole screen
  wrap.focus({ preventScroll: true });

  let state: 'idle' | 'loading' | 'count' | 'play' | 'end' = 'idle';
  let cleanup: (() => void) | null = null;
  let timers: number[] = [];
  let stamped = false; // the "you found Desk Dash" stamp shows on the first countdown only

  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };
  const stopGame = () => {
    clearTimers();
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } }
    cleanup = null;
    root.replaceChildren();
    root.removeAttribute('style');
    root.className = 'gm-root';
    hud.hidden = true;
  };
  const showPanel = (...kids: Node[]) => {
    panel.replaceChildren(...kids);
    panel.hidden = false;
    wrap.classList.add('has-panel');
  };
  const hidePanel = () => { panel.hidden = true; panel.replaceChildren(); wrap.classList.remove('has-panel'); };

  // ---- rounds: a round token is fetched while the countdown runs (or on the end screen, for an instant replay) ----
  let pending: { game: string; p: Promise<Round>; at: number } | null = null;
  const roundFor = (id: string) => {
    const p = pending && pending.game === id && Date.now() - pending.at < 20 * 60_000 ? pending.p : board.startRound(id);
    pending = null;
    return p;
  };
  const prefetch = (id: string) => { pending = { game: id, p: board.startRound(id), at: Date.now() }; };

  async function start(id: string, quick = false) {
    stopGame();
    const load = loaderFor(id);
    if (!load) { close(); return; }
    state = 'loading';
    const roundP = roundFor(id);
    const name = cleanName(store.get(NAME_KEY) || '');
    // today's board, for the live rivals in the HUD (and Desk Dash's flags)
    const rivals: Rivals = { list: [], ready: false, subs: new Set() };
    board.get(id, 'today', { limit: 100, name }).then((v) => {
      rivals.list = v.top.filter((r) => !name || r.name.toLowerCase() !== name.toLowerCase());
      rivals.ready = true;
      rivals.subs.forEach((f) => f());
    });
    const meta = GAMES.find((g) => g.id === id);
    if (meta) wrap.setAttribute('aria-label', meta.name);
    status.textContent = '';
    // focus stays in the layer (not on a replay button that is about to be removed)
    if (!wrap.contains(document.activeElement) || panel.contains(document.activeElement)) wrap.focus({ preventScroll: true });
    const card = h('div', 'gm-card gm-count');
    if (opts.found !== false && !stamped) card.append(h('div', 'gm-stamp mono', `you found ${meta?.name ?? 'it'}`));
    stamped = true;
    card.append(h('h2', 'gm-h', meta?.name ?? id), h('p', 'gm-blurb', meta?.blurb ?? ''));
    const num = h('div', 'gm-num', '…');
    num.setAttribute('aria-live', 'polite');
    card.append(num);
    showPanel(card);
    let game: Game;
    try { game = (await load()).default; }
    catch (e) { console.error(e); num.textContent = 'could not load'; return; }
    if (state !== 'loading') return; // quit while loading
    (card.querySelector('.gm-blurb') as HTMLElement).textContent = game.blurb;
    state = 'count';
    const go = async () => {
      // the seed comes with the round; if the token is slow, today's public seed is the same one
      const round = await Promise.race([roundP, new Promise<null>((r) => setTimeout(() => r(null), 600))]);
      if (state !== 'count') return;
      play(game, roundP, round?.seed ?? daySeed(utcDay(), game.id), rivals);
    };
    if (quick) {
      // replay: no 3-2-1, straight back in
      num.textContent = 'go';
      go();
      return;
    }
    let n = 3;
    const step = () => {
      if (n === 0) { go(); return; }
      num.textContent = String(n);
      if (!rm && num.animate) num.animate([{ transform: 'scale(1.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 260, easing: 'ease-out' });
      n--;
      timers.push(window.setTimeout(step, 650));
    };
    step();
  }

  function play(game: Game, roundP: Promise<Round>, seed: number, rivals: Rivals) {
    hidePanel();
    state = 'play';
    hud.hidden = false;
    hudName.textContent = game.name;
    hudScore.textContent = '0';
    hudTime.textContent = '';
    hudNext.textContent = '';
    let done = false, cur = 0, passedAll = false;
    // the next rival above a score (strictly more is a pass; ties rank the earlier score first)
    const nextAbove = (sc: number) => {
      let t: Row | null = null;
      for (const r of rivals.list) if (r.score >= sc && (!t || r.score < t.score || (r.score === t.score && r.rank > t.rank))) t = r;
      return t;
    };
    let target = nextAbove(0);
    const showNext = () => {
      target = nextAbove(cur);
      hudNext.textContent = target ? `next: ${target.name} ${target.score}` : rivals.list.length && passedAll ? '#1 today' : '';
    };
    rivals.subs.add(showNext);
    showNext();
    const popRival = (text: string) => {
      const p = h('div', 'gm-rival mono', text);
      wrap.append(p);
      timers.push(window.setTimeout(() => p.remove(), 1400));
    };
    const ctx: GameCtx = {
      root,
      stickers: opts.stickers,
      me: opts.me,
      reducedMotion: rm,
      seed,
      score(n) {
        if (done) return;
        cur = Math.round(n);
        hudScore.textContent = String(cur);
        // passed someone on today's board? (one pop per score update: the most recent one passed)
        const was = target;
        if (was && cur > was.score) {
          let last = was;
          while (target && cur > target.score) { last = target; target = nextAbove(target.score + 1); }
          if (!target) passedAll = true;
          popRival(target ? `passed ${last.name}!` : `passed ${last.name}! #1 today`);
        }
        showNext();
      },
      time(s) { if (!done) hudTime.textContent = s == null ? '' : `${Math.max(0, Math.ceil(s))}s`; },
      end(final, proof) {
        if (done) return;
        done = true;
        rivals.subs.delete(showNext);
        // let the game's own handler finish before tearing it down
        timers.push(window.setTimeout(() => { if (state === 'play') end(game, final, roundP, proof); }, 0));
      },
      target(sc) {
        if (!rivals.list.length) return null;
        // today's real #10 (when that's you, the next rank above you instead)
        const tenth = rivals.list.find((r) => r.rank === 10) ?? null;
        const r = tenth && sc <= tenth.score ? tenth : nextAbove(sc);
        return r ? { score: r.score, name: r.name, label: `#${r.rank} · ${r.name} ${r.score}` } : null;
      },
      next(sc) { const r = nextAbove(sc); return r ? { score: r.score, name: r.name, rank: r.rank } : null; },
      onTargets(fn) { rivals.subs.add(fn); return () => rivals.subs.delete(fn); },
    };
    try { cleanup = game.start(ctx); }
    catch (e) { console.error(e); close(); }
  }

  async function end(game: Game, final: number, roundP: Promise<Round>, proof?: { taps: number[] }) {
    stopGame();
    state = 'end';
    prefetch(game.id); // the next round's token, so Replay starts at once
    const score = Math.max(0, Math.round(final));
    const prevBest = Number(store.get(bestKey(game.id)) || 0);
    const isBest = score > prevBest;
    if (isBest) store.set(bestKey(game.id), String(score));
    const card = h('div', 'gm-card gm-end');
    card.append(h('p', 'gm-kicker mono', game.name), h('div', 'gm-final', String(score)));
    const bestLine = isBest && prevBest > 0 ? `new best! (was ${prevBest})` : isBest ? 'your first score here' : `your best: ${prevBest}`;
    card.append(h('p', 'gm-best mono', bestLine));
    status.textContent = `${game.name} over: ${score} points, ${bestLine}.`;

    // ---- the board: Today / All-time tabs, top 3 + the rows around you, and how far the next rank is ----
    const views: Partial<Record<BoardKind, BoardView>> = {};
    let kind: BoardKind = 'today';
    let saved: Submitted | null = null;
    let myName = cleanName(store.get(NAME_KEY) || '');
    const tabs = h('div', 'gm-tabs mono');
    tabs.setAttribute('role', 'tablist');
    // The full tab pattern (WCAG 4.1.2, 2.1.1): one Tab stop, arrow / Home / End keys move between the tabs, and the
    // board is the tab panel they control.
    const uid = `gm${++uidN}`;
    tabs.setAttribute('aria-label', 'Leaderboard');
    const pick = (k: BoardKind) => {
      kind = k; syncTabs(); show();
      if (!views[k]) fetchView(k).then(() => { if (kind === k && state === 'end') show(); });
    };
    const tabBtn = (k: BoardKind, label: string) => {
      const b = h('button', 'gm-tab', label);
      b.type = 'button';
      b.id = `${uid}-tab-${k}`;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-controls', `${uid}-board`);
      b.addEventListener('click', () => pick(k));
      return b;
    };
    const tToday = tabBtn('today', 'Today'), tAll = tabBtn('all', 'All-time');
    tabs.append(tToday, tAll);
    tabs.addEventListener('keydown', (e) => {
      const to: BoardKind | null = e.key === 'ArrowLeft' || e.key === 'Home' ? 'today' : e.key === 'ArrowRight' || e.key === 'End' ? 'all' : null;
      if (!to) return;
      e.preventDefault();
      pick(to);
      (to === 'today' ? tToday : tAll).focus();
    });
    const syncTabs = () => {
      tToday.setAttribute('aria-selected', String(kind === 'today'));
      tAll.setAttribute('aria-selected', String(kind === 'all'));
      tToday.tabIndex = kind === 'today' ? 0 : -1;
      tAll.tabIndex = kind === 'all' ? 0 : -1;
      boardEl.setAttribute('aria-labelledby', `${uid}-tab-${kind}`);
    };
    const boardEl = h('ol', 'gm-board mono');
    boardEl.id = `${uid}-board`;
    boardEl.setAttribute('role', 'tabpanel');
    boardEl.setAttribute('aria-live', 'polite');
    syncTabs();
    const sum = h('div', 'gm-sum mono');
    // messages about the name (empty, refused) and the board: announced, and tied to the name field (WCAG 3.3.1, 4.1.3)
    const note = h('p', 'gm-note mono');
    note.id = `${uid}-note`;
    note.setAttribute('role', 'status');
    note.hidden = true;

    const fetchView = async (k: BoardKind) => {
      if (!views[k]) views[k] = await board.get(game.id, k, { near: score, name: myName || undefined });
      return views[k]!;
    };

    let climbAnim = 0;
    function show(climb = false) {
      const v = views[kind];
      cancelAnimationFrame(climbAnim);
      if (!v) { boardEl.replaceChildren(h('li', 'gm-empty', '…')); sum.replaceChildren(); return; }
      // rows: saved -> the server's ranks as they are; before saving -> a ghost "you" row where this score would land
      const ghost = !saved && v.at != null;
      const me = (r: Row) => !!myName && r.name.toLowerCase() === myName.toLowerCase();
      const shift = (r: Row): Row => (ghost && r.rank >= v.at! && !me(r) ? { ...r, rank: r.rank + 1 } : r);
      const mine = saved || !ghost ? v.you : null;
      const myRank = ghost ? v.at! : mine?.rank ?? 0;
      const rows = new Map<number, Row & { you?: boolean }>();
      const head = Math.max(3, myRank && myRank <= 6 ? myRank + 2 : 3);
      for (const r of v.top.slice(0, head)) if (!(ghost && me(r))) rows.set(shift(r).rank, shift(r));
      for (const r of v.near) if (!(ghost && me(r))) rows.set(shift(r).rank, shift(r));
      if (ghost) rows.set(v.at!, { rank: v.at!, name: myName || 'you', score, you: true });
      const list = [...rows.values()].sort((a, b) => a.rank - b.rank);
      boardEl.replaceChildren();
      if (!list.length) boardEl.append(h('li', 'gm-empty', kind === 'today' ? 'no scores yet today: be the first' : 'no scores yet'));
      let prev = 0;
      for (const r of list) {
        if (prev && r.rank > prev + 1) boardEl.append(h('li', 'gm-gap', '⋯'));
        prev = r.rank;
        const isMe = r.you || (!ghost && me(r));
        const li = h('li', isMe ? 'is-me' : '');
        if (r.you) li.classList.add('is-ghost');
        li.append(h('span', 'gm-b-rank', `#${r.rank}`), h('span', 'gm-b-name', r.name), h('span', 'gm-b-score', String(r.score)));
        if (isMe && climb) li.classList.add('is-climb');
        boardEl.append(li);
      }
      // summary: "#37 of 214 today", "3 to pass sam (#36)", "2 away from the top 10"
      sum.replaceChildren();
      const total = ghost && !v.you ? v.total + 1 : v.total;
      const myScore = ghost ? score : mine?.score ?? score;
      if (myRank) {
        const line = h('p', 'gm-sum-rank');
        const num = h('b', 'gm-rank-num', `#${myRank}`);
        line.append(ghost ? 'this would be ' : '', num, ` of ${total} ${kind === 'today' ? 'today' : 'all-time'}`);
        sum.append(line);
        const above = list.filter((r) => r.rank === myRank - 1)[0];
        if (myRank === 1) sum.append(h('p', 'gm-sum-sub', kind === 'today' ? 'top of today’s board' : 'top of the board, ever'));
        else if (above) sum.append(h('p', 'gm-sum-sub', `${above.score - myScore + 1} to pass ${above.name} (#${above.rank})`));
        const tenth = v.top[9];
        if (myRank > 10 && tenth) {
          const gap = tenth.score - myScore + 1;
          if (gap <= 10 || myRank <= 20) sum.append(h('p', 'gm-sum-sub is-hot', `${gap} away from the top 10`));
        }
        if (climb) {
          const from = (kind === 'today' ? saved?.prev.today : saved?.prev.all) ?? total;
          if (from > myRank && !rm) {
            const t0 = performance.now(), dur = Math.min(1100, 350 + (from - myRank) * 60);
            const stepN = (t: number) => {
              const k = Math.min(1, (t - t0) / dur), e = 1 - (1 - k) ** 3;
              num.textContent = `#${Math.round(from - (from - myRank) * e)}`;
              if (k < 1) climbAnim = requestAnimationFrame(stepN);
            };
            num.textContent = `#${from}`;
            climbAnim = requestAnimationFrame(stepN);
          }
          const was = kind === 'today' ? saved?.prev.today : saved?.prev.all;
          if (was && was > myRank) sum.append(h('p', 'gm-sum-sub', `up from #${was}`));
        }
      }
      if (v.offline && !saved) { note.hidden = false; note.textContent = 'offline: scores save on this device'; }
    }

    const form = h('form', 'gm-form');
    const input = h('input', 'gm-input');
    input.type = 'text';
    input.maxLength = 12;
    input.placeholder = 'your name';
    input.setAttribute('autocomplete', 'nickname');
    input.setAttribute('aria-label', 'Your name for the leaderboard (12 characters max)');
    input.setAttribute('enterkeyhint', 'done');
    input.setAttribute('aria-describedby', note.id);
    input.value = myName;
    const save = h('button', 'gm-btn', 'Save score');
    save.type = 'submit';
    form.append(input, save);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = cleanName(input.value);
      if (!name) {
        input.setAttribute('aria-invalid', 'true');
        note.hidden = false; note.textContent = 'type a name to save your score';
        input.focus();
        return;
      }
      input.removeAttribute('aria-invalid');
      store.set(NAME_KEY, name);
      myName = name;
      save.disabled = true; input.disabled = true;
      save.textContent = 'Saving…';
      const round = await roundP;
      const res = await board.submit(round, game.id, name, score, proof);
      if (state !== 'end') return;
      if (res.nameError) {
        save.disabled = false; input.disabled = false; save.textContent = 'Save score';
        note.hidden = false; note.textContent = res.nameError;
        input.setAttribute('aria-invalid', 'true');
        input.focus(); input.select();
        return;
      }
      saved = res;
      views.today = res.today; views.all = res.all;
      const pb = !res.offline && (res.prev.best == null || score > res.prev.best);
      form.replaceWith(h('p', 'gm-saved mono', res.offline ? 'saved on this device' : 'saved'));
      // offline: the "saved on this device" line says it; a refusal from the board also says why
      note.hidden = !res.note;
      if (res.note) note.textContent = `not on the public board: ${res.note}`;
      if (pb) {
        const st = h('div', 'gm-stamp mono', 'new best');
        card.append(st);
      }
      show(true);
      replay.focus();
    });

    const lbWrap = h('div', 'gm-lb');
    lbWrap.append(tabs, boardEl, sum, note);

    const btns = h('div', 'gm-btns');
    const replay = h('button', 'gm-btn', 'Replay');
    replay.type = 'button';
    replay.addEventListener('click', () => start(game.id, true));
    const home = h('a', 'gm-btn gm-btn-2', 'Back to the collage');
    home.href = opts.home;
    btns.append(replay, home);
    const back = h('button', 'gm-link mono', 'back to the 404');
    back.type = 'button';
    back.addEventListener('click', close);

    card.append(form, lbWrap, btns, back);
    showPanel(card);
    endShownAt = performance.now();
    if (state === 'end') (score > 0 ? input : replay).focus();
    show();
    await fetchView('today');
    if (state === 'end' && !saved) show();
    // load the all-time view in the background so the tab switches instantly
    fetchView('all');
  }

  function close() {
    stopGame();
    state = 'idle';
    removeEventListener('keydown', onKey, true);
    panel.removeEventListener('pointerdown', onBackdrop);
    wrap.remove();
    behind.forEach((el) => { el.inert = false; });
    document.documentElement.style.overflow = prevOverflow;
    open = false;
    prevFocus?.focus?.();
    opts.onClose?.();
  }

  // the end screen comes up while a jump key or finger may still be going: replays wait a moment, so the last frantic
  // jump of a run doesn't skip past the score
  let endShownAt = 0;
  const settled = () => performance.now() - endShownAt > 450;
  // end screen: a tap outside the card replays
  function onBackdrop(e: PointerEvent) {
    if (state !== 'end' || e.target !== panel || e.button > 0 || !settled()) return;
    e.preventDefault();
    start(GAME, true);
  }
  panel.addEventListener('pointerdown', onBackdrop);

  function onKey(e: KeyboardEvent) {
    // end screen: Space / Enter replays unless a field or button has focus (those handle their own keys)
    if (state === 'end' && (e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      const t = e.target as HTMLElement | null;
      if (!t || !t.closest('input, button, a, textarea, select')) {
        e.preventDefault();
        if (!settled()) return;
        (panel.querySelector('.gm-btns .gm-btn') as HTMLElement | null)?.click();
        return;
      }
    }
    if (e.key !== 'Escape') return;
    e.preventDefault();
    // Esc in the name field with a name typed clears the field first, so one key doesn't throw away an unsaved score
    const f = e.target as HTMLInputElement | null;
    if (state === 'end' && f && f.tagName === 'INPUT' && f.value) { f.value = ''; return; }
    // quitting, mid-round or from the end screen, closes the layer back to the 404
    close();
  }
  addEventListener('keydown', onKey, true);
  quit.addEventListener('click', () => close());

  start(GAME);
}
