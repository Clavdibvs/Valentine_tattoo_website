#!/usr/bin/env node
/**
 * Turns the supplied backdrop artwork into the WebP plates the site ships.
 *
 *   node scripts/build-backdrops.mjs                 both sets
 *   node scripts/build-backdrops.mjs --only=mobile   leave the desktop files alone
 *   node scripts/build-backdrops.mjs --only=desktop  leave the mobile files alone
 *
 * Requires the source PNGs under `new references/` (desktop) and
 * `NEW MOBILE BACKGROUND PICTURES/` (mobile), and a one-off
 * `npm i --no-save sharp`. Only the outputs in `public/backdrops/` are
 * versioned; the sources stay out of the repository.
 *
 * ## Why the plates are cropped
 *
 * Each source image is a self-contained screen: it carries its own inset frame,
 * a hairline rule near the top and another near the bottom, plus a small centred
 * divider above the lower rule. That reads correctly as one screen.
 *
 * The site does not use them as separate screens. `PageBackdrop` stacks them
 * into one continuous strip down the whole document, and stacked frames repeat
 * as horizontal box edges every screen — which is exactly what made the
 * background look like a pile of images rather than one backdrop.
 *
 * So each plate is cropped to the band *between* its own rules. The ornaments
 * hug the left and right edges and run the full height, so the crop costs
 * nothing compositionally. The page's outer border is drawn once in CSS
 * (`.page-frame`) instead of nine times in bitmaps.
 *
 * The crop band is measured per image rather than assumed: the rules sit
 * anywhere between 81% and 99% depending on the plate.
 *
 * ## The mobile plates are drawn, not rendered
 *
 * Since December 2026 the four portrait plates are Valentina's own drawings,
 * traced over the renders they replace: the same shapes in the same places.
 * That makes them a different kind of source, and four things follow.
 *
 * 1. **They are named by the camera roll, not by slot.** Which drawing stands
 *    in for which plate was settled by correlating each one against the four
 *    originals — 0.84 to 0.88 against its own, 0.63 at most against any other —
 *    and is pinned in `MOBILE_PLATES` rather than left to a sort order.
 *
 * 2. **The hero arrived upside down.** It matches the original only when
 *    turned through 180 degrees (0.88, against −0.06 as delivered), and then it
 *    registers to it within a pixel. It is turned back here: the opening clip
 *    ends on the original composition, and a plate facing the other way would
 *    jump at the one moment that is meant to be invisible.
 *
 * 3. **The crop is pinned, not measured.** These images never had frame rules,
 *    so `measureCrop` only ever returned its own clamps for them. The bands
 *    below are the ones the previous mobile plates were cut with, to the row,
 *    so the drawn shapes land exactly where the rendered ones were, the files
 *    keep their dimensions, and the intro's crop does not move.
 *
 * 4. **They are graded.** See `GRADE`.
 */

import { readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";

const DESKTOP_SRC = "new references/Desktop";
const MOBILE_SRC = "NEW MOBILE BACKGROUND PICTURES";
const OUT = "public/backdrops";

/** `--only=mobile` or `--only=desktop`; both when absent. */
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length) ?? null;
if (ONLY && ONLY !== "mobile" && ONLY !== "desktop") {
  console.error(`Unknown set "${ONLY}". Use --only=mobile or --only=desktop.`);
  process.exit(1);
}

/**
 * Where the measured crops are published for the app to read.
 *
 * The intro video has to be cropped exactly like the hero plate, so that its
 * final frame lands on the hero image with no visible shift. Rather than
 * copying magic numbers into CSS, the crop each plate actually received is
 * written here and the video reuses the hero entry.
 */
const CROP_MANIFEST = "src/content/backdrop-crop.json";
const crops = {};

const DESKTOP_NAMES = ["hero", "about", "instagram", "booking", "booking-tail"];

/**
 * The hand-drawn portrait plates. `crop` is in rows of the 2688-row source,
 * after any rotation — see the note at the top for where each number is from.
 */
const MOBILE_PLATES = [
  { name: "hero", file: "IMG_2448 (1).PNG", rotate: 180, crop: { top: 161, height: 1825 } },
  { name: "about", file: "IMG_2416.PNG", rotate: 0, crop: { top: 161, height: 1827 } },
  { name: "instagram", file: "IMG_2415.PNG", rotate: 0, crop: { top: 32, height: 1952 } },
  { name: "booking", file: "IMG_2413.PNG", rotate: 0, crop: { top: 32, height: 1952 } },
];

/**
 * The framing every portrait plate is brought to before it is cut. Three of
 * the drawings were exported 1512 wide rather than 1520; they are taken to the
 * originals' size so one set of rows and one set of radii serves all four.
 */
const MOBILE_MASTER = { width: 1520, height: 2688 };

const DESKTOP_WIDTHS = [1440, 2048, 2688];
const MOBILE_WIDTHS = [480, 760, 1080];

/**
 * ## The grade
 *
 * A drawing and a render do not answer the page the same way. The renders are
 * hard chrome: hairline cores at full white on a body that is nearly black.
 * The drawings are airbrush: broad, soft tubes that top out at about 78% grey
 * and carry most of their area in the middle of the range.
 *
 * Left as drawn, two things go wrong. Before the molten layer arrives the
 * plates read as grey smoke beside chrome lettering; and once it does arrive
 * its colour-dodge — which was tuned for hairlines — lifts those broad middle
 * greys to white all at once, and a shaded tube becomes a flat white ribbon.
 * The shading is the drawing, so that is the thing to protect.
 *
 * The grade is the smallest set of moves that fixes both, applied to the
 * luminance alone and in display space, which is the space the page blends in:
 *
 *   white     the drawn white that becomes the plate's white. Her brightest
 *             marks sit near 0.78; anything at or above it is a highlight.
 *   gamma     above 1 it deepens the smoke and leaves the cores alone, which
 *             is what gives the dodge a slope to work on instead of a plateau.
 *   contrast  how much of an S-curve is mixed in afterwards. Tightens the
 *             tubes toward their cores. 0 is none.
 *   halation  light bleeding from the bright marks, as it does around real
 *             chrome and around the renders these replace: a tight bloom that
 *             softens the edge of a core, and a wide, faint one that gives the
 *             metal air. `sigma` is in pixels of the 1520-wide master.
 *   tint      the colour of that bleed. Violet, borrowed from the molten layer
 *             (`--ember`): the glow is where the eye expects the purple, so
 *             the plates belong to the effect even before it has mounted, and
 *             under reduced motion, where it never does.
 *   cool      a slight blue cast on the metal itself. The renders are not
 *             neutral — their highlights measure about 2% blue — and neither is
 *             any chrome in the interface.
 *
 * Pure black stays pure black through all of it: every term is a product or a
 * screen of the source, so nothing is ever lifted off zero. The plates blend
 * under `screen` and are dodged, and both would turn a raised floor into a
 * visible rectangle.
 */
const GRADE = {
  white: 0.78,
  gamma: 1.3,
  contrast: 0.45,
  halation: [
    { sigma: 5, amount: 0.24 },
    { sigma: 36, amount: 0.11 },
  ],
  tint: [0.78, 0.58, 1],
  cool: [0.972, 0.984, 1],
};

/** Smooth dark gradients are where WebP shows its blocks; these plates are
 * nothing else, so they are given more bits than the textured renders need. */
const MOBILE_QUALITY = 88;

/** Rows this much brighter than the image median count as a drawn rule. */
const RULE_THRESHOLD = 1.5;

/**
 * Finds the horizontal rules near the top and bottom, and returns the band to
 * keep. Falls back to a conservative default when nothing is detected.
 */
async function measureCrop(file) {
  const { data, info } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;

  const rows = new Array(h);
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = 0; x < w; x++) sum += data[y * w + x];
    rows[y] = sum / w;
  }

  const median = [...rows].sort((a, b) => a - b)[Math.floor(h / 2)];
  const isRule = (y) => rows[y] > median * RULE_THRESHOLD;

  // Topmost rule inside the first 8% of the image.
  let top = 0;
  for (let y = 0; y < Math.floor(h * 0.08); y++) if (isRule(y)) top = y + 1;

  // Earliest rule in the last 25%: everything below it goes.
  let bottom = h;
  for (let y = Math.floor(h * 0.75); y < h; y++) {
    if (isRule(y)) {
      bottom = y;
      break;
    }
  }

  // A little margin so anti-aliased edges of the rules go too.
  const pad = Math.round(h * 0.012);
  top = Math.min(top + pad, Math.floor(h * 0.06));
  bottom = Math.max(bottom - pad, Math.floor(h * 0.7));

  return { top, height: bottom - top, sourceHeight: h };
}

async function buildSet(srcDir, names, widths, suffix) {
  const files = readdirSync(srcDir)
    .filter((f) => /^\d+\.png$/i.test(f))
    .sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));

  for (const [index, name] of names.entries()) {
    const file = `${srcDir}/${files[index]}`;
    if (!files[index]) {
      console.warn(`  ! ${name}: no source for slot ${index + 1}`);
      continue;
    }

    const crop = await measureCrop(file);
    const kept = ((crop.height / crop.sourceHeight) * 100).toFixed(1);

    for (const width of widths) {
      await sharp(file)
        .extract({ left: 0, top: crop.top, width: (await sharp(file).metadata()).width, height: crop.height })
        .resize({ width })
        .webp({ quality: 82, effort: 6 })
        .toFile(`${OUT}/${name}-${suffix}-${width}.webp`);
    }

    crops[`${name}-${suffix}`] = {
      // Fractions of the source height, so they survive any resize.
      top: +(crop.top / crop.sourceHeight).toFixed(5),
      height: +(crop.height / crop.sourceHeight).toFixed(5),
    };

    console.log(
      `  ${name}-${suffix}: keeps ${kept}% (rows ${crop.top}–${crop.top + crop.height} of ${crop.sourceHeight})`,
    );
  }
}

/** A Gaussian of one channel, returned as one channel. */
async function blurLuminance(luminance, width, height, sigma) {
  const { data, info } = await sharp(Buffer.from(luminance.buffer), { raw: { width, height, channels: 1 } })
    .blur(sigma)
    .toColourspace("b-w")
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 1) throw new Error(`blur returned ${info.channels} channels`);
  return data;
}

/** Applies `GRADE` to a raw RGB buffer and returns a new one. */
async function grade({ data, info }) {
  const { width, height } = info;
  const count = width * height;

  const tone = new Float32Array(count);
  const tone8 = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const luminance = (0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2]) / 255;
    let x = Math.min(1, luminance / GRADE.white);
    x = x ** GRADE.gamma;
    x += (x * x * (3 - 2 * x) - x) * GRADE.contrast;
    tone[i] = x;
    tone8[i] = Math.round(x * 255);
  }

  const blooms = [];
  for (const { sigma, amount } of GRADE.halation) {
    blooms.push({ amount, data: await blurLuminance(tone8, width, height, sigma) });
  }

  const out = Buffer.alloc(count * 3);
  for (let i = 0; i < count; i++) {
    let glow = 0;
    for (const bloom of blooms) glow += (bloom.data[i] / 255) * bloom.amount;
    for (let c = 0; c < 3; c++) {
      const metal = tone[i] * GRADE.cool[c];
      const halo = Math.min(1, glow * GRADE.tint[c]);
      // Screen, so the bloom adds light without ever clipping the core.
      out[i * 3 + c] = Math.round((1 - (1 - metal) * (1 - halo)) * 255);
    }
  }
  return { data: out, info: { width, height, channels: 3 } };
}

async function buildMobileSet() {
  for (const { name, file, rotate, crop } of MOBILE_PLATES) {
    const source = `${MOBILE_SRC}/${file}`;

    // Flattened first: the exports carry an alpha channel, fully opaque today,
    // and a plate must never depend on that staying true.
    let upright = sharp(source).flatten({ background: "#000" }).toColourspace("srgb");
    if (rotate) upright = upright.rotate(rotate);

    const master = await sharp(await upright.png().toBuffer())
      .resize({ ...MOBILE_MASTER, fit: "fill", kernel: "lanczos3" })
      .extract({ left: 0, top: crop.top, width: MOBILE_MASTER.width, height: crop.height })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const graded = await grade(master);

    for (const width of MOBILE_WIDTHS) {
      await sharp(graded.data, { raw: graded.info })
        .resize({ width, height: Math.round((width * crop.height) / MOBILE_MASTER.width), fit: "fill" })
        .webp({ quality: MOBILE_QUALITY, effort: 6, smartSubsample: true })
        .toFile(`${OUT}/${name}-mobile-${width}.webp`);
    }

    crops[`${name}-mobile`] = {
      top: +(crop.top / MOBILE_MASTER.height).toFixed(5),
      height: +(crop.height / MOBILE_MASTER.height).toFixed(5),
    };

    const kept = ((crop.height / MOBILE_MASTER.height) * 100).toFixed(1);
    console.log(
      `  ${name}-mobile: ${file}${rotate ? `, turned ${rotate}°` : ""}, keeps ${kept}% (rows ${crop.top}–${crop.top + crop.height})`,
    );
  }
}

await mkdir(OUT, { recursive: true });

// A partial build keeps the other set's published crops as they are.
if (ONLY) Object.assign(crops, JSON.parse(await readFile(CROP_MANIFEST, "utf8")));

if (ONLY !== "mobile") {
  console.log("Desktop plates:");
  await buildSet(DESKTOP_SRC, DESKTOP_NAMES, DESKTOP_WIDTHS, "desktop");
}
if (ONLY !== "desktop") {
  console.log("Mobile plates:");
  await buildMobileSet();
}

await writeFile(CROP_MANIFEST, JSON.stringify(crops, null, 2) + "\n");
console.log(`\nCrops written to ${CROP_MANIFEST}.`);
console.log("Done.");
