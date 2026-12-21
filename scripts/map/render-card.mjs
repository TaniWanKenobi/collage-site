// Bakes the collage's small map card (public/map-card.webp) from label-free map tiles (no place names), styled dark
// to match the site. Tile set: TEMPORARY switch while we pick one, same names as the live map's ?mtile=
// (src/scripts/places-map.ts): MTILE=flat (default) | flatr | flatb | relief | osm. An optional argument writes elsewhere.
//   flat:   NASA GIBS OSM_Land_Water_Map (OpenStreetMap land/water, two flat greys; no names, no borders)
//   flatb:  flat + GIBS Reference_Features (coastlines and borders) drawn on top
//   relief: Esri World Shaded Relief (land with hillshade, water flat; no names)
//   flatr:  relief's tiles thresholded to two flat colours (no hillshade)
//   osm:    the old OpenStreetMap standard tiles (with names)
// The pins are not baked in: MapScrap.astro places them from src/data/places.json with the same projection
// (src/lib/map-card.ts), so adding a place only needs a re-run if it falls outside the current crop.
// Run: node scripts/map/render-card.mjs   (then npm run bake:theme -- --no-posters for map-card-def.webp)
import sharp from 'sharp';
import { writeFile } from 'node:fs/promises';
import { CARD } from '../../src/lib/map-card.ts';

const MTILE = process.env.MTILE || 'flat';
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/';
const SRC = {
  flat: [(z, x, y) => `${GIBS}OSM_Land_Water_Map/default/GoogleMapsCompatible_Level9/${z}/${y}/${x}.png`],
  flatb: [(z, x, y) => `${GIBS}OSM_Land_Water_Map/default/GoogleMapsCompatible_Level9/${z}/${y}/${x}.png`,
    (z, x, y) => `${GIBS}Reference_Features/default/GoogleMapsCompatible_Level9/${z}/${y}/${x}.png`],
  relief: [(z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/${z}/${y}/${x}`],
  flatr: [(z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/${z}/${y}/${x}`],
  osm: [(z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`],
}[MTILE];
if (!SRC) throw new Error(`MTILE=${MTILE}: use flat, flatb, relief or osm`);

const { z, x0, y0, w, h } = CARD;
const T = 256;
const tx0 = Math.floor(x0 / T), ty0 = Math.floor(y0 / T);
const tx1 = Math.floor((x0 + w - 1) / T), ty1 = Math.floor((y0 + h - 1) / T);
const tiles = [];
for (const url of SRC) for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
  const r = await fetch(url(z, tx, ty), { headers: { 'User-Agent': 'collage-site-build/1.0 (one-off static render)' } });
  if (!r.ok) throw new Error(`tile ${z}/${tx}/${ty}: ${r.status}`);
  tiles.push({ input: Buffer.from(await r.arrayBuffer()), left: (tx - tx0) * T, top: (ty - ty0) * T });
}
const big = await sharp({ create: { width: (tx1 - tx0 + 1) * T, height: (ty1 - ty0 + 1) * T, channels: 3, background: '#fff' } })
  .composite(tiles).png().toBuffer();
// Crop and shrink, then recolour by hand: each pixel's grey picks one of the site's onyx (water), a dim lime (land)
// or lime (lines), so it reads as the dark lime-on-onyx collage style.
const { data, info } = await sharp(big)
  .extract({ left: Math.round(x0 - tx0 * T), top: Math.round(y0 - ty0 * T), width: w, height: h })
  .resize(CARD.outW, CARD.outH).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const ONYX = [13, 22, 11], LAND = [44, 66, 26], LINE = [155, 214, 63];
const px = Buffer.alloc(info.width * info.height * 3);
for (let i = 0; i < info.width * info.height; i++) {
  const R = data[i * 3] / 255, G = data[i * 3 + 1] / 255, B = data[i * 3 + 2] / 255;
  const v = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  let c;
  if (MTILE === 'osm') {
    // OSM: water ~0.8, land ~0.93, roads/borders darker or brighter lines. Water -> onyx, land -> dim green,
    // dark ink (borders, labels) -> lime.
    c = v < 0.6 ? LINE : v < 0.86 ? ONYX : LAND;
  } else if (MTILE === 'relief' || MTILE === 'flatr') {
    // Shaded Relief: blue water, pink land at about the same grey, so red minus blue tells them apart (the live map's
    // #mt-relief matrix): water ~.80, flat land ~.94, shaded slopes ~.88. Land keeps the hillshade as a faint
    // light/dark wobble around the dim green (flatr: flat dim green).
    const s = 0.516 * R + 0.063 * G - 0.209 * B + 0.621;
    const k = Math.min(1.3, Math.max(0.65, 1 + 5 * (s - 0.94)));
    c = s < 0.815 ? ONYX : MTILE === 'flatr' ? LAND : LAND.map((x) => Math.round(x * k));
  } else {
    // GIBS land/water: water .50, land .29 (flat greys); flatb's border/coast lines are light -> lime.
    c = v > 0.6 ? LINE : v < 0.4 ? LAND : ONYX;
  }
  px.set(c, i * 3);
}
const out = await sharp(px, { raw: { width: info.width, height: info.height, channels: 3 } }).webp({ quality: 85 }).toBuffer();
const dest = process.argv[2] || new URL('../../public/map-card.webp', import.meta.url);
await writeFile(dest, out);
console.log(`wrote ${process.argv[2] || 'public/map-card.webp'} (${MTILE})`, out.length, 'bytes');
