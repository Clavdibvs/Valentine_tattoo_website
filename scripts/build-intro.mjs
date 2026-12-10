#!/usr/bin/env node
/**
 * Prepares the opening clips.
 *
 *   node scripts/build-intro.mjs [--only=mobile|desktop]
 *
 * Takes the masters from `VIDEO INIZIALI/` and writes `public/intro/`, together
 * with `intro-manifest.json` describing what came out. With `--only` the other
 * cut is left exactly as it is on disk, file and manifest entry both.
 *
 * ## The speed ramp is baked in here
 *
 * It used to be applied at runtime with `video.playbackRate`, and on a phone it
 * stuttered. The masters run at 24 fps, so at the ramp's peak of ~2.9x the
 * browser is asked to present about 70 frames a second on a 60 Hz display. It
 * cannot, so it drops roughly one frame in seven — on an irregular cadence, and
 * that irregularity is what the eye reads as stutter. The file was never the
 * problem; 3.87 Mbps for 1080x1920 is perfectly healthy.
 *
 * So the ramp is applied at build time instead, by `bake-intro-ramp.swift`,
 * which resamples onto a constant 60 fps grid. The page then plays the clip at
 * 1x — no rate changes at all — and every frame lands on a refresh.
 *
 * Three things fell out of it: the clips got smaller (24 fps at 4K scaled down
 * carried a lot of redundancy the resample removes), the audio track went (the
 * clip is muted on the page, and on iOS a rate change drags the audio clock
 * into a resync of its own), and the mobile clip no longer ships the two blank
 * seconds its master opens with.
 *
 * ## What must not change
 *
 * The clip's last frame has to register exactly with the hero image, so the
 * framing is preserved: scale only, never crop or pad. The crop that makes them
 * line up is applied by the site, from `backdrop-crop.json`. The scale is exact
 * — 1080x1920 and 1920x1080, the plate sizes — because the page stretches the
 * video to fit and an off-by-one width would be a permanent slight squeeze.
 *
 * `swift` ships with the Xcode command line tools, so there is no ffmpeg
 * dependency. Elsewhere the equivalent is a `setpts` ramp plus `-r 60`.
 *
 * ## Each master gets its own cut
 *
 * The two masters are not the same film any more. The desktop one is the
 * original render; the mobile one was remade from Valentina's drawing, and it
 * moves on a different clock — so where the cut opens, how hard it is sped up
 * and where it stops are stated per job, below, each with its reasons. What a
 * job does not state it inherits from the baker's defaults, which are the
 * values the first masters were cut with.
 */

import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

const BAKER = "scripts/bake-intro-ramp.swift";
const MANIFEST = "public/intro/intro-manifest.json";
const FPS = 60;

/** `--only=mobile` or `--only=desktop`; both when absent. */
const ONLY = process.argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length) ?? null;
if (ONLY && ONLY !== "mobile" && ONLY !== "desktop") {
  console.error(`Unknown cut "${ONLY}". Use --only=mobile or --only=desktop.`);
  process.exit(1);
}

/**
 * The mobile master, measured (24 fps, 7.04s, 1080x1918):
 *
 *   0.00 → 0.60s   black
 *   0.60 → 1.50s   the first sparks
 *   1.50 → 3.00s   the strokes draw themselves — brightest at 3.00s
 *   3.00 → 5.00s   they settle: the glow comes down, the faint side dims
 *   5.75s → end    still
 *
 * So it has done everything it does by its fifth second, where the first
 * master was only arriving at its picture then. The first ramp — five seconds
 * of clip in two, then two at real time — would spend this one in under a
 * second and then hold a photograph.
 */
const MOBILE_START = 15 / 24; // On a source frame, so no slot falls between two.
const MOBILE_RAMP = { from: 1.8, over: 1.7 };
/** Real time kept after the ramp: the length of the page's crossfade. */
const MOBILE_TAIL = 1.8;

const JOBS = [
  {
    key: "desktop",
    from: "VIDEO INIZIALI/Desktop_video.mp4",
    to: "public/intro/intro-desktop.mp4",
    startAt: 0,
  },
  {
    key: "mobile",
    from: "VIDEO INIZIALI/Mobile_video_disegni.mp4",
    to: "public/intro/intro-mobile.mp4",

    // Opens on the first sparks. Trimming the black here rather than seeking
    // past it in the browser means it is never downloaded — and never watched
    // by someone wondering whether the site is loading.
    startAt: MOBILE_START,

    // A gentler ramp than the first master's, because the film is already
    // quick: 1.8x easing to real time over 1.7 seconds, which carries the clip
    // from the first sparks to the finished drawing (clip 3.0s) and no further.
    // The sparks pass in half a second, the strokes take a little over one.
    ramp: MOBILE_RAMP,
    anchor: MOBILE_START,

    // Then real time for exactly as long as the page takes to dissolve the
    // clip into the hero (`INTRO_TIMING.fade`): the drawing settles under the
    // crossfade and the cut ends with it. The master's last two seconds are a
    // still frame; they are not shipped.
    endAt: MOBILE_START + (MOBILE_RAMP.over * (MOBILE_RAMP.from + 1)) / 2 + MOBILE_TAIL,

    // The drawing was animated the way it was delivered — upside down. The
    // hero plate is that drawing turned through 180 degrees
    // (`build-backdrops.mjs`), so the clip is turned with it, or its last
    // frame would be the hero standing on its head.
    rotate: 180,

    // The generator did not stretch the drawing to its 9:16 frame: it scaled
    // it to the frame's height (1520x2688 → 1085.7x1920) and trimmed what
    // overflowed, so the file is a 1080x1918 window on it. Placed as that
    // window — not stretched edge to edge — its last frame registers with the
    // source drawing to within a pixel everywhere. Stretched, the ornaments
    // sat three pixels out at each side, which is where all of them are.
    frame: [(1520 * 1920) / 2688, 1920],

    // Between clip 2.0s and 4.0s the generator grows an ornament that is not
    // in the drawing, low on the right of the file as delivered, and then
    // dissolves it again. This rectangle — from this corner to the frame's
    // bottom right — is painted out for the whole clip. The real stroke above
    // it ends at row 1177 and the nearest one beside it at column 558; the
    // ornament proper starts below row 1210.
    mask: [602, 1180, 1080, 1918],
  },
];

await mkdir("public/intro", { recursive: true });

// With `--only`, the cut that is not rebuilt keeps the entry it already has.
const manifest = ONLY && existsSync(MANIFEST) ? JSON.parse(await readFile(MANIFEST, "utf8")) : {};

/** A job's settings as the baker's options; what is absent takes its default. */
function bakerOptions(job) {
  const options = ["--start", job.startAt, "--fps", FPS];
  if (job.endAt != null) options.push("--end", job.endAt.toFixed(4));
  if (job.ramp) options.push("--ramp", `${job.ramp.from},${job.ramp.over}`);
  if (job.anchor != null) options.push("--anchor", job.anchor);
  if (job.rotate) options.push("--rotate", job.rotate);
  if (job.frame) options.push("--frame", job.frame.map((n) => n.toFixed(3)).join(","));
  if (job.mask) options.push("--mask", job.mask.join(","));
  return options.map(String);
}

for (const job of JOBS) {
  if (ONLY && job.key !== ONLY) continue;

  if (!existsSync(job.from)) {
    console.warn(`  ! missing source: ${job.from}`);
    continue;
  }

  const { stdout } = await run("swift", [BAKER, job.from, job.to, ...bakerOptions(job)]);

  // The baker reports what it actually produced. The site reads these rather
  // than a duration written by hand: the ramp decides how long the clip runs,
  // and only the baker knows the answer to the frame.
  const [duration, frames] = stdout.trim().split(/\s+/).map(Number);
  manifest[job.key] = { duration, frames, fps: FPS };

  const mb = (statSync(job.to).size / 1048576).toFixed(2);
  const was = (statSync(job.from).size / 1048576).toFixed(2);
  console.log(
    `  ${job.to}: ${was} MB → ${mb} MB · ${duration.toFixed(3)}s · ${frames} frames @ ${FPS}fps`,
  );
}

await writeFile(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
console.log(`\nManifest written to ${MANIFEST}.`);
console.log("Done.");
