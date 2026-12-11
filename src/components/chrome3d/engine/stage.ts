import {
  BlendFunction,
  BloomEffect,
  ChromaticAberrationEffect,
  CopyPass,
  Effect,
  EffectComposer,
  EffectPass,
  RenderPass,
} from "postprocessing";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  LinearSRGBColorSpace,
  Matrix3,
  Mesh,
  NoToneMapping,
  PerspectiveCamera,
  Scene,
  Sphere,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderer,
  type WebGLCubeRenderTarget,
  type WebGLRenderTarget,
} from "three";

import type { DeviceTier } from "@/lib/device-tier";

import { fetchBitmap, fetchMesh } from "./assets";
import { createChromeMaterial, DOME_SIZE } from "./material";
import { ChromeFinishEffect, ChromeOpticsEffect } from "./post";
import { createRig, type KineticPose } from "./rig";
import type { ReliefManifest } from "./types";
import { canUnpack, createUnpacker } from "./unpack";

/**
 * One chrome relief, live: the model of a clip, lit by the clip's dome and
 * seen through the clip's camera, at whatever point of the move the page asks
 * for.
 *
 * A `StageLook` is everything about the picture that is a choice rather than a
 * fact of the model.
 */
export type StageLook = {
  /**
   * The stage's own black, as a display value — or `null` for a stage that is
   * light alone: its canvas is transparent wherever the metal is dark, and the
   * page shows there.
   */
  background: number | null;
  /** Corner darkening. */
  vignette: number;
  exposure: number;
  /**
   * The clips' tone curve tops out below white (their film look has a soft
   * shoulder). `white` stretches it so that its brightest tone is white;
   * `contrast` is then a power on the tones: above 1 the middle sinks and the
   * lights stay where they are.
   */
  white: boolean;
  contrast: number;
  /** Seconds for the camera to catch up with the position asked for. */
  ease: number;
  /** The light is never quite still: degrees it sways about its place, and seconds a sway takes. */
  drift: { degrees: number; period: number };
  /** Degrees the light follows a mouse across the window. */
  follow: number;
  /** What the darkest and the brightest tones are multiplied by: the metal's cast. */
  grade: { low: readonly [number, number, number]; high: readonly [number, number, number] };
  /**
   * A second, coloured light: the dome again, `turn` degrees round from the
   * first and travelling the other way. `from` and `to` are the dome radiance
   * at which it starts to show and at which it is whole.
   */
  accent: { colour: readonly [number, number, number]; gain: number; turn: number; from: number; to: number } | null;
  /** Halation of the hottest highlights only. */
  bloom: { threshold: number; smoothing: number; intensity: number; radius: number; levels: number };
  /** A trace of lens fringe at the corners. */
  fringe: { offset: number; from: number } | null;
  /**
   * The metal drawn in lines — the rim of each strand (`tight`: how close to
   * the edge the line keeps, `rim`: how bright), its creases, the cut edge —
   * with `body` of the mirror itself left between them. `null`: the mirror.
   */
  line: { tight: number; rim: number; crease: number; body: number } | null;
  /**
   * Light running along the strands: seconds for a wave to pass, its strength
   * on the lines, the share of that the body takes, and its two colours.
   */
  flow: { period: number; strength: number; body: number; low: readonly [number, number, number]; high: readonly [number, number, number] } | null;
  /**
   * What being moved does to the picture. `rush` is the speed, in widths a
   * second, at which it is doing all of it: the light whirled at `spin`
   * degrees a second around its axis, swept laterally left -> right at `sweep`
   * degrees a second around world +Y, the halation and exposure raised by
   * `glow` and `lift`, the running molten current accelerated by `flow`.
   */
  motion: { rush: number; spin: number; sweep: number; glow: number; lift: number; flow: number };
  /** Half the width, in widths of the picture, of the band of light a `flare` puts across it. */
  flare: number;
  /** Canvas pixels of the window's rim over which the relief goes out. */
  rim: number;
  /** How much further back the camera stands when the scene arrives, as a share of its distance. */
  arrival: number;
  /**
   * 3D camera kinetic response to horizontal swipe velocity, live drag, and
   * downward dismiss pull (angles in degrees, zoom as a distance fraction).
   */
  kinetic: { yaw: number; roll: number; pitch: number; zoom: number; dragYaw: number };
  /** Thin-film cyber-chrome rim iridescence at rest and surged by swipe energy. */
  iridescence: { base: number; surge: number };
  /** Sweeping directional liquid-chrome wave triggered on swipe / page turn. `null`: disabled. */
  wave: { ripple: number; warp: number; prism: number; width: number; life: number } | null;
  /**
   * Valentine-palette optical post pass (spectral indigo/magenta prism split +
   * horizontal anamorphic specular glints). `null`: disabled.
   */
  optics: {
    prismBase: number;
    prismSwipe: number;
    prismFrom: number;
    streakBase: number;
    streakSurge: number;
    streakThreshold: number;
    streakSpan: number;
    streakSwipeSpan: number;
  } | null;
  /**
   * Coherent final grading pass (obsidian depth crush, molten violet/lilac
   * bloom split-toning, portrait framing vignette, luminance-weighted grain).
   * `null`: disabled.
   */
  finish: {
    obsidian: number;
    violetHalo: number;
    lilacMid: number;
    peakBoost: number;
    vignette: number;
    vignetteFrom: number;
    grain: number;
  } | null;
};

export const LOOKS = {
  /**
   * The model as the page wears it.
   *
   * Everything here is taken from what the page already shows. The page's
   * chrome is drawn: razor-sharp platinum hairlines with an electric violet
   * and lilac molten halo on pitch obsidian (`#050505`), fine procedural grain,
   * and dispersive light blades / tap rings that sweep across the metal.
   *
   * On mobile swipe, the relief answers with true 3D camera orbit parallax,
   * whirling studio & lilac reflections, a slanted chromatic light blade along
   * the gap, expanding liquid-mercury normal ripples & shockwave rings,
   * directional indigo/magenta prism dispersion, and anamorphic specular glints.
   */
  site: {
    background: null,
    vignette: 0,
    exposure: 0.8,
    white: true,
    contrast: 2.32,
    ease: 0.12,
    drift: { degrees: 7, period: 17 },
    follow: 9,
    grade: { low: [0.96, 0.94, 1.06], high: [0.996, 0.992, 1.008] },
    accent: { colour: [0.68, 0.46, 1], gain: 0.36, turn: 140, from: 1.15, to: 2.4 },
    bloom: { threshold: 0.36, smoothing: 0.38, intensity: 1.18, radius: 0.82, levels: 6 },
    fringe: null,
    line: { tight: 3.6, rim: 2.5, crease: 1.05, body: 0.22 },
    flow: { period: 7.2, strength: 0.88, body: 0.24, low: [0.28, 0.12, 0.96], high: [1, 0.68, 0.99] },
    motion: { rush: 0.22, spin: 85, sweep: 120, glow: 0.58, lift: 0.2, flow: 2.1 },
    flare: 0.16,
    rim: 44,
    arrival: 0.16,
    kinetic: { yaw: 3.4, roll: 0.85, pitch: 2.2, zoom: 0.028, dragYaw: 1.8 },
    iridescence: { base: 0.2, surge: 0.24 },
    wave: { ripple: 0.11, warp: 0.0038, prism: 0.003, width: 0.17, life: 0.78 },
    optics: {
      prismBase: 0.0009,
      prismSwipe: 0.004,
      prismFrom: 0.26,
      streakBase: 0.14,
      streakSurge: 0.3,
      streakThreshold: 0.62,
      streakSpan: 14,
      streakSwipeSpan: 18,
    },
    finish: {
      obsidian: 0.32,
      violetHalo: 0.34,
      lilacMid: 0.2,
      peakBoost: 0.12,
      vignette: 0.22,
      vignetteFrom: 0.6,
      grain: 0.028,
    },
  },
  /** The clip, as rendered: the reference the model is checked against. */
  clip: {
    background: 5 / 255,
    vignette: 0.18,
    exposure: 1,
    white: false,
    contrast: 1,
    ease: 0.14,
    drift: { degrees: 7, period: 17 },
    follow: 9,
    grade: { low: [1, 1, 1], high: [1, 1, 1] },
    accent: null,
    bloom: { threshold: 0.86, smoothing: 0.1, intensity: 0.55, radius: 0.62, levels: 5 },
    fringe: { offset: 0.0006, from: 0.32 },
    line: null,
    flow: null,
    motion: { rush: 1, spin: 0, sweep: 0, glow: 0, lift: 0, flow: 0 },
    flare: 0.16,
    rim: 0,
    arrival: 0,
    kinetic: { yaw: 0, roll: 0, pitch: 0, zoom: 0, dragYaw: 0 },
    iridescence: { base: 0, surge: 0 },
    wave: null,
    optics: null,
    finish: null,
  },
} as const satisfies Record<string, StageLook>;

export type StageLookName = keyof typeof LOOKS;

/**
 * Last in the chain of a stage that is light alone: whatever glows is at least
 * that opaque. The halation reaches past the metal, where the model itself
 * left the canvas clear.
 */
class LightAlphaEffect extends Effect {
  constructor() {
    super(
      "LightAlphaEffect",
      /* glsl */ `
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = vec4(inputColor.rgb, max(inputColor.a, max(inputColor.r, max(inputColor.g, inputColor.b))));
}`,
      { blendFunction: BlendFunction.SET },
    );
  }
}

/** Frames per judgement, and the share of them allowed to be late. */
const WINDOW = 90;
const LATE = 0.9;

/** A discrete swipe / page-turn impulse that launches a 3D liquid-chrome shockwave. */
export type StagePulse = {
  /** Monotonic sequence counter; incrementing triggers a new wave. */
  id: number;
  /** Origin X in viewport fraction (0 left .. 1 right). */
  x: number;
  /** Origin Y in viewport fraction (0 top .. 1 bottom). */
  y: number;
  /** Swipe direction (+1 next / leftward drag, -1 prev / rightward drag). */
  dir: number;
  /** Impulse energy (~0.4 for elastic rebound / arrival, 0.75..1.15 for swipe turns). */
  strength: number;
};

export type StageOptions = {
  host: HTMLElement;
  manifest: ReliefManifest;
  tier: DeviceTier;
  /** Where along the move to be, from 0 to the `reach` it is handed (see `Rig`). Asked once a frame. */
  progress: (reach: number) => number;
  /** A band of light across the picture: where its middle is (0 to 1, left to right) and how strong (0 to 1). Asked once a frame. */
  flare?: () => readonly [number, number];
  /** 0 as the scene arrives, 1 once it has: it comes up to size on the way (`StageLook.arrival`). Asked once a frame. */
  arrival?: () => number;
  /** The speed, in the move's own units a second, that counts as being moved flat out, when it is not the look's (`StageLook.motion.rush`). Asked once a frame. */
  rush?: () => number;
  /** Live gesture drag offsets: [signed horizontal drag in page-widths, vertical pull-down 0..1]. Asked once a frame. */
  drag?: () => readonly [number, number];
  /** Latest swipe / page-turn impulse; changing `id` emits an expanding liquid-chrome shockwave. Asked once a frame. */
  pulse?: () => StagePulse | null;
  /** Mounted ahead of use: everything is made ready, and nothing is drawn until `resume`. */
  parked?: boolean;
  /** Exactly the pose asked for: no easing, no drift, no pointer. For stills and tests. */
  still?: boolean;
  /** Overrides the tier's choice of optional passes. */
  effects?: boolean;
  look?: StageLookName;
  onLive: () => void;
  /** The context went; `restored` when it is worth mounting again. */
  onLost: (restored: boolean) => void;
  /** The device cannot hold thirty frames a second: the stage has stopped and should be taken away. */
  onSlow: () => void;
};

export type StageStats = {
  level: number;
  ratio: number;
  width: number;
  height: number;
  frames: number;
  /** Milliseconds the page spent issuing a frame, and between frames. */
  cpu: { median: number; p95: number };
  interval: { median: number; p95: number };
};

export type StageHandle = {
  dispose: () => void;
  stats: () => StageStats | null;
  /** Stops drawing and lets the drawing buffers go; the model, its maps and its compiled shaders are kept. */
  pause: () => void;
  /** Draws again, at whatever size the host now is, from the next frame. */
  resume: () => void;
};

const percentile = (values: number[], q: number) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
};

export function mountChromeStage(o: StageOptions): StageHandle {
  const inert: StageHandle = { dispose: () => {}, stats: () => null, pause: () => {}, resume: () => {} };
  const { host, manifest } = o;
  const look: StageLook = LOOKS[o.look ?? "site"];
  const clear = look.background === null;

  let renderer: WebGLRenderer;
  try {
    // Antialiasing happens in the composer's own buffers, not the canvas's.
    renderer = new WebGLRenderer({ antialias: false, alpha: clear, premultipliedAlpha: true, depth: false, stencil: false });
  } catch {
    o.onLost(false);
    return inert;
  }
  if (!canUnpack(renderer)) {
    renderer.dispose();
    o.onLost(false);
    return inert;
  }

  // The material writes finished display values. Nothing after it may convert
  // them again: to the renderer and the composer the output is "linear".
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.sortObjects = false;
  const black = look.background ?? 0;
  renderer.setClearColor(new Color().setRGB(black, black, black, LinearSRGBColorSpace), clear ? 0 : 1);
  const canvas = renderer.domElement;
  host.appendChild(canvas);

  const abort = new AbortController();
  let disposed = false;

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 0.02, 4);
  const material = createChromeMaterial(manifest);
  material.uniforms.uFrame.value.z = look.vignette;
  material.uniforms.uFrame.value.w = look.exposure;
  material.uniforms.uContrast.value.set(look.white ? 255 / Math.max(...manifest.tone.lut) : 1, look.contrast);
  material.uniforms.uGradeLow.value.fromArray(look.grade.low);
  material.uniforms.uGradeHigh.value.fromArray(look.grade.high);
  material.uniforms.uLightOnly.value = clear ? 1 : 0;
  if (look.line) material.uniforms.uLine.value.set(look.line.tight, look.line.rim, look.line.crease, look.line.body);
  if (look.flow) {
    material.uniforms.uFlow.value.set(0, look.flow.strength, look.flow.body);
    material.uniforms.uFlowLow.value.fromArray(look.flow.low);
    material.uniforms.uFlowHigh.value.fromArray(look.flow.high);
  }
  material.uniforms.uFlare.value.set(0.5, 0, look.flare);
  material.uniforms.uRim.value = look.rim;
  material.uniforms.uWaveRipple.value = look.wave?.ripple ?? 0;
  material.uniforms.uIridescence.value = look.iridescence.base;
  const accent = look.accent;
  if (accent) {
    material.uniforms.uAccent.value.fromArray(accent.colour).multiplyScalar(accent.gain);
    material.uniforms.uAccentBand.value.set(accent.from, accent.to);
  }
  const accentTurn: Matrix3 = material.uniforms.uAccentTurn.value;
  const rig = createRig(manifest);
  const unpacker = createUnpacker(renderer);
  const geometry = new BufferGeometry();

  const [windowX, windowY, , windowHeight] = manifest.window;
  let dome: WebGLCubeRenderTarget | null = null;

  const composer = new EffectComposer(renderer, {
    multisampling: Math.min(4, renderer.capabilities.maxSamples),
    frameBufferType: UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
  });
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new BloomEffect({
    luminanceThreshold: look.bloom.threshold,
    luminanceSmoothing: look.bloom.smoothing,
    intensity: look.bloom.intensity,
    radius: look.bloom.radius,
    levels: look.bloom.levels,
    mipmapBlur: true,
  });
  const optics = look.optics ? new ChromeOpticsEffect() : null;
  if (optics && look.optics) {
    optics.prism.set(look.optics.prismBase, 0, look.optics.prismFrom, look.wave?.prism ?? 0);
    optics.streak.set(look.optics.streakBase, look.optics.streakThreshold, look.optics.streakSpan, 0.2);
    optics.warp = look.wave?.warp ?? 0;
  }
  const chromeFinish = look.finish ? new ChromeFinishEffect(clear) : null;
  if (chromeFinish && look.finish) {
    chromeFinish.grade.set(
      look.finish.obsidian,
      look.finish.violetHalo,
      look.finish.lilacMid,
      look.finish.peakBoost,
    );
    chromeFinish.vignette.set(look.finish.vignette, look.finish.vignetteFrom);
    chromeFinish.grain = look.finish.grain;
  }

  const effects: Effect[] = [];
  if (optics) {
    effects.push(optics);
  } else if (look.fringe) {
    effects.push(
      new ChromaticAberrationEffect({
        offset: new Vector2(look.fringe.offset, look.fringe.offset),
        radialModulation: true,
        modulationOffset: look.fringe.from,
      }),
    );
  }
  effects.push(bloom);
  if (chromeFinish) {
    effects.push(chromeFinish);
  } else if (clear) {
    effects.push(new LightAlphaEffect());
  }
  const finish = new EffectPass(camera, ...effects);
  const plain = new CopyPass();

  /**
   * 0: everything. 1: no bloom, no fringe. 2: thirty frames a second.
   * Past that the stage gives up (`onSlow`). The picture is never drawn at a
   * lower resolution: soft edges are the one thing chrome cannot afford.
   */
  let level = (o.effects ?? !o.tier.modest) ? 0 : 1;
  composer.addPass(level === 0 ? finish : plain);

  // ---------------------------------------------------------------- size
  const view = { width: 0, height: 0, ratio: 1 };
  const buffer = new Vector2();
  let dirty = true;

  /**
   * The normals in use: one texture over the strips this viewport can see. A
   * portrait phone holds the middle strip and nothing else; if the window ever
   * turns wide, a texture over all of them is built beside the old one and
   * swapped in when it is whole.
   */
  let surface: { target: WebGLRenderTarget; files: Set<string> } | null = null;
  let building = "";
  const surfaceFor = async (aspect: number) => {
    const need = manifest.normals.filter((strip) => aspect > strip.aspect);
    const key = need.map((strip) => strip.file).join();
    if (!need.length || key === building || need.every((strip) => surface?.files.has(strip.file))) return;
    building = key;
    const left = Math.min(...need.map((strip) => strip.x));
    const width = Math.max(...need.map((strip) => strip.x + strip.width)) - left;
    const images = await Promise.all(need.map((strip) => fetchBitmap(manifest.base + strip.file, abort.signal)));
    if (disposed || building !== key) {
      images.forEach((image) => image.close());
      return;
    }
    const target = unpacker.target(width, windowHeight);
    need.forEach((strip, i) => {
      unpacker.normals(target, images[i], strip.x - left);
      images[i].close();
    });
    surface?.target.dispose();
    surface = { target, files: new Set(need.map((strip) => strip.file)) };
    material.uniforms.uNormals.value = target.texture;
    material.uniforms.uNormalsSize.value.set(width, windowHeight);
    material.uniforms.uMapBox.value.set(windowX + left, windowY, 1 / width, 1 / windowHeight);
    building = "";
    dirty = true;
  };

  const resize = (ahead = false) => {
    // Parked, it holds no buffers to speak of: a turned phone is no reason to make them.
    if (parked && !ahead) return;
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height) return;
    const ratio = Math.max(1, Math.min(window.devicePixelRatio || 1, Math.sqrt(o.tier.pixels / (width * height))));
    if (width === view.width && height === view.height && ratio === view.ratio) return;
    Object.assign(view, { width, height, ratio });
    renderer.setPixelRatio(ratio);
    composer.setSize(width, height, false);
    renderer.getDrawingBufferSize(buffer);
    material.uniforms.uFrame.value.x = 1 / buffer.x;
    material.uniforms.uFrame.value.y = 1 / buffer.y;
    // A wider window may look past the normals fetched so far.
    if (surface) surfaceFor(width / height).catch(() => {});
    dirty = true;
  };

  // ---------------------------------------------------------------- frames
  let raf = 0;
  let live = false;
  let inView = false;
  let last = 0;
  let shown = -1;
  let clock = 0;
  let pointer = 0;
  let followed = 0;
  let beat = 0;
  let drawnAt = -1;
  let parked = o.parked ?? false;
  // Being moved: where the picture was a frame ago, how hard it is being
  // pushed (0 to 1), signed swipe velocity & direction, live drag easing, the
  // turn that has put into the light, and the molten flow's phase & drift.
  let before = -1;
  let energy = 0;
  let signedVel = 0;
  let swipeDir = 1;
  let smoothDragX = 0;
  let smoothPullY = 0;
  let lastDragX = 0;
  let hasLastDrag = false;
  let spin = 0;
  let lateralSweep = 0;
  let flowing = 0;
  let flowDrift = 0;

  // Two overlapping directional liquid-chrome wave curtains so rapid swipes glide smoothly.
  type ActiveWave = { active: boolean; dir: number; age: number; initial: number };
  const waves: [ActiveWave, ActiveWave] = [
    { active: false, dir: 1, age: 0, initial: 0 },
    { active: false, dir: 1, age: 0, initial: 0 },
  ];
  let nextWaveSlot = 0;
  let lastPulseId = 0;
  const kineticPose: KineticPose = { yaw: 0, pitch: 0, roll: 0 };
  const DEG = Math.PI / 180;
  const clamp = (value: number, lo: number, hi: number) => Math.min(Math.max(value, lo), hi);
  const smoothstep = (e0: number, e1: number, x: number) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  const cpu: number[] = [];
  const interval: number[] = [];
  let lastDrawn = 0;
  let frames = 0;
  let strikes = 0;
  let settling = true;

  /** The white light where the clip had it at `t`; the coloured one coming the other way. */
  const lights = (t: number, sway: number, sweep = 0) => {
    rig.dome(material.uniforms.uDomeTurn.value, t, sway, sweep);
    if (accent) rig.dome(accentTurn, 1 - t, accent.turn - sway, sweep * 0.85);
  };

  const judge = () => {
    // Thirty a second leaves 33 ms a frame; sixty, 17 — with room for one
    // dropped frame in twenty before it counts.
    const budget = level >= 2 ? 45 : 25;
    const late = percentile(interval.slice(-WINDOW), LATE) > budget;
    if (settling) {
      settling = false;
      return;
    }
    strikes = late ? strikes + 1 : 0;
    if (strikes < 2) return;
    strikes = 0;
    settling = true;
    level += 1;
    if (level === 1) {
      composer.removePass(finish);
      composer.addPass(plain);
    } else if (level >= 3) {
      stop();
      o.onSlow();
    }
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    // At thirty frames a second every other tick is let go.
    beat ^= 1;
    if (level >= 2 && beat) return;

    const aspect = view.width / view.height;
    const reach = rig.reach(aspect);
    const target = Math.min(Math.max(o.progress(reach), 0), reach);
    if (o.still || shown < 0) shown = target;
    else shown += (target - shown) * (1 - Math.exp(-dt / look.ease));
    let sway = 0;
    if (!o.still) {
      clock += dt * (level >= 2 ? 2 : 1);
      followed += (pointer - followed) * (1 - Math.exp(-dt / 0.5));
      sway = look.drift.degrees * Math.sin((clock * 2 * Math.PI) / look.drift.period) + look.follow * followed;
    } else if (!dirty && target === drawnAt) {
      // A still pose that is already on screen.
      return;
    }
    drawnAt = target;
    dirty = false;

    if (!o.still) {
      const travelSpeed = before < 0 || dt <= 0 ? 0 : (shown - before) / dt;
      const rushRef = Math.max(o.rush?.() ?? look.motion.rush, 1e-4);
      const normTravel = clamp(travelSpeed / rushRef, -1.6, 1.6);

      const rawDrag = o.drag?.();
      const dragX = rawDrag ? clamp(rawDrag[0], -1.25, 1.25) : 0;
      const pullY = rawDrag ? clamp(rawDrag[1], 0, 1) : 0;
      const dragSpeed = hasLastDrag && dt > 0 ? (dragX - lastDragX) / dt : 0;
      lastDragX = dragX;
      hasLastDrag = true;
      // Direct thumb speed counts too — so elastic tugs at the first/last photo still feel alive.
      const normDrag = clamp(dragSpeed / 2.6, -1.6, 1.6);
      const combinedVel = Math.abs(normTravel) >= Math.abs(normDrag) ? normTravel : normDrag;
      const push = clamp(Math.max(Math.abs(combinedVel), Math.abs(dragX) * 0.45), 0, 1);

      // Quick to rise with the hand, slow to die away after it.
      energy += (push - energy) * (1 - Math.exp(-dt / (push > energy ? 0.065 : 0.55)));
      signedVel += (clamp(combinedVel, -1.25, 1.25) - signedVel) * (1 - Math.exp(-dt / (Math.abs(combinedVel) > Math.abs(signedVel) ? 0.065 : 0.32)));
      smoothDragX += (dragX - smoothDragX) * (1 - Math.exp(-dt / 0.08));
      smoothPullY += (pullY - smoothPullY) * (1 - Math.exp(-dt / 0.09));
      if (Math.abs(signedVel) > 0.05) {
        const wantDir = Math.sign(signedVel);
        swipeDir += (wantDir - swipeDir) * (1 - Math.exp(-dt / 0.09));
      }

      const spinSign = Math.abs(signedVel) > 0.01 ? Math.sign(signedVel) : Math.sign(travelSpeed);
      spin += spinSign * energy * look.motion.spin * dt;
      // Lateral Y-axis reflection sweep: negative angle sweeps speculars RIGHT -> LEFT
      // across the screen, matching the viewer moving rightward through the gallery.
      const sweepRate = -look.motion.sweep * (0.045 + signedVel * 0.95);
      lateralSweep += sweepRate * dt;
      flowing += ((dt * 2 * Math.PI) / (look.flow?.period ?? 1)) * (1 + look.motion.flow * energy);
      // Positive flowDrift shifts molten filaments RIGHT -> LEFT across the chrome as you move right.
      flowDrift += (0.14 + signedVel * 2.35) * dt;

      // Ingest discrete swipe / page-turn directional wave impulses.
      const impulse = o.pulse?.();
      if (impulse && impulse.id !== lastPulseId && look.wave) {
        lastPulseId = impulse.id;
        if (impulse.strength > 0.01) {
          const slot = waves[nextWaveSlot];
          nextWaveSlot ^= 1;
          slot.active = true;
          // Advancing rightward (impulse.dir > 0) sends the glare wave RIGHT -> LEFT (-1) across the viewport.
          slot.dir = impulse.dir < 0 ? 1 : -1;
          slot.age = 0;
          slot.initial = clamp(impulse.strength, 0.25, 1.0);
          swipeDir = -slot.dir;
        }
      }
    }
    before = shown;

    // Advance active directional wave curtains and sync both 3D material & post passes.
    let waveBoost = 0;
    let waveScreenDir = -1;
    const wv = look.wave;
    for (let i = 0; i < 2; i++) {
      const slot = waves[i];
      const matU = i === 0 ? material.uniforms.uWave0.value : material.uniforms.uWave1.value;
      const optU = optics ? (i === 0 ? optics.wave0 : optics.wave1) : null;
      const finU = chromeFinish ? (i === 0 ? chromeFinish.wave0 : chromeFinish.wave1) : null;
      if (wv && slot.active && !o.still) {
        slot.age += dt;
        const t = slot.age / wv.life;
        if (t >= 1) {
          slot.active = false;
          matU.set(0.5, -1, wv.width, 0);
          optU?.set(0.5, -1, wv.width, 0);
          finU?.set(0.5, -1, wv.width, 0);
        } else {
          // Smooth fast-start / graceful-glide horizontal sweep:
          // slot.dir = -1 sweeps RIGHT -> LEFT (1.18 -> -0.18, camera moving right);
          // slot.dir = +1 sweeps LEFT -> RIGHT (-0.18 -> 1.18, camera moving left).
          const travel = 1 - (1 - t) ** 1.85;
          const frontX = slot.dir > 0 ? -0.18 + 1.36 * travel : 1.18 - 1.36 * travel;
          const bandW = wv.width * (0.9 + 0.35 * travel);
          const strength = slot.initial * smoothstep(0, 0.14, t) * (1 - t) ** 1.15;
          if (strength >= waveBoost) {
            waveBoost = strength;
            waveScreenDir = slot.dir;
          }
          matU.set(frontX, slot.dir, bandW, strength);
          optU?.set(frontX, slot.dir, bandW, strength);
          finU?.set(frontX, slot.dir, bandW, strength);
        }
      } else {
        const w = wv?.width ?? 0.16;
        matU.set(0.5, -1, w, 0);
        optU?.set(0.5, -1, w, 0);
        finU?.set(0.5, -1, w, 0);
      }
    }

    const arrived = o.arrival ? Math.min(Math.max(o.arrival(), 0), 1) : 1;
    const band = o.flare?.();
    const flareStrength = band ? clamp(band[1], 0, 1) : 0;

    // Kinetic 3D orbit: positive yaw steps the viewpoint RIGHTWARD with forward
    // travel so protruding 3D chrome ridges carry true rightward parallax.
    if (!o.still && (look.kinetic.yaw || look.kinetic.roll || look.kinetic.pitch || look.kinetic.dragYaw)) {
      const maxYaw = (look.kinetic.yaw + look.kinetic.dragYaw * 0.5) * DEG;
      const maxRoll = look.kinetic.roll * 1.15 * DEG;
      kineticPose.yaw = clamp(signedVel * look.kinetic.yaw * DEG + smoothDragX * look.kinetic.dragYaw * DEG, -maxYaw, maxYaw);
      kineticPose.roll = clamp(-signedVel * look.kinetic.roll * DEG - smoothDragX * look.kinetic.roll * 0.3 * DEG, -maxRoll, maxRoll);
      kineticPose.pitch = smoothPullY * look.kinetic.pitch * DEG;
    } else {
      kineticPose.yaw = 0;
      kineticPose.pitch = 0;
      kineticPose.roll = 0;
    }
    const kineticBack =
      (1 + look.arrival * (1 - arrived)) *
      (1 - look.kinetic.zoom * clamp(energy + waveBoost * 0.25, 0, 1) + smoothPullY * 0.08);

    lights(rig.pose(camera, shown, aspect, kineticBack, kineticPose), sway + spin, lateralSweep);
    material.uniforms.uEye.value.copy(camera.position);
    const totalEnergy = clamp(energy + waveBoost * 0.35, 0, 1);
    const pullFade = 1 - smoothPullY * 0.35;
    material.uniforms.uFrame.value.w = look.exposure * (1 + look.motion.lift * totalEnergy) * pullFade;
    if (look.flow) {
      material.uniforms.uFlow.value.x = flowing;
      material.uniforms.uFlow.value.y = look.flow.strength * (1 + 0.42 * look.motion.flow * totalEnergy);
    }
    material.uniforms.uSwipe.value.set(totalEnergy, signedVel, swipeDir, flowDrift);
    material.uniforms.uIridescence.value = look.iridescence.base + look.iridescence.surge * totalEnergy;
    material.uniforms.uFlare.value.x = band ? band[0] : 0.5;
    material.uniforms.uFlare.value.y = flareStrength;

    bloom.intensity = look.bloom.intensity * (1 + look.motion.glow * clamp(energy + waveBoost * 0.3 + flareStrength * 0.16, 0, 1.15)) * pullFade;
    if (optics && look.optics) {
      const swipePrism = signedVel * look.optics.prismSwipe + smoothDragX * look.optics.prismSwipe * 0.28;
      optics.prism.set(
        look.optics.prismBase * (1 + 0.5 * totalEnergy),
        swipePrism,
        look.optics.prismFrom,
        look.wave?.prism ?? 0,
      );
      const streakAmt = look.optics.streakBase + look.optics.streakSurge * clamp(energy + flareStrength * 0.35 + waveBoost * 0.4, 0, 1.1);
      const streakSpan = look.optics.streakSpan + look.optics.streakSwipeSpan * clamp(Math.abs(signedVel) + waveBoost * 0.45, 0, 1);
      // Wake bias follows on-screen scenery travel: moving right (+signedVel) sweeps
      // chrome & glare RIGHT -> LEFT (negative bias), leaving a sleek wake trailing to the right.
      const wakeBias = clamp(-0.22 - signedVel * 0.78 + waveBoost * waveScreenDir * 0.35, -1, 1);
      optics.streak.set(streakAmt * pullFade, look.optics.streakThreshold, streakSpan, wakeBias);
    }
    if (chromeFinish) {
      chromeFinish.energy = clamp(totalEnergy, 0, 1);
    }

    const start = performance.now();
    composer.render(dt);
    cpu.push(performance.now() - start);
    if (lastDrawn) interval.push(now - lastDrawn);
    lastDrawn = now;
    if (cpu.length > 600) cpu.splice(0, cpu.length - 600);
    if (interval.length > 600) interval.splice(0, interval.length - 600);
    frames += 1;
    if (!o.still && frames % WINDOW === 0) judge();
  };

  const start = () => {
    if (raf || !live || !inView || parked || document.hidden || disposed) return;
    last = performance.now();
    lastDrawn = 0;
    settling = true;
    raf = requestAnimationFrame(frame);
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };

  const watcher = new IntersectionObserver((entries) => {
    inView = entries[entries.length - 1].isIntersecting;
    if (inView) start();
    else stop();
  });
  watcher.observe(host);
  const sizer = new ResizeObserver(() => resize());
  sizer.observe(host);
  const onVisibility = () => (document.hidden ? stop() : start());
  document.addEventListener("visibilitychange", onVisibility);
  const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const onPointer = (event: PointerEvent) => {
    if (event.pointerType === "mouse") pointer = event.clientX / window.innerWidth - 0.5;
  };
  if (fine && !o.still) window.addEventListener("pointermove", onPointer, { passive: true });

  const onContextLost = (event: Event) => {
    event.preventDefault();
    if (disposed) return;
    live = false;
    stop();
    o.onLost(false);
  };
  const onContextRestored = () => {
    if (!disposed) o.onLost(true);
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  // ---------------------------------------------------------------- load
  const load = async () => {
    resize(true);
    const [mesh, light] = await Promise.all([
      fetchMesh(manifest.base + manifest.mesh.file, abort.signal),
      fetchBitmap(manifest.base + manifest.dome.file, abort.signal),
      surfaceFor(view.width && view.height ? view.width / view.height : 1),
    ]);
    if (disposed) {
      light.close();
      return;
    }
    dome = unpacker.dome(light, manifest.dome.peak, DOME_SIZE);
    material.uniforms.uDome.value = dome.texture;
    light.close();

    geometry.setAttribute("aPixel", new BufferAttribute(mesh.pixels, 4));
    geometry.setAttribute("aNormal", new BufferAttribute(mesh.normals, 4, true));
    geometry.setIndex(new BufferAttribute(mesh.index, 1));
    // No `position` for three.js to measure: the relief is always in view.
    geometry.boundingSphere = new Sphere(new Vector3(0, 0, -manifest.canvas.zn), 1);
    const relief = new Mesh(geometry, material);
    relief.frustumCulled = false;
    scene.add(relief);

    // Compile for the buffer the relief is really drawn into, without blocking.
    renderer.setRenderTarget(composer.inputBuffer);
    await renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(null);
    if (disposed) return;

    resize(true);
    const aspect = view.width / view.height;
    const reach = rig.reach(aspect);
    lights(rig.pose(camera, Math.min(Math.max(o.progress(reach), 0), reach), aspect), 0);
    material.uniforms.uEye.value.copy(camera.position);
    // One frame, even if nobody is to see it yet: it is what makes the GPU
    // finish its own preparations.
    composer.render(0);
    if (parked) {
      composer.setSize(2, 2, false);
      view.width = 0;
    }
    live = true;
    o.onLive();
    start();
  };
  load().catch((error: unknown) => {
    if (disposed || (error instanceof DOMException && error.name === "AbortError")) return;
    console.warn("chrome stage:", error);
    o.onLost(false);
  });

  return {
    pause() {
      if (parked || disposed) return;
      parked = true;
      stop();
      // The drawing buffers are most of what a stage holds; they come back
      // with the next `resize`.
      composer.setSize(2, 2, false);
      view.width = 0;
    },
    resume() {
      if (!parked || disposed) return;
      parked = false;
      // Whoever resumes it has just put it on screen; the observer will say
      // so too, a frame or two later.
      inView = true;
      before = -1;
      shown = -1;
      energy = 0;
      signedVel = 0;
      smoothDragX = 0;
      smoothPullY = 0;
      lastDragX = 0;
      hasLastDrag = false;
      waves[0].active = false;
      waves[1].active = false;
      lastPulseId = 0;
      resize();
      start();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abort.abort();
      stop();
      watcher.disconnect();
      sizer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointermove", onPointer);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      composer.dispose();
      geometry.dispose();
      material.uniforms.uTone.value.dispose();
      material.dispose();
      surface?.target.dispose();
      dome?.dispose();
      unpacker.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
    stats: () =>
      live
        ? {
            level,
            ratio: view.ratio,
            width: buffer.x,
            height: buffer.y,
            frames,
            cpu: { median: percentile(cpu, 0.5), p95: percentile(cpu, 0.95) },
            interval: { median: percentile(interval, 0.5), p95: percentile(interval, 0.95) },
          }
        : null,
  };
}
