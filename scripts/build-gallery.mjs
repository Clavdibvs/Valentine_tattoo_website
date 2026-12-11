#!/usr/bin/env node
/**
 * Turns the exported Instagram media into the optimized assets the galleries
 * ship, and writes the manifest the site reads.
 *
 *   npm i --no-save sharp
 *   node scripts/build-gallery.mjs
 *
 * ## Input
 *
 * `public/instagram-media/` as exported from Instagram:
 *
 *   posts/post-NN/media_NN.jpg          one file per feed post
 *   highlights/<collection>/story_NN.*  images and videos per highlight
 *
 * ## Output
 *
 *   public/gallery/<set>/<id>-<width>.webp   still frames, one per width
 *   public/gallery/<set>/<id>.mp4            the original video (--with-video)
 *   src/content/gallery-manifest.json        what the site reads
 *
 * ## Widths are whatever the source can honestly give
 *
 * A photograph gets 400, 800 and 1200. A Reel's poster is a frame of a 720px
 * video, so it gets 400 and 720 — and the manifest says so (`variants`). The
 * first version wrote every still under all three names, which left seventeen
 * posters 675px wide in files called `-800` and `-1200`. The browser trusts the
 * `w` descriptor: it took those for images wider than they were, and laid them
 * out up to 44% smaller than the photographs beside them.
 *
 * ## Incremental
 *
 * A still whose files already exist is left alone, so a run after adding one
 * story does not re-encode — and rewrite in git — a hundred photographs.
 * `--force` rebuilds everything.
 *
 * ## Why videos become poster frames
 *
 * The galleries are grids and carousels of up to twelve items. Autoplaying a
 * dozen videos is exactly what the brief rules out, and on a phone it would be
 * an unreasonable amount of data. Each video therefore contributes a poster
 * frame plus the media-type badge the card already draws for Reels, and the
 * card links out to the real post or highlight, where the video plays.
 *
 * Poster frames come from QuickLook (`qlmanage`), which is present on every
 * macOS install — no ffmpeg dependency. It is asked for more pixels than any
 * Reel has and answers with the frame at the video's own size. On other
 * platforms install ffmpeg and swap `posterFromVideo` for a single
 * `ffmpeg -ss 0 -frames:v 1` call.
 */

import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, copyFile, rm, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";

const run = promisify(execFile);

/** Ship the source videos too. Off by default — see the copy below. */
const WITH_VIDEO = process.argv.includes("--with-video");
/** Re-encode stills that already exist. */
const FORCE = process.argv.includes("--force");

const SRC = "public/instagram-media";
const OUT = "public/gallery";
const MANIFEST = "src/content/gallery-manifest.json";
const TMP = ".gallery-tmp";

const WIDTHS = [400, 800, 1200];
/** What a manifest written before `variants` existed implied for every item. */
const LEGACY_VARIANTS = WIDTHS;
const VIDEO_EXT = new Set([".mp4", ".mov", ".m4v"]);
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic"]);

/** Extracts a still from a video using macOS QuickLook. */
async function posterFromVideo(file) {
  await mkdir(TMP, { recursive: true });
  // `-s` is a ceiling, not a target: QuickLook never enlarges.
  await run("qlmanage", ["-t", "-s", "4096", "-o", TMP, file]);
  const produced = readdirSync(TMP).find((f) => f.startsWith(basename(file)));
  if (!produced) throw new Error(`no poster produced for ${file}`);
  return join(TMP, produced);
}

/**
 * The widths a source can fill: every standard width it reaches, and its own
 * width when that falls short of the largest.
 */
function variantsFor(sourceWidth) {
  const widths = WIDTHS.filter((width) => width <= sourceWidth);
  if (sourceWidth < WIDTHS[WIDTHS.length - 1] && !widths.includes(sourceWidth)) widths.push(sourceWidth);
  return widths;
}

/**
 * Emits one WebP per width and reports the source's size and those widths.
 * `previous` is the item's entry in the manifest being replaced: when it lists
 * the same widths and the files are there, nothing is written.
 */
async function emitStills(source, outDir, id, previous) {
  const meta = await sharp(source).metadata();
  const variants = variantsFor(meta.width ?? 0);
  const file = (width) => join(outDir, `${id}-${width}.webp`);

  const before = previous ? (previous.variants ?? LEGACY_VARIANTS) : null;
  const fresh =
    !FORCE &&
    before !== null &&
    before.length === variants.length &&
    before.every((width, index) => width === variants[index]) &&
    variants.every((width) => existsSync(file(width)));

  if (!fresh) {
    for (const width of variants) {
      await sharp(source).resize({ width }).webp({ quality: 80, effort: 5 }).toFile(file(width));
    }
  }

  // Files under this id at a width it no longer has are a lie waiting to be
  // linked to.
  for (const name of readdirSync(outDir)) {
    const match = name.match(/^(\d+)-(\d+)\.webp$/);
    if (match && match[1] === id && !variants.includes(Number(match[2]))) await rm(join(outDir, name));
  }

  return { width: meta.width ?? 0, height: meta.height ?? 0, variants, written: !fresh };
}

function listFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => !f.startsWith("."))
    .sort();
}

/**
 * A "set" is one gallery: the feed, or one of the three highlights.
 * Returns the manifest entries for it.
 */
async function buildSet({ id, sourceDir, mode }, previousItems) {
  const outDir = join(OUT, id);
  await mkdir(outDir, { recursive: true });

  /** Each item is either a post folder (feed) or a file (highlight). */
  const units =
    mode === "posts"
      ? listFiles(sourceDir)
          .filter((entry) => statSync(join(sourceDir, entry)).isDirectory())
          .map((folder) => {
            const inner = listFiles(join(sourceDir, folder));
            const pick =
              inner.find((f) => IMAGE_EXT.has(extname(f).toLowerCase())) ?? inner[0];
            return { key: folder, file: pick ? join(sourceDir, folder, pick) : null };
          })
          .filter((u) => u.file)
      : listFiles(sourceDir).map((f) => ({
          key: basename(f, extname(f)),
          file: join(sourceDir, f),
        }));

  const items = [];
  let written = 0;

  for (const [index, unit] of units.entries()) {
    const ext = extname(unit.file).toLowerCase();
    const isVideo = VIDEO_EXT.has(ext);
    const itemId = String(index + 1).padStart(2, "0");

    let stillSource = unit.file;
    let poster = null;

    if (isVideo) {
      poster = await posterFromVideo(unit.file);
      stillSource = poster;
      // The originals are 24 MB and nothing plays them: the cards show a poster
      // and link out, exactly as they do for API-sourced Reels. Pass
      // `--with-video` to ship them alongside, for when a player is added.
      if (WITH_VIDEO) await copyFile(unit.file, join(outDir, `${itemId}.mp4`));
    }

    const entryId = `${id}-${itemId}`;
    const still = await emitStills(
      stillSource,
      outDir,
      itemId,
      previousItems.find((item) => item.id === entryId),
    );
    if (still.written) written += 1;

    items.push({
      id: entryId,
      src: `/gallery/${id}/${itemId}`,
      width: still.width,
      height: still.height,
      variants: still.variants,
      mediaType: isVideo ? "REELS" : "IMAGE",
      ...(isVideo && WITH_VIDEO ? { video: `/gallery/${id}/${itemId}.mp4` } : {}),
    });

    process.stdout.write(`\r  ${id}: ${items.length}/${units.length}   `);
  }

  // A set that has lost items leaves their files behind otherwise.
  const kept = new Set(items.map((item) => item.id.slice(id.length + 1)));
  for (const name of readdirSync(outDir)) {
    const match = name.match(/^(\d+)[-.]/);
    if (match && !kept.has(match[1])) await rm(join(outDir, name));
  }

  process.stdout.write(`\r  ${id}: ${items.length} items, ${written} encoded\n`);
  return items;
}

/* -------------------------------------------------------------------------- */

await rm(TMP, { recursive: true, force: true });

const previous = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, "utf8")) : {};

const sets = [
  { id: "feed", sourceDir: join(SRC, "posts"), mode: "posts" },
  { id: "creazioni", sourceDir: join(SRC, "highlights/creazioni"), mode: "files" },
  { id: "flash", sourceDir: join(SRC, "highlights/flash"), mode: "files" },
  { id: "merch", sourceDir: join(SRC, "highlights/merch"), mode: "files" },
];

const manifest = {};
for (const set of sets) {
  manifest[set.id] = await buildSet(set, previous[set.id] ?? []);
}

await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
await rm(TMP, { recursive: true, force: true });

const total = Object.values(manifest).reduce((n, items) => n + items.length, 0);
console.log(`\nManifest written to ${MANIFEST} — ${total} items across ${sets.length} sets.`);
