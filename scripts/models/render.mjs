// Render a poster .webp for a GLB using agent-browser (headless Chrome) and render.html.
// Usage: node scripts/models/render.mjs <id> [--az 35] [--el 22] [--fit 0.82] [--bg transparent|0d160b] [--style cel+ink|clay|original]
//                                       [--w 1200 --h 900] [--upright] [--out name.webp] [--theme <preset|custom:…>]
//   Reads public/models/<id>.glb, writes public/models/<out> (default <id>.webp, 1200×900).
//   --theme renders the model in a colour theme's colours, as model-stage.ts draws it live (toon.js setThemeColors and the
//   theme's contact-blob colour). The collage's posters are rendered by scripts/bake-theme-default.mjs (npm run bake:theme).
// Needs: agent-browser on PATH. Starts serve.mjs on port 4390 for the duration.
// renderPosters(jobs) does several renders in one browser session (each job: the CLI's options as an object).
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4390;

// On Windows, call the native agent-browser exe directly: going through the .cmd shim means
// cmd.exe, which splits the render URL at every '&'.
function agentBrowserBin() {
  if (process.platform !== 'win32') return 'agent-browser';
  const root = execFileSync(process.execPath, [path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), 'root', '-g'], { encoding: 'utf8' }).trim();
  const exe = path.join(root, 'agent-browser', 'bin', 'agent-browser-win32-x64.exe');
  if (!existsSync(exe)) throw new Error('agent-browser native exe not found at ' + exe);
  return exe;
}

/** The query render.html takes for a theme's colours (model-stage.ts useTheme()). t: themeFor()'s result. */
export const themeQuery = (t) => (t ? { ta: t.colors.accent, tsf: t.colors.surface, tb: t.colors.bg, tsh: t.colors.shadow, tm: t.mode } : {});

/**
 * Render posters. Each job: { id, out?, az?, el?, fit?, w?, h?, upright?, bg?, style?, theme? (themeFor() result) }.
 * Returns render.html's stats per job; throws if one fails.
 */
export async function renderPosters(jobs) {
  const AB = agentBrowserBin();
  // Wait for our own server: if the port is taken, another server (maybe another checkout) would answer instead.
  const server = spawn(process.execPath, [path.join(here, 'serve.mjs'), String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ok, fail) => {
    server.stdout.on('data', (d) => { if (String(d).includes('render server on')) ok(); });
    server.on('exit', () => fail(new Error(`serve.mjs could not start on port ${PORT} (in use?)`)));
  });
  const ab = (...a) => execFileSync(AB, ['--session', 'model-render', ...a], { encoding: 'utf8' }).trim();
  const out = [];
  try {
    // The first command starts the session's browser daemon, which inherits the caller's stdio: with a pipe there,
    // execFileSync would wait for it to close, i.e. forever. Start it with no pipes to inherit.
    execFileSync(AB, ['--session', 'model-render', 'open', 'about:blank'], { stdio: 'ignore' });
    for (const j of jobs) {
      const w = String(j.w ?? 1200), h = String(j.h ?? 900);
      // ?v= keeps the browser from drawing a cached copy of an older .glb
      const qs = new URLSearchParams({ model: `/public/models/${j.id}.glb?v=${Date.now()}`, save: j.out ?? `${j.id}.webp`, az: String(j.az ?? 35), el: String(j.el ?? 22),
        fit: String(j.fit ?? 0.82), bg: j.bg ?? 'transparent', style: j.style ?? 'cel+ink', w, h, upright: j.upright ? '1' : '0', ...themeQuery(j.theme) });
      ab('set', 'viewport', w, h);
      ab('open', `http://127.0.0.1:${PORT}/scripts/models/render.html?${qs}`);
      ab('wait', '--timeout', '60000', '--fn', 'window.__stats && window.__stats.ready && (window.__stats.saved || window.__stats.error)');
      let st = JSON.parse(ab('eval', 'JSON.stringify(window.__stats)'));
      if (typeof st === 'string') st = JSON.parse(st); // agent-browser prints the string result JSON-quoted
      if (st.error || st.saved === 'failed') throw new Error(`render ${qs.get('save')}: ${st.error || 'save failed'}`);
      out.push({ save: qs.get('save'), ...st });
    }
  } finally {
    try { ab('close'); } catch {}
    server.kill();
  }
  return out;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [id, ...rest] = process.argv.slice(2);
  if (!id) { console.error('usage: render.mjs <id> [--az deg] [--el deg] [--fit f] [--bg hex|transparent] [--theme spec]'); process.exit(1); }
  const opt = (n, d) => { const i = rest.indexOf('--' + n); return i >= 0 ? rest[i + 1] : d; };
  let theme = null;
  if (opt('theme')) {
    const { registerHooks } = await import('node:module');
    // the site's .ts modules import each other without extensions (Vite style); let Node find them
    registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !/\.\w+$/.test(spec)) return next(spec + '.ts', ctx); throw e; } } });
    const { themeFor } = await import(pathToFileURL(path.join(here, '../../src/scripts/theme-core.ts')).href);
    theme = themeFor(opt('theme'));
    if (!theme) { console.error('unknown theme ' + opt('theme')); process.exit(1); }
  }
  const [st] = await renderPosters([{ id, out: opt('out'), az: opt('az'), el: opt('el'), fit: opt('fit'), bg: opt('bg'), style: opt('style'), w: opt('w'), h: opt('h'), upright: rest.includes('--upright'), theme }]);
  console.log(JSON.stringify(st));
}
