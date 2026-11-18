// Written by scripts/bake-theme-default.mjs (npm run bake:theme): what the shipped images are baked in.
// BAKED_SPEC: the theme of the *-def images and the default model posters; theme-images.ts shows them as they are for
// this theme, and recolours from their inputs for any other. POSTER_THEMES: the presets that also have model posters
// (models/themed/<poster>.<preset>.webp). POSTER_KEY: the cameras and colours they were rendered with (the build checks it).
export const BAKED_SPEC = 'olive';
export const POSTER_THEMES: string[] = ['dusk', 'petal', 'peach', 'blush', 'frost', 'ivory', 'sky'];
export const POSTER_KEY = 'a1008bdb6472';
