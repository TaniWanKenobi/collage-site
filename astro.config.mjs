// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

// Two hosts build the same site: Cloudflare Pages (the real home, tanishq-quest.pages.dev, served from the root) and the
// older GitHub Pages copy (served under /collage-site). Cloudflare sets CF_PAGES=1 during its builds (Vercel's
// VERCEL=1 works too).
const onVercel = !!(process.env.CF_PAGES || process.env.VERCEL);

export default defineConfig({
  site: onVercel ? 'https://tanishq-quest.pages.dev' : 'https://taniwankenobi.github.io',
  base: onVercel ? '/' : '/collage-site',
  trailingSlash: 'ignore',
  integrations: [react()],
  // The dev toolbar's audit code (~1 MB) made every localhost page load slow; it never ships to the live site.
  devToolbar: { enabled: false },
  // Inline the small global stylesheet: one fewer render-blocking request.
  // ('auto' was tried: the shared sheets would cache across routes, -27 KB gz HTML per route, but first paint on a
  // first visit got ~350 ms later at 4G + 4x CPU, measured, from the extra render-blocking requests.)
  build: { inlineStylesheets: 'always' },
  // Let Vite bundle photoswipe so its CSS import resolves in dev SSR (Node can't load .css).
  vite: { ssr: { noExternal: ['photoswipe'] } },
});
