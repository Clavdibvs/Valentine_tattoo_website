#!/usr/bin/env python3
"""
Bake the relief of the 3D lettering into the texture the hero's live light
reads (src/components/chrome/).

The hero wordmark is the artist's own chrome lettering, a flat image. The
Blender project holds the same lettering as a solid (Scene 01), and a render of
its surface normals seen straight on. Laid over the wordmark, that render says
which way every point of the chrome faces — which is all a light needs to
travel across it as it would across the real object. The artwork stays the
image; this only supplies the shape under it.

What the bake does:

  1. reads the normal pass (float EXR, RGB = n * 0.5 + 0.5, A = coverage; the
     scene camera looks straight down -Z, so world space is view space);
  2. registers it on the wordmark: the solid was traced from a reference at
     another scale, so the offset and scale that best overlap the two
     silhouettes are searched for (they agree to about a pixel);
  3. keeps the two faces of each stroke and the ridge between them, drops the
     detail finer than a pixel, and carries the faces a few pixels past the
     solid's own edge, so that every pixel of the artist's lettering has a
     normal — the wordmark's alpha, not the model's, is what the light is cut
     to (see `clean`);
  4. writes x and y at 12 bits each. Eight bits is 0.45 degrees a step, and a
     mirror doubles it: on the broad faces of the letters that shows as
     contour lines in the reflection. Packed as R = x high byte, G = y high
     byte, B = the two low nibbles; z is rebuilt in the shader.

The file is a lossless WebP (a fifth smaller than the same pixels as a PNG) and
must reach the shader byte for byte: never re-encode it with anything lossy,
and it is sampled unfiltered — the shader unpacks the four neighbours and
blends them itself.

Run it with a Python that has numpy, scipy, Pillow and an OpenCV built with
OpenEXR — the Blender project's own environment does:

  BLENDER_CLONES/Valentine_Chrome_Project/.venv_clips/bin/python scripts/bake-chrome.py

It only needs running again if the wordmark or Scene 01 changes.
"""
import argparse
import os
import sys
from pathlib import Path

os.environ.setdefault("OPENCV_IO_ENABLE_OPENEXR", "1")

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402
from scipy import ndimage as ndi  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ROOT / "BLENDER_CLONES" / "Valentine_Chrome_Project"

# The wordmark's frame is 1400 x 640. The lettering is ~1047 px wide in the
# normal pass, so 1050 x 480 keeps every pixel that was rendered and no more —
# and is one device pixel per texel on a phone, where the wordmark is 351 CSS
# pixels wide at 3x.
OUT_W, OUT_H = 1050, 480
# The wordmark's alpha fades into a faint halo. Below this the light it could
# carry is invisible, and every pixel kept costs a byte of the file.
EDGE = 16 / 255
# How far past that edge the normals are kept, in output pixels: the shader's
# four-neighbour blend reads one pixel out, the other is margin.
KEEP = 2
BITS = 12
TOP = (1 << BITS) - 1


def read_normals(path: Path):
    exr = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
    if exr is None or exr.ndim != 3 or exr.shape[2] != 4:
        sys.exit(f"cannot read an RGBA EXR at {path}")
    rgb = exr[..., 2::-1].astype(np.float64)
    alpha = exr[..., 3].astype(np.float64)
    # Film-transparent renders are premultiplied: undo it where there is
    # anything to divide by. Thin coverage is too noisy to trust and is
    # replaced from the solid's interior further down.
    solid = alpha >= 0.6
    colour = np.where(solid[..., None], rgb / np.maximum(alpha, 1e-6)[..., None], 0.5)
    normal = colour * 2.0 - 1.0
    return normal, alpha, solid


def clean(normal: np.ndarray, solid: np.ndarray) -> np.ndarray:
    """
    The relief a light can cross without breaking up.

    At this size the solid holds detail finer than a pixel: the wall and fillet
    round every edge, and a step a fraction of a pixel wide along every stroke.
    A mirror highlight sampled once per pixel turns each of those into a dashed
    line, and the wordmark already paints that detail better than a light
    could. So the field is reduced to what the eye reads as the shape — the
    two faces of each stroke and the ridge between them:

      1. the outermost pixels of the solid (wall and fillet) are dropped, and
         every pixel outside what is left takes the normal of the nearest
         pixel inside it. The faces now run on past the model's own edge, as
         far as the artist's lettering needs them to. Strokes too thin to
         survive that fall back to a shallower cut, then to the solid itself;
      2. a median removes whatever is thinner than the faces (the step), and
         leaves the ridge exactly where it was, as sharp as it was;
      3. a blur of well under a pixel gives the ridge back its antialiasing.
    """
    source = normal
    reach = np.full(solid.shape, np.inf)
    filled = np.zeros_like(normal)
    for cut, limit in ((2, 5.0), (1, 4.0), (0, np.inf)):
        core = ndi.binary_erosion(solid, iterations=cut) if cut else solid
        if not core.any():
            continue
        distance, (near_y, near_x) = ndi.distance_transform_edt(~core, return_indices=True)
        take = (reach == np.inf) & (distance <= limit)
        filled[take] = source[near_y[take], near_x[take]]
        reach[take] = distance[take]
    for _ in range(2):
        filled = np.dstack([ndi.median_filter(filled[..., c], size=3) for c in range(3)])
    filled = np.dstack([ndi.gaussian_filter(filled[..., c], 0.65) for c in range(3)])
    return filled


def register(model_alpha: np.ndarray, mark_alpha: np.ndarray):
    """Offset and scale taking wordmark pixels to normal-pass pixels."""
    height, width = mark_alpha.shape
    ys, xs = np.where(model_alpha > 0.5)
    fit = [
        (xs.max() + 1 - xs.min()) / width,
        (ys.max() + 1 - ys.min()) / height,
        float(xs.min()),
        float(ys.min()),
    ]
    mark = mark_alpha > 0.5
    source = model_alpha.astype(np.float32)

    def overlap(p):
        matrix = np.array([[p[0], 0, p[2]], [0, p[1], p[3]]], np.float32)
        warped = cv2.warpAffine(source, matrix, (width, height), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
        model = warped > 0.5
        return (model & mark).sum() / max(1, (model | mark).sum())

    best = overlap(fit)
    for octave in range(7):
        for axis, step in ((2, 2.0), (3, 2.0), (0, 0.004), (1, 0.004)):
            step /= 2**octave
            for direction in (-step, step):
                while True:
                    trial = list(fit)
                    trial[axis] += direction
                    score = overlap(trial)
                    if score <= best + 1e-6:
                        break
                    best, fit = score, trial
    return fit, best


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--normals", type=Path, default=PROJECT / "data" / "aov" / "s01_normals.exr")
    ap.add_argument("--wordmark", type=Path, default=ROOT / "public" / "brand" / "wordmark-valentine-1400.webp")
    ap.add_argument("--out", type=Path, default=ROOT / "public" / "chrome" / "s01")
    ap.add_argument("--preview", type=Path, help="also write a viewable 8-bit picture of the result here")
    args = ap.parse_args()

    normal, model_alpha, solid = read_normals(args.normals)
    mark = np.asarray(Image.open(args.wordmark).convert("RGBA"), dtype=np.float64)[..., 3] / 255.0
    mark_h, mark_w = mark.shape

    fit, score = register(model_alpha, mark)
    print(f"registered: scale {fit[0]:.4f} x {fit[1]:.4f}, offset {fit[2]:.2f}, {fit[3]:.2f} px — overlap {score:.3f}")
    if score < 0.85:
        sys.exit("the lettering and the model no longer overlap: check the inputs before baking")

    filled = clean(normal, solid)

    # Wordmark frame -> output frame is a plain scale, so output pixel centres
    # map straight into the normal pass.
    scale_x, scale_y = mark_w / OUT_W, mark_h / OUT_H
    matrix = np.array(
        [
            [fit[0] * scale_x, 0, fit[2] + fit[0] * (scale_x - 1) / 2],
            [0, fit[1] * scale_y, fit[3] + fit[1] * (scale_y - 1) / 2],
        ],
        np.float32,
    )
    warped = cv2.warpAffine(
        filled.astype(np.float32),
        matrix,
        (OUT_W, OUT_H),
        flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP,
        borderMode=cv2.BORDER_REPLICATE,
    ).astype(np.float64)

    length = np.linalg.norm(warped, axis=2, keepdims=True)
    warped = warped / np.maximum(length, 1e-6)
    # The pass is seen from in front: nothing faces away.
    warped[..., 2] = np.maximum(warped[..., 2], 0.0)

    # Outside the lettering (plus the margin) the texture is flat. It is never
    # lit there, and a flat field is what lets the file compress.
    mark_small = np.asarray(
        Image.fromarray((mark * 255).astype(np.uint8)).resize((OUT_W, OUT_H), Image.LANCZOS), dtype=np.float64
    )
    inside = ndi.binary_dilation(mark_small > EDGE * 255, iterations=KEEP)
    x = np.where(inside, warped[..., 0], 0.0)
    y = np.where(inside, warped[..., 1], 0.0)

    qx = np.clip(np.rint((x * 0.5 + 0.5) * TOP), 0, TOP).astype(np.uint16)
    qy = np.clip(np.rint((y * 0.5 + 0.5) * TOP), 0, TOP).astype(np.uint16)
    packed = np.dstack([qx >> 4, qy >> 4, ((qx & 15) << 4) | (qy & 15)]).astype(np.uint8)

    args.out.mkdir(parents=True, exist_ok=True)
    target = args.out / "normals.webp"
    Image.fromarray(packed, "RGB").save(target, lossless=True, quality=100, method=6, exact=True)

    # Read it back the way the shader will, and say how far it is from the
    # floats that went in.
    back = np.asarray(Image.open(target).convert("RGB")).astype(np.int32)
    if not (back == packed).all():
        sys.exit("the encoder changed pixel values: the packed bits would be noise")
    rx = ((back[..., 0] << 4) | (back[..., 2] >> 4)) / TOP * 2 - 1
    ry = ((back[..., 1] << 4) | (back[..., 2] & 15)) / TOP * 2 - 1
    worst = max(np.abs(rx - x)[inside].max(), np.abs(ry - y)[inside].max())
    covered = inside.mean() * 100
    print(f"{target.relative_to(ROOT)}: {OUT_W}x{OUT_H}, {target.stat().st_size / 1024:.0f} KB, "
          f"{covered:.1f}% of it lettering, worst rounding error {worst:.5f} (a step is {2 / TOP:.5f})")

    if args.preview:
        z = np.sqrt(np.clip(1 - x * x - y * y, 0, 1))
        picture = (np.dstack([x * 0.5 + 0.5, y * 0.5 + 0.5, z * 0.5 + 0.5]) * 255).astype(np.uint8)
        picture[~inside] = 0
        args.preview.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(picture, "RGB").save(args.preview)
        print(f"preview: {args.preview}")


if __name__ == "__main__":
    main()
