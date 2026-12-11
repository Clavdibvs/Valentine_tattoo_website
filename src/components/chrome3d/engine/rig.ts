import { Matrix3, Matrix4, Quaternion, Vector3, type PerspectiveCamera } from "three";

import type { ReliefManifest } from "./types";

/**
 * The camera and the light of a relief, from a position along its move.
 *
 * There are two moves. A clip's is the clip's own camera, replayed: the clip
 * was rendered square, and a viewport of any other shape is covered with that
 * square the way `object-fit: cover` covers a box with a picture, so nothing
 * the clip did not frame ever comes into view.
 *
 * A ground's is a camera that faces the relief squarely and travels across
 * it. The position is counted in widths of the viewport — the one length the
 * relief and the screen share — from the edge the camera sets out from.
 */
/**
 * Small kinetic orbit around the relief's current look-at point (in radians),
 * driven by live swipe velocity, drag offset, and vertical pull. Keeps the
 * centre of the relief anchored while revealing true 3D depth and walls.
 */
export type KineticPose = {
  yaw?: number;
  pitch?: number;
  roll?: number;
};

export type Rig = {
  /** How far a position may run for a viewport of the given shape (width / height): 1 along a clip, the spare room in widths across a ground. */
  reach: (aspect: number) => number;
  /**
   * Places `camera` at `at`. Returns the same position as a share of the whole
   * move, which is what the light goes by. `back` (1 or more) stands a ground's
   * camera that many times further from it: the scene is seen smaller, and
   * comes up to size as `back` comes down to 1.
   */
  pose: (camera: PerspectiveCamera, at: number, aspect: number, back?: number, kinetic?: KineticPose) => number;
  /** World direction -> the light dome's own axes, with the dome turned as at `t` (0 to 1), plus `extra` degrees around its axis and `sweep` degrees horizontally around world +Y (positive sweeps reflections left -> right). */
  dome: (into: Matrix3, t: number, extra: number, sweep?: number) => void;
};

/** A steady turn with short ramps at both ends — `_move` in the clips' `fx_v3.py`. */
function steady(t: number, ramp = 0.12): number {
  const x = Math.min(Math.max(t, 0), 1);
  const top = 1 / (1 - ramp);
  if (x < ramp) return (0.5 * top * x * x) / ramp;
  if (x > 1 - ramp) return 1 - (0.5 * top * (1 - x) ** 2) / ramp;
  return 0.5 * top * ramp + top * (x - ramp);
}

const degrees = (radians: number) => (radians * 180) / Math.PI;

export function createRig(manifest: ReliefManifest): Rig {
  const { path, dome, canvas } = manifest;

  // The dome's axes are the model's: the scene's, turned half a turn about x —
  // and, for a relief that was turned for its export, turned back.
  const toModel = new Matrix4()
    .makeRotationZ((-(dome.roll ?? 0) * Math.PI) / 180)
    .multiply(new Matrix4().makeScale(1, -1, -1));
  const axis = new Vector3(dome.axis[0], dome.axis[1], dome.axis[2]).normalize();
  const turn = new Matrix4();
  const lateral = new Matrix4();
  const whole = new Matrix4();
  const light: Rig["dome"] = (into, t, extra, sweep = 0) => {
    // A ground is not a shot with a beginning and an end: its light turns evenly.
    const along = path.kind === "travel" ? Math.min(Math.max(t, 0), 1) : steady(t);
    const angle = dome.turn[0] + (dome.turn[1] - dome.turn[0]) * along + extra;
    // The dome was turned by this much; a direction is taken back by as much.
    turn.makeRotationAxis(axis, (-angle * Math.PI) / 180);
    whole.multiplyMatrices(turn, toModel);
    if (sweep !== 0) {
      // Horizontal world-Y rotation before mapping into dome axes: increasing
      // `sweep` glides reflections smoothly left -> right across the chrome.
      lateral.makeRotationY((-sweep * Math.PI) / 180);
      whole.multiply(lateral);
    }
    into.setFromMatrix4(whole);
  };

  if (path.kind === "travel") {
    const [x0, y0, x1, y1] = path.box;
    const sideways = path.along === "x";
    // Metres to a canvas pixel, on the canvas plane.
    const metre = canvas.zn / canvas.f;
    // Canvas pixels across the viewport: fewer than asked on a screen so tall
    // that the view would run past the box.
    const across = (aspect: number) => Math.min(path.width, x1 - x0, (y1 - y0) * aspect);
    const reach = (aspect: number) => {
      const wide = across(aspect);
      return Math.max(sideways ? x1 - x0 - wide : y1 - y0 - wide / aspect, 0) / wide;
    };
    const lookTarget = new Vector3();
    return {
      reach,
      pose(camera, at, aspect, back = 1, kinetic) {
        const wide = across(aspect);
        const tall = wide / aspect;
        const far = reach(aspect);
        const from = Math.min(Math.max(at, 0), far) * wide;
        // From further back more is seen: the view is kept inside the box as
        // far as the box allows (past that the relief's own rim fades it out).
        const within = (centre: number, half: number, low: number, high: number) =>
          high - low > 2 * half ? Math.min(Math.max(centre, low + half), high - half) : (low + high) / 2;
        const x = within(sideways ? x0 + from + wide / 2 : (x0 + x1) / 2, (wide * back) / 2, x0, x1);
        const y = within(sideways ? (y0 + y1) / 2 : y0 + from + tall / 2, (tall * back) / 2, y0, y1);
        const tx = (x - canvas.cx) * metre;
        const ty = -(y - canvas.cy) * metre;
        const yaw = kinetic?.yaw ?? 0;
        const pitch = kinetic?.pitch ?? 0;
        const roll = kinetic?.roll ?? 0;
        // Where the reference camera stood, moved across the canvas — and when
        // swiped, orbited gently around the relief plane so the centre stays
        // anchored while real 3D depth and extruded walls turn into view.
        if (yaw === 0 && pitch === 0 && roll === 0) {
          camera.position.set(tx, ty, canvas.zn * (back - 1));
          camera.quaternion.identity();
        } else {
          const dist = canvas.zn * back;
          const cp = Math.cos(pitch);
          camera.position.set(
            tx + dist * Math.sin(yaw) * cp,
            ty + dist * Math.sin(pitch),
            -canvas.zn + dist * Math.cos(yaw) * cp,
          );
          lookTarget.set(tx, ty, -canvas.zn);
          camera.up.set(0, 1, 0);
          camera.lookAt(lookTarget);
          if (roll !== 0) camera.rotateZ(roll);
        }
        camera.fov = degrees(2 * Math.atan(tall / 2 / canvas.f));
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        return far > 0 ? from / wide / far : 0.5;
      },
      dome: light,
    };
  }

  const last = path.frames - 1;
  const keys = path.keys.map((k) => ({
    position: new Vector3(k[0], k[1], k[2]),
    rotation: new Quaternion(k[3], k[4], k[5], k[6]),
    lens: k[7],
  }));
  return {
    reach: () => 1,
    pose(camera, at, aspect) {
      const t = Math.min(Math.max(at, 0), 1);
      const frame = t * last;
      let k = 0;
      while (k < keys.length - 2 && path.keyFrames[k + 1] <= frame) k++;
      const a = keys[k];
      const b = keys[k + 1];
      const f = (frame - path.keyFrames[k]) / (path.keyFrames[k + 1] - path.keyFrames[k]);

      camera.position.lerpVectors(a.position, b.position, f);
      camera.quaternion.slerpQuaternions(a.rotation, b.rotation, f);
      const lens = a.lens + (b.lens - a.lens) * f;
      // Half the sensor over the focal length is the tangent of half the
      // clip's field of view — its height on a portrait screen, its width on
      // a landscape one.
      const half = path.sensor / 2 / lens;
      camera.fov = degrees(2 * Math.atan(aspect <= 1 ? half : half / aspect));
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      return t;
    },
    dome: light,
  };
}
