/**
 * Add photos to the Photo album in one step.
 *
 *   npm run add-photo                     every image in photos-inbox/ (asks caption / place / date for each)
 *   npm run add-photo -- <file|url> ...   specific files or image URLs
 *     --caption "Haven NYC"  --place "New York, NY"  --date "Nov 2026"
 *     --name haven-nyc       file name to save as (default: from the caption)
 *     --end                  put it at the end of the album (default: first)
 *     --yes                  don't ask anything; use the flags, the photo's own date, or blanks
 *   npm run add-photo -- --list
 *   npm run add-photo -- --remove haven-nyc
 *   npm run add-photo -- --remove-placeholders     drop the stock placeholder photos once there are enough real ones
 *
 * Each photo is turned upright, shrunk to at most 3000 px, saved as src/assets/photos/<name>.jpg with its metadata
 * stripped (no GPS location goes public), added to src/data/photos.json, and given its crop focus
 * (compute-focal-points.mjs). Inbox originals move to photos-inbox/done/. The site makes the small sizes at build time.
 */

import { readFile, writeFile, readdir, mkdir, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import sharp from 'sharp';

const DATA = 'src/data/photos.json';
const OUT_DIR = 'src/assets/photos';
const INBOX = 'photos-inbox';
const MAX_PX = 3000;
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff', '.gif']);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---- args ----
const argv = process.argv.slice(2);
const flags = {};
const inputs = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) { inputs.push(a); continue; }
  const key = a.slice(2);
  if (['end', 'yes', 'list', 'remove-placeholders'].includes(key)) flags[key] = true;
  else flags[key] = argv[++i] ?? '';
}

const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 48);
const load = async () => JSON.parse(await readFile(DATA, 'utf8'));
const save = (photos) => writeFile(DATA, JSON.stringify(photos, null, 2) + '\n');
const focalPoints = () => {
  const r = spawnSync(process.execPath, ['scripts/photos/compute-focal-points.mjs'], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0) throw new Error('compute-focal-points.mjs failed');
};

// "Nov 2026" from the photo's EXIF DateTimeOriginal (phones and most cameras write it; film scans don't).
function exifMonth(exif) {
  if (!exif) return '';
  const m = /(\d{4}):(\d{2}):\d{2} \d{2}:\d{2}:\d{2}/.exec(exif.toString('latin1'));
  if (!m || m[1] === '0000') return '';
  return `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

async function readInput(src) {
  if (/^https?:\/\//i.test(src)) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    const type = res.headers.get('content-type') || '';
    if (!type.startsWith('image/')) throw new Error(`not an image (${type || 'no content type'}); links that need a login, like Slack files, won't work: save the image first`);
    return { buf: Buffer.from(await res.arrayBuffer()), name: basename(new URL(src).pathname, extname(new URL(src).pathname)) };
  }
  if (!existsSync(src)) throw new Error('file not found');
  const ext = extname(src).toLowerCase();
  if (ext === '.heic' || ext === '.heif') {
    throw new Error('HEIC (iPhone format) can\'t be read here. Open it in the Photos app and "Save as" JPG, or on the iPhone set Settings > Camera > Formats > Most Compatible');
  }
  return { buf: await readFile(src), name: basename(src, extname(src)) };
}

function uniqueName(base, photos) {
  const taken = new Set(photos.map((p) => basename(p.file, extname(p.file))));
  let name = base || 'photo', n = 2;
  while (taken.has(name) || existsSync(join(OUT_DIR, `${name}.jpg`))) name = `${base}-${n++}`;
  return name;
}

async function addOne(src, photos, ask) {
  const { buf, name: srcName } = await readInput(src);
  const meta = await sharp(buf).metadata();
  const guessDate = exifMonth(meta.exif);

  let caption = flags.caption ?? '', place = flags.place ?? '', date = flags.date ?? guessDate;
  if (ask) {
    console.log(`\n${basename(src)}  (${meta.width}x${meta.height}${guessDate ? `, taken ${guessDate}` : ''})`);
    caption = (await ask(`  caption${caption ? ` [${caption}]` : ''}: `)).trim() || caption;
    place = (await ask(`  place, e.g. New York, NY${place ? ` [${place}]` : ''}: `)).trim() || place;
    date = (await ask(`  date, e.g. Nov 2026${date ? ` [${date}]` : ''}: `)).trim() || date;
  }

  const name = uniqueName(slug(flags.name || caption || srcName), photos);
  await mkdir(OUT_DIR, { recursive: true });
  // .rotate() applies the EXIF orientation; sharp writes no metadata unless asked, so GPS and camera info are dropped.
  const out = await sharp(buf)
    .rotate()
    .resize(MAX_PX, MAX_PX, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(join(OUT_DIR, `${name}.jpg`));

  const entry = { file: `photos/${name}.jpg`, caption, place, date };
  if (flags.end) photos.push(entry); else photos.unshift(entry);
  console.log(`  + ${entry.file}  ${out.width}x${out.height}, ${Math.round(out.size / 1024)} KB  "${caption}"${place ? ` · ${place}` : ''}${date ? ` · ${date}` : ''}`);
  return entry;
}

async function main() {
  const photos = await load();

  if (flags.list) {
    photos.forEach((p, i) => console.log(`${String(i + 1).padStart(2)}. ${basename(p.file, extname(p.file)).padEnd(26)} ${p.placeholder ? '(placeholder) ' : ''}${p.caption}${p.place ? ` · ${p.place}` : ''}${p.date ? ` · ${p.date}` : ''}`));
    return;
  }

  if (flags.remove || flags['remove-placeholders']) {
    const drop = flags['remove-placeholders']
      ? (p) => p.placeholder
      : (p) => basename(p.file, extname(p.file)) === flags.remove || p.file === flags.remove;
    const gone = photos.filter(drop);
    if (!gone.length) { console.log('Nothing matched. See: npm run add-photo -- --list'); return; }
    for (const p of gone) {
      if (!p.placeholder) await rm(join('src/assets', p.file), { force: true }); // placeholder files stay for other uses
      console.log(`  - ${p.file}`);
    }
    await save(photos.filter((p) => !drop(p)));
    return;
  }

  // What to add: the arguments, or else everything in the inbox.
  let files = inputs, fromInbox = false;
  if (!files.length) {
    await mkdir(INBOX, { recursive: true });
    files = (await readdir(INBOX)).filter((f) => IMAGE_EXTS.has(extname(f).toLowerCase()) || /\.hei[cf]$/i.test(f)).sort().map((f) => join(INBOX, f));
    fromInbox = true;
    if (!files.length) {
      console.log(`No photos in ${INBOX}/. Drop images there and run this again, or: npm run add-photo -- <file> --caption "..."`);
      return;
    }
  }

  const interactive = !flags.yes && process.stdin.isTTY;
  const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  const ask = rl ? (q) => rl.question(q) : null;

  // Inbox order is alphabetical; add in reverse so the first file ends up first in the album.
  const order = flags.end ? files : [...files].reverse();
  let added = 0;
  for (const f of order) {
    try {
      await addOne(f, photos, ask);
      added++;
      if (fromInbox) { await mkdir(join(INBOX, 'done'), { recursive: true }); await rename(f, join(INBOX, 'done', basename(f))); }
    } catch (err) {
      console.error(`  ! ${basename(f)}: ${err.message}`);
    }
  }
  rl?.close();
  if (!added) return;

  await save(photos);
  console.log('Finding crop focus...');
  focalPoints();
  console.log(`Added ${added} photo${added > 1 ? 's' : ''}. Preview with: npm run dev  (then open /collage-site/photos/)`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
