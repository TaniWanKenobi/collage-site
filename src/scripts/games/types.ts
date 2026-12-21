// Shared contract for the 404 easter-egg games (src/scripts/games/<id>.ts). shell.ts lazy-loads a game module,
// hands it a GameCtx and calls the cleanup it returns when the round ends or the player quits (Esc).

export type StickerKind = 'book' | 'cassette' | 'trophy';

export interface GameSticker {
  src: string;
  w: number;
  h: number;
  kind: StickerKind;
}

export interface GameCtx {
  /** full-viewport layer to draw into (already in the DOM, position: fixed) */
  root: HTMLElement;
  /** the collage's sticker images (one of each kind at least) */
  stickers: GameSticker[];
  /** the cut-out photo's image URL */
  me: string;
  /** prefers-reduced-motion: reduce */
  reducedMotion: boolean;
  /** set the HUD score */
  score(n: number): void;
  /** game over: the shell runs the cleanup and shows the end screen. `proof` is the round's replay (Tape Tower sends
   * its tap times, ms since the round started, so the leaderboard can re-run it) */
  end(finalScore: number, proof?: { taps: number[] }): void;
  /** optional HUD clock: seconds left (or elapsed) to show, null hides it. Call as ctx.time?.(s) */
  time?(seconds: number | null): void;
  /** the round's seed (today's, the same for everyone); games that use one fall back to their own */
  seed?: number;
  /** the leaderboard target above a running score: today's #10 while below it, then the next rank up (null: none) */
  target?(score: number): { score: number; name: string; label: string } | null;
  /** the nearest rival on today's board at or above a score (the HUD's "next:"), null: none */
  next?(score: number): { score: number; name: string; rank: number } | null;
  /** called when today's board arrives (it loads while the round starts); returns an unsubscribe */
  onTargets?(fn: () => void): () => void;
}

export interface Game {
  id: string;
  name: string;
  /** one line how-to, shown in the chooser and before the countdown */
  blurb: string;
  /** start a round; returns a cleanup that removes every listener, timer and rAF the round made */
  start(ctx: GameCtx): () => void;
}
