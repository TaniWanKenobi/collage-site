-- Leaderboard for the 404 mini-games (src/scripts/games/). One row per submitted score; boards show each name's best.
-- `hidden = 1` takes a score off the boards (moderation) without deleting it. `nonce` is the round token's id: the
-- UNIQUE constraint is what stops a token being used twice. Apply with:
--   npx wrangler d1 execute guestbook --local  --file scores.sql   (local dev)
--   npx wrangler d1 execute guestbook --remote --file scores.sql   (production, once)
CREATE TABLE IF NOT EXISTS scores (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  game       TEXT    NOT NULL,   -- game id, e.g. 'stack'
  name       TEXT    NOT NULL,   -- 1-12 characters
  score      INTEGER NOT NULL,
  day        TEXT    NOT NULL,   -- UTC day the round started, YYYY-MM-DD (the "today" board)
  created_at INTEGER NOT NULL,   -- unix time, milliseconds
  ip_hash    TEXT    NOT NULL,   -- SHA-256(salt + IP), only used for rate limiting
  hidden     INTEGER NOT NULL DEFAULT 0,
  nonce      TEXT    NOT NULL UNIQUE,
  elapsed_ms INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS scores_today ON scores (game, day, hidden, score DESC);
CREATE INDEX IF NOT EXISTS scores_all   ON scores (game, hidden, score DESC);
CREATE INDEX IF NOT EXISTS scores_ip    ON scores (ip_hash, created_at);
