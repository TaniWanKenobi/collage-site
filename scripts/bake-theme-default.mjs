// Bakes the default colour theme (THEME_DEF in src/scripts/theme-core.ts) into the collage's images, so the very
// first paint is already in it: no flash of the original lime bake while scripts/theme-images.ts recolours them.
// Same maths as the live recolour (src/scripts/theme-recolour.ts), from the same lime originals:
//   public/tanishq-grape.png             -> public/tanishq-grape-cut-def.{avif,webp,png}  (scripts/bake-photo-outline.mjs)
//   public/map-card.webp                 -> public/map-card-def.webp                      (scripts/map/render-card.mjs)
//   src/assets/collage/<x>-shadow.webp   -> src/assets/collage/<x>-shadow-def.webp        (scripts/collage/bake-sticker-shadow.mjs)
// and records the baked theme in src/scripts/theme-baked.ts (theme-images.ts reads it: a stale bake is recoloured live).
// Re-run after changing THEME_DEF, or after re-running one of the bakes above:
//   npm run bake:theme            bake
//   npm run bake:theme -- --check exit 1 if the bake is stale (npm run build runs this first)
import { registerHooks } from 'node:module';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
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
const { THEME_DEF, themeFor } = await import(new URL('src/scripts/theme-core.ts', root).href);
const { lightnessMap, ramp, mapLut, recolourSticker, tuneFor } = await import(new URL('src/scripts/theme-recolour.ts', root).href);
const { rgbOf } = await import(new URL('src/scripts/theme-vars.ts', root).href);

const STICKERS = ['trophy', 'book', 'cassette'];
const OUTS = ['public/tanishq-grape-cut-def.avif', 'public/tanishq-grape-cut-def.webp', 'public/tanishq-grape-cut-def.png', 'public/map-card-def.webp',
  ...STICKERS.map((s) => `src/assets/collage/${s}-shadow-def.webp`)];
const BAKED_TS = 'src/scripts/theme-baked.ts';
const t = themeFor(THEME_DEF); // null: the default is the original lime look, so the "baked" files are the originals
const spec = t ? t.spec : '';
const p = (f) => new URL(f, root);

if (process.argv.includes('--check')) {
  const baked = existsSync(p(BAKED_TS)) ? ((await readFile(p(BAKED_TS), 'utf8')).match(/BAKED_SPEC = '([^']*)'/) || [])[1] : undefined;
  const missing = OUTS.filter((f) => !existsSync(p(f)));
  if (baked !== spec || missing.length) {
    console.error(`bake-theme-default: the images are baked for ${JSON.stringify(baked)}, THEME_DEF is ${JSON.stringify(spec)}${missing.length ? `; missing ${missing.join(', ')}` : ''}. Run: npm run bake:theme`);
    process.exit(1);
  }
  console.log(`bake-theme-default: images baked for ${JSON.stringify(spec)}, up to date`);
  process.exit(0);
}

if (!t) {
  for (const ext of ['avif', 'webp', 'png']) await copyFile(p(`public/tanishq-grape-cut.${ext}`), p(`public/tanishq-grape-cut-def.${ext}`));
  await copyFile(p('public/map-card.webp'), p('public/map-card-def.webp'));
  for (const s of STICKERS) await copyFile(p(`src/assets/collage/${s}-shadow.webp`), p(`src/assets/collage/${s}-shadow-def.webp`));
} else {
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
  await out(map).removeAlpha().webp({ quality: 85 }).toFile(p('public/map-card-def.webp').pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  // the stickers (theme-images.ts bakeSticker()), same webp settings as bake-sticker-shadow.mjs
  for (const s of STICKERS) {
    const f = `src/assets/collage/${s}-shadow.webp`, r = await raw(f);
    recolourSticker(r.data, f, c, light, tune);
    await out(r).webp({ quality: 86, alphaQuality: 90, effort: 6 }).toFile(p(`src/assets/collage/${s}-shadow-def.webp`).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  }
}
await writeFile(p(BAKED_TS), `// Written by scripts/bake-theme-default.mjs (npm run bake:theme): the theme the *-def images are baked in.\n// theme-images.ts shows them as they are for this theme, and recolours from the lime originals for any other.\nexport const BAKED_SPEC = '${spec}';\n`);
for (const f of OUTS) console.log(f, (await readFile(p(f))).length, 'bytes');
console.log('baked for', JSON.stringify(spec));
