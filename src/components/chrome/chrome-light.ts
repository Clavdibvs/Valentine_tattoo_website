import { Mesh, Program, Renderer, Texture, Triangle } from "ogl";

/**
 * The live light on the hero lettering.
 *
 * The wordmark is the artist's chrome lettering, a flat image, and it stays
 * exactly that. This draws nothing but light over it. What makes the light
 * behave like light on an object rather than a bar sliding over a picture is
 * a second texture: the surface normals of the same lettering modelled as a
 * solid (see `scripts/bake-chrome.py`). Every stroke of it is chiselled — two
 * faces meeting on a ridge — so a lamp passing over it does what it does on
 * the real thing: it lands on the faces turned toward it, skips the ones
 * turned away, and jumps the ridge.
 *
 * ## The lamps
 *
 * A mirror facing the viewer shows whatever sits in the direction of its
 * slope, so the scene is laid out in slope space: `e = n.xy / n.z`, plus a
 * little of the pixel's own position (`spread`), which is what makes a
 * highlight travel across the lettering instead of lighting every like-facing
 * face at once. Two long lamps hang there, half a unit either side of a
 * centre `c`:
 *
 *   key    white, narrow, at c + 0.5
 *   lilac  the site's violet, wider and softer, at c − 0.5
 *
 * The faces of the lettering slope about 0.5 either way, so at the point of
 * the lettering under `c` the right-hand face of each stroke holds the key
 * and the left-hand face the lilac: one band of two-tone chrome, and it is
 * that band the page moves.
 *
 * ## What moves it
 *
 *   scroll   the band is tied to the hero's own scroll: parked off the left
 *            edge at the top of the page, it crosses the lettering as the
 *            hero leaves. This is the phone's main input.
 *   touch    a finger (or the pointer, on a desktop) held on the hero takes
 *            the band and keeps it underneath.
 *   idle     left alone at the top of the page, a pass crosses every few
 *            seconds — the job the CSS glint did before.
 *   tilt     where the browser reports the device's orientation without
 *            asking, tilting nudges the band. It is never asked for: a
 *            permission prompt on a tattoo artist's home page is not worth
 *            a highlight.
 *
 * With the band parked the canvas is empty and the loop is stopped: the
 * lettering at rest is the artist's image, to the pixel, and costs no frames.
 *
 * ## Edges
 *
 * The light is cut by the wordmark's own alpha, never the model's, so its
 * edge is the artist's edge. And where the surface turns faster than a pixel
 * can follow (a ridge, a thin step) each lamp is widened by exactly that much
 * and dimmed to match: a mirror highlight sampled once a pixel otherwise
 * breaks into a row of dots along every diagonal.
 */

/** Everything worth tuning, in one place. */
export const LIGHT = {
  /** How much of a pixel's position enters its slope: the band's travel. */
  spread: 0.45,
  /** The lean of the lamps from vertical, in degrees (the glint's own 104°). */
  slant: 14,
  key: { width: 0.09, gain: 1, colour: [1, 1, 1] },
  lilac: { width: 0.13, gain: 0.72, colour: [0.8, 0.62, 1] },
  /** A wide, faint skirt round each lamp, as a fraction of its core. */
  skirt: { width: 0.34, gain: 0.15 },
  /**
   * How much the lilac replaces the metal under it rather than adding to it.
   * Added light on bright chrome only ever clips to white; this is what lets
   * a violet reflection read as violet there.
   */
  veil: 0.5,
  /** Light on the darkest painted metal, relative to the brightest. */
  floor: 0.4,
  /** Where the band waits, and where a pass ends: both clear of the lettering. */
  rest: -1.95,
  exit: 2.05,
  /**
   * How near either of those the light starts to fail, so that it is fully
   * out — not nearly — by the time the band is parked.
   */
  fade: 0.35,
  /**
   * The share of the hero's height over which scrolling carries the band
   * across. The copy lifts away and dims as the hero leaves, so the crossing
   * is over well before the lettering is.
   */
  scrollSpan: 0.42,
  /** Seconds between idle passes, and how long one takes. */
  idleEvery: 7.5,
  idleFor: 3.1,
  /** Seconds a released touch keeps the band before it leaves. */
  linger: 0.9,
  /** Device tilt, in degrees, that moves the band by `tiltReach`. */
  tiltRange: 28,
  tiltReach: 0.95,
} as const;

const vertex = /* glsl */ `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uNormals;
uniform sampler2D uMark;
uniform vec2 uSize;        // the normal texture, in texels
uniform vec2 uResolution;  // the canvas, in device pixels
uniform float uAspect;     // the lettering's width over its height
uniform vec2 uLamp;        // the band's centre in slope space
uniform float uEnergy;

const float SPREAD = ${LIGHT.spread.toFixed(4)};
const float SLANT = ${((LIGHT.slant * Math.PI) / 180).toFixed(5)};
const float KEY_W = ${LIGHT.key.width.toFixed(4)};
const float KEY_GAIN = ${LIGHT.key.gain.toFixed(4)};
const vec3 KEY_COLOUR = vec3(${LIGHT.key.colour.map((v) => v.toFixed(3)).join(", ")});
const float LILAC_W = ${LIGHT.lilac.width.toFixed(4)};
const float LILAC_GAIN = ${LIGHT.lilac.gain.toFixed(4)};
const vec3 LILAC_COLOUR = vec3(${LIGHT.lilac.colour.map((v) => v.toFixed(3)).join(", ")});
const float SKIRT_W = ${LIGHT.skirt.width.toFixed(4)};
const float SKIRT_GAIN = ${LIGHT.skirt.gain.toFixed(4)};
const float VEIL = ${LIGHT.veil.toFixed(4)};
const float FLOOR = ${LIGHT.floor.toFixed(4)};

out vec4 fragColor;

// x and y of the normal at 12 bits each: R and G carry the high bytes, B the
// two low nibbles. The texture is unfiltered — a filtered B would be noise.
vec2 unpack(ivec2 texel) {
  texel = clamp(texel, ivec2(0), ivec2(uSize) - 1);
  vec3 bytes = floor(texelFetch(uNormals, texel, 0).rgb * 255.0 + 0.5);
  float lowX = floor(bytes.b / 16.0);
  float lowY = bytes.b - lowX * 16.0;
  return vec2(bytes.r * 16.0 + lowX, bytes.g * 16.0 + lowY) / 4095.0 * 2.0 - 1.0;
}

// The four neighbours, unpacked and then blended.
vec2 normalAt(vec2 uv) {
  vec2 at = uv * uSize - 0.5;
  vec2 corner = floor(at);
  vec2 f = at - corner;
  ivec2 texel = ivec2(corner);
  return mix(
    mix(unpack(texel), unpack(texel + ivec2(1, 0)), f.x),
    mix(unpack(texel + ivec2(0, 1)), unpack(texel + ivec2(1, 1)), f.x),
    f.y
  );
}

// One lamp: a soft-edged bar and its skirt, at distance d across it. 'turn' is
// how far the reflection moves over one pixel; the bar is widened by it and
// dimmed to match, so a ridge gets a soft share of the light, not a sparkle.
float lamp(float d, float width, float turn) {
  float wide = sqrt(width * width + turn * turn);
  float core = exp(-(d * d) / (wide * wide)) * (width / wide);
  float skirtWide = sqrt(SKIRT_W * SKIRT_W + turn * turn);
  float skirt = exp(-(d * d) / (skirtWide * skirtWide)) * (SKIRT_W / skirtWide);
  return core + skirt * SKIRT_GAIN;
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  // Image space: x right, y down, as both textures were uploaded.
  vec2 uv = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) / uResolution;

  vec4 mark = texture(uMark, uv);
  // The lettering proper. The wordmark carries a faint bloom round its
  // highlights; that is glow, not metal, and holds no reflection.
  float metal = smoothstep(0.3, 0.8, mark.a);
  if (metal <= 0.0) {
    fragColor = vec4(0.0);
    return;
  }

  vec2 n = normalAt(uv);
  float nz = sqrt(max(1.0 - dot(n, n), 0.0));
  // The faces slope 0.7 at most. Anything steeper is the edge of the solid
  // turning away, and is held there rather than sent off toward infinity.
  vec2 slope = n / max(nz, 0.25);
  slope *= min(1.0, 0.9 / max(length(slope), 1e-4));

  // The lettering spans -1..1 across; y is up, as the normals are.
  vec2 p = vec2(uv.x * 2.0 - 1.0, (1.0 - uv.y * 2.0) / uAspect);
  vec2 e = slope + SPREAD * p;

  vec2 across = vec2(cos(SLANT), -sin(SLANT));
  float along = dot(e - uLamp, across);
  float turn = length(vec2(dFdx(along), dFdy(along)));

  float key = lamp(along - 0.5, KEY_W, turn) * KEY_GAIN;
  float lilac = lamp(along + 0.5, LILAC_W, turn) * LILAC_GAIN;

  // The painting keeps its say: light lands harder on the metal the artist
  // painted bright than in her dark reflections.
  float tone = dot(mark.rgb / mark.a, vec3(0.2126, 0.7152, 0.0722));
  float weight = mix(FLOOR, 1.0, clamp(tone * 1.5, 0.0, 1.0));

  vec3 light = (KEY_COLOUR * key + LILAC_COLOUR * lilac) * weight;
  float veil = clamp(lilac * VEIL, 0.0, 0.6);

  // Premultiplied, drawn source-over: alpha takes that much of the metal
  // away, and whatever colour exceeds it is added on top.
  float cut = metal * uEnergy;
  vec3 lit = light * cut;
  // Half a step of noise against banding in the soft falloff — only where
  // there is light to band.
  float grain = (hash(gl_FragCoord.xy) - 0.5) / 255.0 * min(1.0, dot(lit, vec3(8.0)));
  fragColor = vec4(max(lit + grain, 0.0), veil * cut);
}
`;

export type ChromeLightOptions = {
  /** Sized to the lettering; the canvas is appended to it. */
  host: HTMLElement;
  /** The wordmark itself: its alpha is the light's edge. */
  mark: HTMLImageElement;
  /** The baked normals. */
  normals: string;
  /** The hero: its scroll carries the band, a touch on it takes it. */
  stage: HTMLElement;
  /** The first frame is on screen. */
  onLive: () => void;
  /** The context is gone; `restored` says whether it is worth mounting again. */
  onLost: (restored: boolean) => void;
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (t: number) => t * t * (3 - 2 * t);

/** The baked normals, decoded without colour management touching a bit of them. */
async function loadExact(url: string): Promise<ImageBitmap> {
  const blob = await (await fetch(url)).blob();
  try {
    return await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  } catch {
    return createImageBitmap(blob);
  }
}

/**
 * Mounts the light. Returns its teardown, which is safe to call at any point —
 * including before the textures have arrived.
 */
export function mountChromeLight({ host, mark, normals, stage, onLive, onLost }: ChromeLightOptions): () => void {
  let dead = false;
  let dispose = () => {};

  void (async () => {
    let renderer: Renderer;
    try {
      renderer = new Renderer({
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        dpr: 1,
      });
    } catch {
      return;
    }
    const gl = renderer.gl;
    // GLSL ES 3.00 and texelFetch: a WebGL1 context cannot run this.
    if (!gl || !renderer.isWebgl2) return;
    const canvas = gl.canvas as HTMLCanvasElement;
    const release = () => gl.getExtension("WEBGL_lose_context")?.loseContext();

    let bitmap: ImageBitmap;
    try {
      [bitmap] = await Promise.all([loadExact(normals), mark.decode().catch(() => undefined)]);
    } catch {
      release();
      return;
    }
    if (dead || !mark.naturalWidth) {
      bitmap.close();
      release();
      return;
    }

    gl.clearColor(0, 0, 0, 0);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);

    const normalTexture = new Texture(gl, {
      // ogl's types stop at elements; WebGL takes a bitmap just the same.
      image: bitmap as unknown as HTMLImageElement,
      generateMipmaps: false,
      minFilter: gl.NEAREST,
      magFilter: gl.NEAREST,
      wrapS: gl.CLAMP_TO_EDGE,
      wrapT: gl.CLAMP_TO_EDGE,
      flipY: false,
      premultiplyAlpha: false,
    });
    const markTexture = new Texture(gl, {
      image: mark,
      generateMipmaps: false,
      minFilter: gl.LINEAR,
      magFilter: gl.LINEAR,
      wrapS: gl.CLAMP_TO_EDGE,
      wrapT: gl.CLAMP_TO_EDGE,
      flipY: false,
      premultiplyAlpha: true,
    });

    const lamp = new Float32Array([LIGHT.rest, 0]);
    const resolution = new Float32Array([1, 1]);
    const program = new Program(gl, {
      vertex,
      fragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uNormals: { value: normalTexture },
        uMark: { value: markTexture },
        uSize: { value: new Float32Array([bitmap.width, bitmap.height]) },
        uResolution: { value: resolution },
        uAspect: { value: mark.naturalWidth / mark.naturalHeight },
        uLamp: { value: lamp },
        uEnergy: { value: 0 },
      },
    });
    // The page composites this canvas source-over; inside it there is one
    // draw and nothing to blend with.
    program.setBlendFunc(gl.ONE, gl.ZERO);
    const mesh = new Mesh(gl, { geometry: new Triangle(gl), program });

    canvas.setAttribute("aria-hidden", "true");
    host.appendChild(canvas);

    /* -------------------------------------------------------------- size */
    let dirty = true;
    const resize = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!width || !height) return;
      // One canvas pixel per device pixel up to 3x, and never more than about
      // a megapixel: past that the light is no sharper, only dearer.
      const dpr = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(1_100_000 / (width * height)));
      renderer.dpr = dpr;
      renderer.setSize(width, height);
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      resolution[0] = gl.drawingBufferWidth;
      resolution[1] = gl.drawingBufferHeight;
      dirty = true;
    };
    const sizes = new ResizeObserver(resize);
    sizes.observe(host);
    resize();

    /* ------------------------------------------------------------ inputs */
    // Scroll: 0 at the top of the page, 1 once the band has been carried off.
    let progress = 0;
    const readScroll = () => {
      const span = Math.max(1, stage.offsetHeight * LIGHT.scrollSpan);
      progress = clamp(window.scrollY / span, 0, 1);
    };
    readScroll();

    // Touch or pointer: where on the lettering, -1..1 across and up.
    let held: { x: number; y: number } | null = null;
    let releasedAt = -Infinity;
    const fine = window.matchMedia("(pointer: fine)").matches;
    const locate = (event: PointerEvent) => {
      const box = host.getBoundingClientRect();
      if (!box.width) return null;
      return {
        x: clamp(((event.clientX - box.left) / box.width) * 2 - 1, -1.5, 1.5),
        y: clamp(1 - ((event.clientY - box.top) / box.height) * 2, -2, 2),
      };
    };
    const now = () => performance.now() / 1000;
    const onDown = (event: PointerEvent) => {
      if (!event.isPrimary) return;
      held = locate(event);
      wake();
    };
    const onMove = (event: PointerEvent) => {
      if (!event.isPrimary) return;
      // A mouse has no "down": over the hero is enough.
      if (!held && !(fine && event.pointerType === "mouse")) return;
      held = locate(event);
      wake();
    };
    const onUp = (event: PointerEvent) => {
      if (!event.isPrimary || !held) return;
      held = null;
      releasedAt = now();
      wake();
    };
    stage.addEventListener("pointerdown", onDown, { passive: true });
    stage.addEventListener("pointermove", onMove, { passive: true });
    stage.addEventListener("pointerleave", onUp, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onUp, { passive: true });

    // Tilt, only where it arrives unasked. What counts is a change of angle:
    // the baseline follows the hand slowly, so however the phone is held,
    // held still is rest.
    let tilt = 0;
    let tiltBase: number | null = null;
    let tiltAt = 0;
    const asksFirst =
      typeof DeviceOrientationEvent !== "undefined" &&
      typeof (DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission === "function";
    const onTilt = (event: DeviceOrientationEvent) => {
      if (event.gamma == null) return;
      const t = now();
      const dt = tiltAt ? Math.min(0.25, t - tiltAt) : 0;
      tiltAt = t;
      tiltBase = tiltBase == null ? event.gamma : tiltBase + (event.gamma - tiltBase) * (1 - Math.exp(-dt / 3.5));
      const next = clamp((event.gamma - tiltBase) / LIGHT.tiltRange, -1, 1) * LIGHT.tiltReach;
      if (Math.abs(next - tilt) > 0.004) {
        tilt = next;
        wake();
      }
    };
    const tilts = !asksFirst && !fine && "ondeviceorientation" in window;
    if (tilts) window.addEventListener("deviceorientation", onTilt, { passive: true });

    /* -------------------------------------------------------------- loop */
    let raf = 0;
    let alarm = 0;
    let visible = true;
    let last = 0;
    let born = 0;
    let idleFrom = 0;
    let passFrom = -Infinity;
    let announced = false;
    let drawn = Number.NaN;
    let drawnLift = Number.NaN;
    let drawnEnergy = Number.NaN;

    const frame = (stamp: number) => {
      raf = 0;
      const t = stamp / 1000;
      const dt = last ? Math.min(0.05, t - last) : 0;
      last = t;
      if (!born) {
        born = t;
        // The first idle pass comes sooner than the rest: it is the hand-off.
        idleFrom = t - LIGHT.idleEvery + 1.4;
      }

      // Where the band should be.
      const parked = LIGHT.rest + progress * (LIGHT.exit - LIGHT.rest);
      let target = parked;
      let lift = 0;
      let rate = 5;
      const lingering = t - releasedAt < LIGHT.linger;

      if (held) {
        target = held.x * LIGHT.spread;
        lift = held.y * 0.12;
        rate = 9;
        idleFrom = t;
        passFrom = -Infinity;
      } else if (lingering) {
        target = lamp[0];
        lift = lamp[1];
        idleFrom = t;
      } else if (progress > 0.02) {
        // Scrolling owns the band from here; no idle pass on top of it.
        rate = 14;
        idleFrom = t;
        passFrom = -Infinity;
      } else {
        if (passFrom < 0 && t - idleFrom > LIGHT.idleEvery) passFrom = t;
        if (passFrom >= 0) {
          const along = (t - passFrom) / LIGHT.idleFor;
          if (along >= 1) {
            passFrom = -Infinity;
            idleFrom = t;
            // Arrived at the far side: come back round unseen.
            lamp[0] = LIGHT.rest;
          } else {
            target = LIGHT.rest + smooth(along) * (LIGHT.exit - LIGHT.rest);
            rate = 30;
          }
        }
      }
      target += tilt;

      const ease = 1 - Math.exp(-dt * rate);
      lamp[0] += (target - lamp[0]) * ease;
      lamp[1] += (lift - lamp[1]) * ease;

      // Fades in once at the start, and out toward either parking place.
      const arriving = smooth(clamp((t - born) / 0.8, 0, 1));
      const inside =
        smooth(clamp((lamp[0] - LIGHT.rest) / LIGHT.fade, 0, 1)) *
        smooth(clamp((LIGHT.exit - lamp[0]) / LIGHT.fade, 0, 1));
      const energy = arriving * inside;
      program.uniforms.uEnergy.value = energy;

      // With no light there is one frame to draw — the empty one — and then
      // nothing until there is light again.
      const moved =
        dirty ||
        energy !== drawnEnergy ||
        (energy > 0 && (Math.abs(lamp[0] - drawn) > 0.0006 || Math.abs(lamp[1] - drawnLift) > 0.0006));
      if (moved) {
        renderer.render({ scene: mesh });
        drawn = lamp[0];
        drawnLift = lamp[1];
        drawnEnergy = energy;
        dirty = false;
        if (!announced) {
          announced = true;
          onLive();
        }
      }

      // Keep ticking only while something is in motion. At rest the loop
      // stops outright; an input wakes it, and so does the clock when the next
      // idle pass falls due.
      const settled = Math.abs(target - lamp[0]) < 0.0008 && Math.abs(lift - lamp[1]) < 0.0008 && arriving >= 1;
      if (!visible) return;
      if (!settled || lingering || passFrom >= 0) raf = requestAnimationFrame(frame);
      else if (!held && progress <= 0.02) {
        alarm = window.setTimeout(wake, Math.max(0, idleFrom + LIGHT.idleEvery - t) * 1000 + 16);
      }
    };
    const sleep = () => {
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(alarm);
      raf = 0;
      alarm = 0;
    };
    function wake() {
      window.clearTimeout(alarm);
      alarm = 0;
      if (!raf && visible && !document.hidden) {
        last = 0;
        raf = requestAnimationFrame(frame);
      }
    }

    const onScroll = () => {
      readScroll();
      wake();
    };
    window.addEventListener("scroll", onScroll, { passive: true });

    const watcher = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting;
        if (visible) wake();
        else sleep();
      },
      { rootMargin: "80px" },
    );
    watcher.observe(host);
    const onVisibility = () => {
      if (document.hidden) sleep();
      else wake();
    };
    document.addEventListener("visibilitychange", onVisibility);

    /* ------------------------------------------------------ context loss */
    const onContextLost = (event: Event) => {
      event.preventDefault();
      sleep();
      visible = false;
      onLost(false);
    };
    const onContextRestored = () => onLost(true);
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    dispose = () => {
      sleep();
      sizes.disconnect();
      watcher.disconnect();
      stage.removeEventListener("pointerdown", onDown);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerleave", onUp);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("scroll", onScroll);
      if (tilts) window.removeEventListener("deviceorientation", onTilt);
      document.removeEventListener("visibilitychange", onVisibility);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      canvas.remove();
      bitmap.close();
      release();
    };
    if (dead) dispose();
    else wake();
  })();

  return () => {
    dead = true;
    dispose();
  };
}
