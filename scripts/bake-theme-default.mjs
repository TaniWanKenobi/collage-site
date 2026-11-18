// Bakes the default colour theme (THEME_DEF in src/scripts/theme-core.ts) into the collage's images, so the very
// first paint is already in it, with nothing recoloured for it at runtime. Same maths as the live recolour
// (src/scripts/theme-recolour.ts), from the same inputs (never shown themselves; scripts/theme-images.ts recolours
// them for the other themes):
//   public/tanishq-grape.png             -> public/tanishq-grape-cut-def.{avif,webp,png}  (scripts/bake-photo-outline.mjs)
//   public/map-card.webp                 -> public/map-card-def.webp                      (scripts/map/render-card.mjs)
//   src/assets/collage/<x>-shadow.webp   -> src/assets/collage/<x>-shadow-def.webp        (scripts/collage/bake-sticker-shadow.mjs)
// The 3D models' poster stills (components/Model3D.astro; shown on phones, with reduced motion and without WebGL) are
// rendered from the .glb with the live model's own three.js look (scripts/models/render.mjs + render.html, headless
// Chrome through agent-browser), in THEME_DEF and in every other preset:
//   public/models/<id>.glb               -> public/models/<poster>.webp (THEME_DEF), public/models/themed/<poster>.<preset>.webp
// It records what was baked in src/scripts/theme-baked.ts (theme-images.ts reads it).
// Re-run after changing THEME_DEF or a preset, or after re-running one of the bakes above or changing a model:
//   npm run bake:theme                 bake everything (the posters need agent-browser)
//   npm run bake:theme -- --no-posters bake the images only
//   npm run bake:theme -- --check      exit 1 if the bake is stale (npm run build runs this first); also checks that
//                                      global.css :root and DEFAULT_THEME (theme-vars.ts) are THEME_DEF's colours
import { registerHooks } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

// The site's .ts modules import each other without extensions (Vite style); let Node find them.
registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx); } catch (e) {
      if (spec.startsWith('.') && !/\.\w+$/.test(spec)) return next(spec + '.ts', ctx);
      throw e;
    }
  },
});
const root = new URL('..', import.meta.url);
const { THEME_DEF, PRESETS, themeFor } = await import(new URL('src/scripts/theme-core.ts', root).href);
const { lightnessMap, ramp, mapLut, recolourSticker, tuneFor } = await import(new URL('src/scripts/theme-recolour.ts', root).href);
const { rgbOf, ROLES, CSS_VAR, DEFAULT_THEME } = await import(new URL('src/scripts/theme-vars.ts', root).href);
const { themeQuery } = await import(new URL('scripts/models/render.mjs', root).href);

// Posters: the slot each one stands in for, with that slot's exact camera (fit = 1 / the slot's fill, size in its aspect),
// so the live model takes over with no jump. Keep in step with the Model3D props (collage/CollageWorld.astro, the
// Projects VIEW in sections/Projects.astro) and models.json's "poster".
const POSTERS = [
  { out: 'ice3dp-collage', id: 'ice3dp', az: 35, el: 18, fit: 1 / 1.1, w: 720, h: 840 },                  // collage (desk world / phone poster)
  { out: 'tamagotchi-front', id: 'tamagotchi', az: -18, el: 8, fit: 1 / 1.15, w: 735, h: 705, upright: true }, // collage
  { out: 'ice3dp', id: 'ice3dp', az: 35, el: 22, fit: 1 / 1.06, w: 1200, h: 900 },                         // Projects (flow / page)
  { out: 'tamagotchi', id: 'tamagotchi', az: 48, el: 30, fit: 1 / 1.1, w: 1200, h: 900 },                  // Projects (flow / page)
];
const POSTER_THEMES = PRESETS.map((p) => p.name).filter((n) => n !== THEME_DEF);
const posterFiles = [...POSTERS.map((p) => `public/models/${p.out}.webp`),
  ...POSTER_THEMES.flatMap((n) => POSTERS.map((p) => `public/models/themed/${p.out}.${n}.webp`))];
// What the posters depend on besides the .glb files and toon.js: the cameras and every theme's colours.
const POSTER_KEY = createHash('sha1').update(JSON.stringify([POSTERS, THEME_DEF, ...POSTER_THEMES.map((n) => [n, themeQuery(themeFor(n))]), themeQuery(themeFor(THEME_DEF))])).digest('hex').slice(0, 12);

const STICKERS = ['trophy', 'book', 'cassette'];
const OUTS = ['public/tanishq-grape-cut-def.avif', 'public/tanishq-grape-cut-def.webp', 'public/tanishq-grape-cut-def.png', 'public/map-card-def.webp',
  ...STICKERS.map((s) => `src/assets/collage/${s}-shadow-def.webp`), ...posterFiles];
const BAKED_TS = 'src/scripts/theme-baked.ts';
const t = themeFor(THEME_DEF);
if (!t) throw new Error(`THEME_DEF ${JSON.stringify(THEME_DEF)} is not a preset`);
const spec = t.spec;
const p = (f) => new URL(f, root);
const fsPath = (f) => p(f).pathname.replace(/^\/([A-Za-z]:)/, '$1');

if (process.argv.includes('--check')) {
  const src = existsSync(p(BAKED_TS)) ? await readFile(p(BAKED_TS), 'utf8') : '';
  const baked = (src.match(/BAKED_SPEC = '([^']*)'/) || [])[1], key = (src.match(/POSTER_KEY = '([^']*)'/) || [])[1];
  const missing = OUTS.filter((f) => !existsSync(p(f)));
  const errs = [];
  if (baked !== spec || missing.length) errs.push(`the images are baked for ${JSON.stringify(baked)}, THEME_DEF is ${JSON.stringify(spec)}${missing.length ? `; missing ${missing.join(', ')}` : ''}. Run: npm run bake:theme`);
  else if (key !== POSTER_KEY) errs.push('the model posters are stale (a preset, THEME_DEF or a poster camera changed). Run: npm run bake:theme');
  // the base palette: global.css :root and DEFAULT_THEME are THEME_DEF's colours (no other look to fall back to)
  const css = (await readFile(p('src/styles/global.css'), 'utf8')).match(/:root\s*\{([^}]*)\}/)?.[1] || '';
  for (const r of ROLES) {
    const v = css.match(new RegExp(`${CSS_VAR[r]}:\\s*(#[0-9A-Fa-f]{6})`))?.[1]?.toUpperCase();
    if (v !== t.colors[r]) errs.push(`global.css :root ${CSS_VAR[r]} is ${v}, THEME_DEF has ${t.colors[r]}`);
    if (DEFAULT_THEME[r].toUpperCase() !== t.colors[r]) errs.push(`theme-vars.ts DEFAULT_THEME.${r} is ${DEFAULT_THEME[r]}, THEME_DEF has ${t.colors[r]}`);
  }
  if (errs.length) { for (const e of errs) console.error('bake-theme-default: ' + e); process.exit(1); }
  console.log(`bake-theme-default: images and posters baked for ${JSON.stringify(spec)}, up to date`);
  process.exit(0);
}

const c = t.colors, light = t.mode === 'light', tune = tuneFor(spec);
const { bakePhoto } = await import(new URL('scripts/bake-photo-outline.mjs', root).href);
// the photo: gradient-mapped, then the accent outline and the theme's shadow (theme-images.ts bake())
await bakePhoto({ out: 'public/tanishq-grape-cut-def', outline: rgbOf(c.accent), shadowRgb: rgbOf(c.shadow), shadowA: light ? 0.4 : 0.65,
  recolour: (px) => lightnessMap(px, ramp(c, light, tune)) });
const raw = async (f) => sharp(await readFile(p(f))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const out = (r) => sharp(r.data, { raw: { width: r.info.width, height: r.info.height, channels: 4 } });
// the map card (theme-images.ts bakeMap()), same webp settings as render-card.mjs
const map = await raw('public/map-card.webp');
lightnessMap(map.data, mapLut(c, light), false);
await out(map).removeAlpha().webp({ quality: 85 }).toFile(fsPath('public/map-card-def.webp'));
// the stickers (theme-images.ts bakeSticker()), same webp settings as bake-sticker-shadow.mjs
for (const s of STICKERS) {
  const f = `src/assets/collage/${s}-shadow.webp`, r = await raw(f);
  recolourSticker(r.data, f, c, light, tune);
  await out(r).webp({ quality: 86, alphaQuality: 90, effort: 6 }).toFile(fsPath(`src/assets/collage/${s}-shadow-def.webp`));
}
// the model posters: THEME_DEF's at the shipped URLs, every other preset's under themed/
let posterKey = POSTER_KEY;
if (process.argv.includes('--no-posters')) {
  posterKey = ((existsSync(p(BAKED_TS)) ? await readFile(p(BAKED_TS), 'utf8') : '').match(/POSTER_KEY = '([^']*)'/) || [])[1] || '';
  console.log('posters skipped (--no-posters)');
} else {
  const { renderPosters } = await import(new URL('scripts/models/render.mjs', root).href);
  const jobs = [...POSTERS.map((q) => ({ ...q, out: `${q.out}.webp`, theme: t })),
    ...POSTER_THEMES.flatMap((n) => POSTERS.map((q) => ({ ...q, out: `themed/${q.out}.${n}.webp`, theme: themeFor(n) })))];
  await renderPosters(jobs);
}
await writeFile(p(BAKED_TS), `// Written by scripts/bake-theme-default.mjs (npm run bake:theme): what the shipped images are baked in.
// BAKED_SPEC: the theme of the *-def images and the default model posters; theme-images.ts shows them as they are for
// this theme, and recolours from their inputs for any other. POSTER_THEMES: the presets that also have model posters
// (models/themed/<poster>.<preset>.webp). POSTER_KEY: the cameras and colours they were rendered with (the build checks it).
export const BAKED_SPEC = '${spec}';
export const POSTER_THEMES: string[] = ${JSON.stringify(POSTER_THEMES).replace(/"/g, "'").replace(/,/g, ', ')};
export const POSTER_KEY = '${posterKey}';
`);
for (const f of OUTS) if (existsSync(p(f))) console.log(f, (await readFile(p(f))).length, 'bytes');
console.log('baked for', JSON.stringify(spec));
