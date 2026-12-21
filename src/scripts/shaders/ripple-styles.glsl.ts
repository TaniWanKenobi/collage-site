// ?bgv=<style> (also ?bgs=, and the Looks picker's "Background" row): other looks for the default interactive
// background (?bg=ripple). Each keeps the pointer interaction (the same eased pointer, wake and spring-back as the ripple,
// u_pk / u_pv from shader-bg.ts) and is ONE fragment pass: no extra passes, no textures, no images; every pattern is
// computed per pixel from noise and hashes.
//  bayer    risograph-style 3-tone ordered dither (4x4 Bayer) of the contour field: paper, a mid ink, the line ink.
//  riso     two-ink risograph: the contour lines in one ink, the relief in another, as halftone dots on different screen
//           angles, the second plate printed slightly out of register.
//  paper    a sheet of paper (fibres, mottling); the pointer presses a dent into it, lit from the top left.
//  marble   suminagashi marbling: ink rings floating on water; the pointer drags and swirls them.
//  grid     a cutting mat (grid, every 5th line brighter, 45-degree guides); the pointer is a magnifying lens.
//  hatch    a field of pencil hatch strokes following a slow flow field; the pointer combs them along its motion.
// (Tried and dropped: caustics, light through water; its pattern repeated in visible tiles, and hiding that cost more.)
// Dither styles (bayer, riso) draw on a canvas whose pixel is a whole number of device pixels (`cell`, shader-bg.ts
// size()), so the pattern stays crisp and even; that is never more pixels than the plain ripple's half resolution.
// The others draw at the plain ripple's resolution. Contrast: nothing is brighter than the plain ripple's brightest line
// (inkMax), so text and cards on top keep their contrast.
import type { BgVariant } from './common.glsl';

const LIB = /* glsl */ `
// The plain ripple's brightest colour (a major line, anti-aliased): no style goes above it.
vec3 inkMax() { return mix(ONYX, mix(ONYX2, TINT, 0.18), 0.9); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// Scale a colour back toward ONYX if it is brighter than inkMax (keeps its hue).
vec3 capLum(vec3 c) { float m = lum(inkMax()) - lum(ONYX), v = lum(c) - lum(ONYX); return v > m ? ONYX + (c - ONYX) * (m / v) : c; }
float CAM() { return 1.0 - 0.12 * u_z; }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

// The pointer, as in ripple.glsl.ts: P_q = offset from the pointer (viewport heights), P_f = dent under it, P_fb = the
// wake a little behind the motion. Both 0 when the pointer is idle (u_pk eases to 0).
const float R2 = 0.2 * 0.2;
vec2 P_q, P_qb; float P_f = 0.0, P_fb = 0.0;
void ptrInit(vec2 fc) {
  P_q = ptrQ(fc); P_qb = P_q + u_pv * 0.1;
  if (u_pk > 0.0) { P_f = exp(-dot(P_q, P_q) / R2) * u_pk; P_fb = exp(-dot(P_qb, P_qb) / (R2 * 2.0)) * u_pk; }
}
// The ripple's own push (lines bulge round the pointer, wake behind the motion).
vec2 ripplePush() { return (-P_q * P_f * 2.0 - u_pv * P_fb * 0.06) * CAM(); }

// The contour field: x = elevation shade 0..1, y = contour line 0..1 (major 1, others 0.5), z = height.
vec3 field(vec2 uv, float dent) {
  float t = u_t;
  vec2 p = uv * 1.3 + vec2(0.02 * t, 0.0);
  vec2 w = vec2(vnoise(p * 1.7 + 3.0), vnoise(p * 1.7 + 11.0));
  float h = fbm4(p + 0.6 * w) - 0.12 * dent;
  float y = h * 16.0 - 0.15 * t;
  float fw = max(fwidth(y), 1e-4);
  float line = 1.0 - smoothstep(0.0, 1.0, abs(fract(y - 0.5) - 0.5) / fw);
  float major = step(mod(floor(y + 0.5), 5.0), 0.5);
  return vec3(smoothstep(0.3, 0.75, h), line * (0.5 + 0.5 * major), h);
}
// Two octaves of value noise (fbm3 without its finest octave), normalised like fbm3.
float fbm2(vec2 p) { return (0.5 * vnoise(p) + 0.25 * vnoise(ROT * p * 2.03 + 17.1)) / 0.75 * 0.875; }
float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
// Halftone dot coverage at screen angle (c, s), pitch in canvas px, for a tone 0..1 (dot area follows the tone).
float dots(vec2 fc, vec2 cs, float pitch, float tone) {
  vec2 d = fract(mat2(cs.x, cs.y, -cs.y, cs.x) * fc / pitch) - 0.5;
  float rad = 0.62 * sqrt(clamp(tone, 0.0, 1.0)), aa = 0.7 / pitch;
  return (1.0 - smoothstep(rad - aa, rad + aa, length(d))) * step(0.02, tone);
}
`;

// bayer-nolight's body split round its dither threshold th, so the dither-* styles can swap th near the pointer.
const NOLIGHT_HEAD = /* glsl */ `
  ptrInit(fc);
  vec3 f = field(uv + ripplePush(), P_f);
  float v = clamp(0.12 * f.x + 0.9 * f.y, 0.0, 1.0) * 2.0;
  float th = bayer4(fc);`;
const NOLIGHT_TAIL = /* glsl */ `
  float lv = floor(v) + step(th, fract(v));
  vec3 mid = mix(ONYX, mix(ONYX2, LIME, 0.12), 0.75);
  vec3 ink = mix(inkMax(), mix(ONYX, mix(ONYX2, LIME, 0.3), 0.85), 0.5);
  return lv < 0.5 ? ONYX : lv < 1.5 ? mid : ink;`;

const STYLES: Record<string, { body: string; cell?: number; pixelated?: boolean; still?: boolean }> = {
  bayer: {
    cell: 2, pixelated: true, body: /* glsl */ `
  ptrInit(fc);
  vec3 f = field(uv + ripplePush(), P_f);
  float v = clamp(0.12 * f.x + 0.9 * f.y + 0.5 * P_f, 0.0, 1.0) * 2.0;   // 0..2: paper -> mid ink -> line ink
  float lv = floor(v) + step(bayer4(fc), fract(v));
  vec3 mid = mix(ONYX, mix(ONYX2, LIME, 0.12), 0.75);
  vec3 ink = mix(inkMax(), mix(ONYX, mix(ONYX2, LIME, 0.3), 0.85), 0.5);
  return lv < 0.5 ? ONYX : lv < 1.5 ? mid : ink;`,
  },
  // Riso dither without the light that pools round the pointer in bayer (its +0.5 * P_f tone and the field's dent):
  //  bayer-ring  rings leave the pointer and travel outward, fading: a thin band of denser dither, and the lines wobble
  //              as it passes (u_pc, the pointer clock); nothing stays lit at the pointer.
  //  bayer-warp  the pointer only drags the lines along its motion (a wake that springs back); the tone is unchanged.
  //  bayer-still no pointer effect at all (and no redraw on pointer moves): only the slow scroll-driven motion.
  // bayer-nolight: bayer exactly, minus its + 0.5 * P_f tone term (the "flashlight" round the pointer). The lines still
  // bend and ripple round the pointer (ripplePush and the field's dent); picked as the default 2026-12-20.
  'bayer-nolight': {
    cell: 2, pixelated: true, body: /* glsl */ `
  ptrInit(fc);
  vec3 f = field(uv + ripplePush(), P_f);
  float v = clamp(0.12 * f.x + 0.9 * f.y, 0.0, 1.0) * 2.0;   // 0..2: paper -> mid ink -> line ink
  float lv = floor(v) + step(bayer4(fc), fract(v));
  vec3 mid = mix(ONYX, mix(ONYX2, LIME, 0.12), 0.75);
  vec3 ink = mix(inkMax(), mix(ONYX, mix(ONYX2, LIME, 0.3), 0.85), 0.5);
  return lv < 0.5 ? ONYX : lv < 1.5 ? mid : ink;`,
  },
  // Dither tricks on top of bayer-nolight (same lines, colours and line-bending ripple; no light round the pointer).
  // The pointer changes how the tone is dithered, never how much ink there is, so the mean brightness stays the same.
  // m = the pointer's soft mask (P_f), dissolved per pixel or per block so its edge breaks up like print.
  //  dither-scatter   the ordered pattern turns into random grain round the pointer.
  //  dither-chunky    the dither pattern doubles in size round the pointer (coarser, like a low-res lens).
  //  dither-warp      the dot grid bulges outward round the pointer, like the screen bending under it.
  // (Tried and dropped: halftone dots near the pointer (too small to show at this tone, so it just went darker) and a
  //  misregistered second plate behind the moving pointer (added ink: +9/255, and cost a second field evaluation).)
  'dither-scatter': { cell: 2, pixelated: true, body: NOLIGHT_HEAD + `
  if (h21(fc + 0.5) < P_f * 1.6) th = h21(fc * 1.37 + 3.1);` + NOLIGHT_TAIL },
  'dither-chunky': { cell: 2, pixelated: true, body: NOLIGHT_HEAD + `
  if (h21(floor(fc / 4.0) + 0.5) < P_f * 1.6) th = bayer4(floor(fc / 2.0));` + NOLIGHT_TAIL },
  'dither-warp': { cell: 2, pixelated: true, body: NOLIGHT_HEAD + `
  th = bayer4(fc + P_q * P_f * u_res.y * 0.7);           // the dot grid itself bulges round the pointer` + NOLIGHT_TAIL },
  'bayer-ring': {
    cell: 2, pixelated: true, body: /* glsl */ `
  // Only the offset from the pointer is needed (no dent or wake), and the ring profile is a polynomial bump, not exp().
  vec2 q = ptrQ(fc);
  float r = length(q), band = 0.0;
  if (u_pk > 0.0 && r < 0.36) {
    for (int k = 0; k < 2; k++) {
      float a = fract(u_pc * 1.3 + 0.5 * float(k));    // 0..1 through a ring's life
      float x = clamp(1.0 - abs(r - 0.03 - a * 0.3) / 0.022, 0.0, 1.0);
      band += x * x * (3.0 - 2.0 * x) * (1.0 - a) * (1.0 - a);
    }
    band *= u_pk;
  }
  vec2 nr = q / max(r, 1e-3);
  vec3 f = field(uv + nr * band * 0.01 * CAM(), 0.0);
  float v = clamp(0.12 * f.x + 0.9 * f.y + 0.35 * band, 0.0, 1.0) * 2.0;
  float lv = floor(v) + step(bayer4(fc), fract(v));
  vec3 mid = mix(ONYX, mix(ONYX2, LIME, 0.12), 0.75);
  vec3 ink = mix(inkMax(), mix(ONYX, mix(ONYX2, LIME, 0.3), 0.85), 0.5);
  return lv < 0.5 ? ONYX : lv < 1.5 ? mid : ink;`,
  },
  'bayer-warp': {
    cell: 2, pixelated: true, body: /* glsl */ `
  ptrInit(fc);
  vec3 f = field(uv - u_pv * P_fb * 0.12 * CAM(), 0.0);
  float v = clamp(0.12 * f.x + 0.9 * f.y, 0.0, 1.0) * 2.0;
  float lv = floor(v) + step(bayer4(fc), fract(v));
  vec3 mid = mix(ONYX, mix(ONYX2, LIME, 0.12), 0.75);
  vec3 ink = mix(inkMax(), mix(ONYX, mix(ONYX2, LIME, 0.3), 0.85), 0.5);
  return lv < 0.5 ? ONYX : lv < 1.5 ? mid : ink;`,
  },
  'bayer-still': {
    cell: 2, pixelated: true, still: true, body: /* glsl */ `
  vec3 f = field(uv, 0.0);
  float v = clamp(0.12 * f.x + 0.9 * f.y, 0.0, 1.0) * 2.0;
  float lv = floor(v) + step(bayer4(fc), fract(v));
  vec3 mid = mix(ONYX, mix(ONYX2, LIME, 0.12), 0.75);
  vec3 ink = mix(inkMax(), mix(ONYX, mix(ONYX2, LIME, 0.3), 0.85), 0.5);
  return lv < 0.5 ? ONYX : lv < 1.5 ? mid : ink;`,
  },
  riso: {
    cell: 2, body: /* glsl */ `
  ptrInit(fc);
  uv += ripplePush();
  vec3 a = field(uv, P_f);
  // The second plate, out of register by a couple of pixels.
  vec3 b = field(uv + vec2(2.2, -1.6) / u_res.y * CAM(), P_f);
  vec3 inkA = mix(ONYX, mix(ONYX2, LIME, 0.45), 0.9);   // lines
  vec3 inkB = mix(ONYX, mix(ONYX2, LAV, 0.3), 0.85);    // relief
  float ca = dots(fc, vec2(0.966, 0.259), 4.0, a.y * 0.95 + 0.35 * P_f);
  float cb = dots(fc, vec2(0.259, 0.966), 4.5, smoothstep(0.15, 1.0, b.x) * 0.45 + 0.3 * P_f);
  return capLum(ONYX + ca * (inkA - ONYX) + cb * (inkB - ONYX));`,
  },
  paper: {
    body: /* glsl */ `
  ptrInit(fc);
  vec2 p = uv * 3.0;
  float mott = vnoise(p * 0.9 + 0.01 * u_t);
  // Fibres: thin wavy strands in two directions, each only where a mask lets it through (short, sparse).
  vec2 pa = rot(0.5) * p, pb = rot(2.0) * p;
  float sa = abs(fract(pa.y * 9.0 + 2.5 * vnoise(pa * vec2(1.5, 3.0))) - 0.5), fwa = fwidth(pa.y * 9.0) + 1e-4;
  float sb = abs(fract(pb.y * 7.0 + 2.5 * vnoise(pb * vec2(1.5, 3.0) + 9.0)) - 0.5), fwb = fwidth(pb.y * 7.0) + 1e-4;
  float msk = vnoise(p * vec2(4.0, 4.5));   // one mask for both sets: a set shows where it is high, the other where low
  float fib = max((1.0 - smoothstep(0.0, fwa * 1.2, sa)) * smoothstep(0.68, 0.85, msk),
                  (1.0 - smoothstep(0.0, fwb * 1.2, sb)) * smoothstep(0.32, 0.15, msk));
  // The pressed dent (and its softer wake): the slope of a Gaussian pit, lit from the top left.
  vec2 g = P_q * P_f * (2.0 * 0.2 / R2) + P_qb * P_fb * (2.0 * 0.05 / (R2 * 2.0));
  float sh = -dot(g, normalize(vec2(-0.6, 0.8))) * 0.9;
  vec3 col = mix(ONYX, ONYX2, 0.3 + 0.55 * mott);
  col += (ONYX2 - ONYX) * fib * 1.3;                                       // fibres catching the light
  col += (ONYX2 - ONYX) * (h21(fc) - 0.5) * 0.5;                          // tooth
  col += (inkMax() - ONYX) * clamp(sh, 0.0, 1.0) * 0.7;                  // lit wall
  col -= (ONYX2 - ONYX) * clamp(-sh, 0.0, 1.0) * 1.6;                    // shadowed wall
  col -= (ONYX2 - ONYX) * P_f * 0.5;                                     // the dent's floor, a touch darker
  return capLum(col);`,
  },
  marble: {
    body: /* glsl */ `
  ptrInit(fc);
  float t = u_t;
  // Drag: the ink is pulled along the motion behind the pointer and swirled round it.
  float sp = min(length(u_pv), 1.5);
  uv += (-u_pv * P_fb * 0.32 + vec2(-P_q.y, P_q.x) * P_f * 0.9 * sp) * CAM();
  vec2 p = uv * 1.1 + vec2(0.015 * t, 0.0);
  vec2 w = vec2(fbm2(p * 1.4 + 2.0), fbm2(p * 1.4 + 7.3));
  float d = length((p + 0.95 * w - vec2(0.35, -0.1)) * vec2(1.0, 1.15));
  float y = d * 24.0 - 0.12 * t;
  float fw = max(fwidth(y), 1e-4);
  // Each ring: an ink line a third of the spacing wide, soft-edged like ink that has bled a little, inks alternating.
  float a = abs(fract(y) - 0.5);
  float ink = 1.0 - smoothstep(0.06 - fw, 0.1 + fw, a);
  float k = mod(floor(y), 2.0);
  vec3 inkA = mix(ONYX, mix(ONYX2, LAV, 0.35), 0.95), inkB = mix(ONYX, mix(ONYX2, TINT, 0.12), 0.9);
  vec3 col = mix(ONYX, ONYX2, 0.25 + 0.3 * w.x);
  return capLum(mix(col, k < 0.5 ? inkA : inkB, ink * 0.6));`,
  },
  grid: {
    body: /* glsl */ `
  ptrInit(fc);
  // A magnifying lens: samples pulled toward the pointer (x2.2 at the centre), and a soft rim of light.
  uv += (-P_q * P_f * 0.55 - u_pv * P_fb * 0.03) * CAM();
  vec2 g = uv * 12.0;
  vec2 fw = max(fwidth(g), vec2(1e-4));
  vec2 dl = abs(fract(g - 0.5) - 0.5) / fw;
  float minor = 1.0 - smoothstep(0.0, 1.0, min(dl.x, dl.y));
  vec2 g5 = g / 5.0, fw5 = fw / 5.0;
  vec2 d5 = abs(fract(g5 - 0.5) - 0.5) / fw5;
  float major = 1.0 - smoothstep(0.0, 1.2, min(d5.x, d5.y));
  float dg = (g.x + g.y) / 20.0, fwd = max(fwidth(dg), 1e-4);
  float diag = 1.0 - smoothstep(0.0, 1.0, abs(fract(dg - 0.5) - 0.5) / fwd);
  vec3 col = mix(ONYX, ONYX2, 0.4 + 0.35 * vnoise(uv * 2.5));
  float ink = max(max(minor * 0.32, major * 0.75), diag * 0.22) * (1.0 + 0.5 * P_f);
  col = mix(col, mix(inkMax(), mix(ONYX2, LIME, 0.3), 0.3 * P_f), clamp(ink, 0.0, 1.0));
  float rim = exp(-pow((length(P_q) - 0.17) / 0.025, 2.0)) * u_pk;
  return capLum(col + (inkMax() - ONYX) * rim * 0.25);`,
  },
  hatch: {
    body: /* glsl */ `
  ptrInit(fc);
  vec2 p = uv * 1.2;
  float sh = fbm2(p * 1.1 + vec2(0.01 * u_t, 0.0));                    // tone: where the strokes are dense
  float ang = 3.1416 * 1.4 * vnoise(p * 0.7 + 4.0);                    // the flow field
  // Comb: near the pointer the strokes turn to the motion (blended as doubled angles: a stroke has no head or tail).
  vec2 d2 = vec2(cos(2.0 * ang), sin(2.0 * ang));
  float vm = length(u_pv);
  if (vm > 1e-3) { vec2 m = u_pv / vm; d2 = mix(d2, vec2(m.x * m.x - m.y * m.y, 2.0 * m.x * m.y), clamp(P_fb * 1.6, 0.0, 1.0)); }
  float a = 0.5 * atan(d2.y, d2.x);
  vec2 dir = vec2(cos(a), sin(a));
  // Strokes: lines along the flow (90 per viewport height) broken into dashes of random length and spacing, each
  // tapered at both ends like a pencil mark. (A crossing second set read as a grid of plus signs: k < 1.)
  float dens = 0.25 + 0.6 * smoothstep(0.3, 0.7, sh) + P_f * 0.5;
  float line = 0.0;
  for (int k = 0; k < 1; k++) {
    vec2 dr = k == 0 ? dir : vec2(-dir.y, dir.x);
    float s = dot(uv, vec2(-dr.y, dr.x)) * 90.0;
    float lid = floor(s);
    float al = dot(uv, dr) * 16.0 + h21(vec2(lid, 3.1 + float(k))) * 10.0;
    float sid = floor(al), rnd = h21(vec2(lid, sid + 7.0 * float(k)));
    float seg = fract(al);
    float on = step(rnd, k == 0 ? dens : dens - 0.55) * smoothstep(0.0, 0.12, seg) * (1.0 - smoothstep(0.55 + 0.4 * rnd - 0.12, 0.55 + 0.4 * rnd, seg));
    float fs = max(fwidth(s), 1e-4);
    float w = 1.0 - smoothstep(0.08, 0.08 + fs * 1.2, abs(fract(s) - 0.5));
    line = max(line, w * on * (0.6 + 0.4 * h21(vec2(sid, lid))));
  }
  vec3 col = mix(ONYX, ONYX2, 0.3 + 0.4 * sh);
  return capLum(mix(col, inkMax(), line * 0.8));`,
  },
};
export const STYLE_NAMES = Object.keys(STYLES);

export function rippleStyle(name: string): BgVariant | null {
  const s = STYLES[name];
  if (!s) return null;
  return {
    frag: LIB + `vec3 shade(vec2 uv, vec2 fc) {${s.body}\n}\n`,
    speed: 1, pointer: s.still ? undefined : 'wake', pixelated: !!s.pixelated, cell: s.cell, noGrain: !!s.cell,
  };
}
