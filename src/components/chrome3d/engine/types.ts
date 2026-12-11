/**
 * What `BLENDER_CLONES/Valentine_Chrome_Project/scripts/web/export_relief.py`
 * writes for one chrome relief (`scenes/<id>.json`). The files it names live
 * in `public/chrome/<id>/` under their content hash.
 *
 * A relief is exported in two parts. The mesh carries only the shape — the
 * silhouette and the parallax — and is light. The surface is a map of the
 * full model's normals, one per pixel of the model's own canvas, projected
 * from the camera the model was built for.
 *
 * One model can be exported more than one way: `s04v` is the lattice of `s04`
 * turned upright, as a wide ground to travel across.
 */
export type ReliefManifest = {
  id: string;
  /** Folder of the files, with its trailing slash. */
  base: string;
  /** The reference camera: focal length and principal point in canvas pixels, distance of the canvas plane in metres. */
  canvas: { f: number; cx: number; cy: number; zn: number };
  /** The part of the canvas that was exported: x, y, width, height. */
  window: number[];
  /** Positions are `origin + attribute * step`, in canvas pixels (x, y) and pixel units of depth. */
  mesh: { file: string; origin: number[]; step: number; bytes: number };
  /**
   * The normals, in vertical strips of the window. `aspect` is the viewport
   * shape (width / height) past which a strip is needed: a portrait phone only
   * ever shows the middle of the frame.
   */
  normals: { file: string; x: number; width: number; aspect: number }[];
  /**
   * The light: a sphere around the origin with an image on it, grey, stored as
   * the square root of radiance / peak. It turns about `axis` (in the model's
   * own axes) from `turn[0]` to `turn[1]` degrees over the camera move. `roll`
   * is the angle, in degrees about the reference camera's axis, by which the
   * relief was turned for this export: the light is the unturned model's, and
   * turns with it.
   */
  dome: { file: string; width: number; height: number; peak: number; radius: number; axis: number[]; turn: number[]; roll: number };
  /** Display value (0-255) of radiance `peak * (i / 255)^2`: the clip's exposure, contrast and view transform in one table. */
  tone: { peak: number; lut: number[] };
  material: { base: number[]; rough: number };
  /**
   * The camera. `clip`: the clip's own at `keyFrames` — position, quaternion,
   * focal length in mm, already in three.js axes. `travel`: one that faces the
   * canvas squarely and moves `along` one axis of it — `width` canvas pixels
   * fill the viewport's width, and the view stays inside `box` (x0, y0, x1, y1).
   */
  path:
    | { kind: "clip"; sensor: number; frames: number; fps: number; keyFrames: number[]; keys: number[][] }
    | { kind: "travel"; along: "x" | "y"; box: number[]; width: number };
};
