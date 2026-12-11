import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import { Uniform, Vector2, Vector4 } from "three";

/**
 * Custom post-processing passes for the mobile 3D chrome lattice.
 *
 * Both effects fuse inside a single `EffectPass` alongside `BloomEffect`:
 *
 *   1. `ChromeOpticsEffect` (`EffectAttribute.CONVOLUTION`) — sorted first by
 *      `EffectPass`. Applies a subtle horizontal refractive shimmer along the
 *      directional swipe wave front, restrained Valentine-palette spectral
 *      prism dispersion (indigo-violet ↔ rose-lilac, 100% neutral at rest),
 *      and horizontal anamorphic specular glints with a gentle trailing wake
 *      that reinforces lateral motion.
 *   2. `BloomEffect` (`EffectAttribute.NONE`) — mipmap halation bloom.
 *   3. `ChromeFinishEffect` (`EffectAttribute.NONE`) — sorted last. Deepens
 *      obsidian valleys, tints the outer bloom with the site's molten
 *      indigo-violet & lilac aura, dodges the directional wave crest onto lit
 *      metal only, frames corners with a soft portrait vignette, layers fine
 *      luminance-weighted film grain, and preserves premultiplied `LightAlpha`.
 */

const OPTICS_FRAGMENT = /* glsl */ `
uniform vec4 uPrism;   // x: radial base, y: signed swipe X shift, z: radial start, w: wave crest prism
uniform vec4 uStreak;  // x: intensity, y: threshold, z: horizontal spread px, w: signed directional wake bias (-1..1)
uniform float uWarp;   // subtle horizontal refractive wave amplitude
uniform vec4 uWave0;   // x: wave front X (UV), y: direction (+1 right, -1 left), z: band width, w: strength
uniform vec4 uWave1;

void evalWave(const in vec2 uv, const in vec4 w, out float env, out float slope, out float dir) {
  env = 0.0;
  slope = 0.0;
  dir = w.y;
  if (w.w <= 0.001) return;
  float slantedX = uv.x - (uv.y - 0.5) * 0.16 * w.y;
  float s = ((slantedX - w.x) * w.y) / max(w.z, 0.001);
  // Asymmetric profile: crisp leading edge (s > 0), longer silky trailing wake (s < 0).
  float shape = s < 0.0 ? 0.65 : 1.45;
  env = exp(-s * s * shape) * w.w;
  slope = sin(clamp(s, -2.4, 2.4) * 2.1) * env;
}

vec3 streakSample(const in vec2 uv, const in float threshold) {
  vec3 c = texture2D(inputBuffer, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float mask = smoothstep(threshold, 1.0, luma);
  return c * (mask * mask);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  // Directional horizontal liquid-glass wave shimmer.
  float e0, s0, d0;
  float e1, s1, d1;
  evalWave(uv, uWave0, e0, s0, d0);
  evalWave(uv, uWave1, e1, s1, d1);
  float warpX = (s0 * d0 + s1 * d1) * uWarp;
  bool warped = abs(warpX) > 1e-6;
  vec2 sampleUv = warped ? clamp(uv + vec2(warpX, 0.0), vec2(0.001), vec2(0.999)) : uv;
  vec4 centre = warped ? texture2D(inputBuffer, sampleUv) : inputColor;

  // Restrained radial edge prism + signed horizontal swipe dispersion + wave crest split.
  vec2 fromCentre = sampleUv - vec2(0.5);
  float edge = max(length(fromCentre) * 2.0 - uPrism.z, 0.0);
  vec2 radialShift = fromCentre * (edge * uPrism.x);
  vec2 swipeShift = vec2(uPrism.y, 0.0);
  vec2 waveShift = vec2((e0 * d0 + e1 * d1) * uPrism.w, 0.0);

  vec2 caShift = radialShift + swipeShift + waveShift;

  vec3 col = centre.rgb;
  float alpha = centre.a;

  if (dot(caShift, caShift) > 1e-10) {
    vec4 pos = texture2D(inputBuffer, clamp(sampleUv + caShift, vec2(0.001), vec2(0.999)));
    vec4 neg = texture2D(inputBuffer, clamp(sampleUv - caShift, vec2(0.001), vec2(0.999)));
    // Spectral split tuned to Valentine Tattoo's palette:
    //   +shift -> rose-lilac (#ffb1fd family)
    //   centre -> razor-sharp platinum core
    //   -shift -> electric indigo-violet (#5227FF family)
    // Weights sum to 1.0 per channel so stationary neutral chrome stays pure.
    col.r = 0.72 * pos.r + 0.10 * centre.r + 0.18 * neg.r;
    col.g = 0.12 * pos.g + 0.80 * centre.g + 0.08 * neg.g;
    col.b = 0.42 * pos.b + 0.04 * centre.b + 0.54 * neg.b;
    alpha = max(alpha, max(pos.a, neg.a));
  }

  // Horizontal anamorphic specular glints with subtle directional trailing wake.
  if (uStreak.x > 0.001) {
    float stepX = texelSize.x * uStreak.z * 0.22;
    float thr = uStreak.y;
    // Asymmetric wake opposite to on-screen motion direction (uStreak.w):
    // when highlights rush RIGHT -> LEFT (w < 0, camera moving right), pixels to
    // the right of a highlight look left (-stepX) to draw a sleek trailing wake.
    float posScale = 1.0 + 0.45 * max(uStreak.w, 0.0) - 0.25 * max(-uStreak.w, 0.0);
    float negScale = 1.0 + 0.45 * max(-uStreak.w, 0.0) - 0.25 * max(uStreak.w, 0.0);
    vec3 s1 = streakSample(sampleUv + vec2(stepX * posScale, 0.0), thr) + streakSample(sampleUv - vec2(stepX * negScale, 0.0), thr);
    vec3 s2 = streakSample(sampleUv + vec2(stepX * 2.3 * posScale, 0.0), thr) + streakSample(sampleUv - vec2(stepX * 2.3 * negScale, 0.0), thr);
    vec3 s3 = streakSample(sampleUv + vec2(stepX * 4.4 * posScale, 0.0), thr) + streakSample(sampleUv - vec2(stepX * 4.4 * negScale, 0.0), thr);

    vec3 innerTint = vec3(0.96, 0.93, 1.0);
    vec3 outerTint = vec3(0.76, 0.56, 1.0);
    vec3 streak = s1 * (0.28 * innerTint) + s2 * (0.16 * mix(innerTint, outerTint, 0.55)) + s3 * (0.08 * outerTint);
    col += streak * uStreak.x;
    alpha = max(alpha, max(streak.r, max(streak.g, streak.b)) * uStreak.x);
  }

  outputColor = vec4(col, alpha);
}
`;

export class ChromeOpticsEffect extends Effect {
  readonly prism = new Vector4(0, 0, 0.25, 0);
  readonly streak = new Vector4(0, 0.62, 14, 0);
  readonly wave0 = new Vector4(0.5, 1, 0.16, 0);
  readonly wave1 = new Vector4(0.5, 1, 0.16, 0);

  constructor() {
    const prism = new Vector4(0, 0, 0.25, 0);
    const streak = new Vector4(0, 0.62, 14, 0);
    const wave0 = new Vector4(0.5, 1, 0.16, 0);
    const wave1 = new Vector4(0.5, 1, 0.16, 0);

    super("ChromeOpticsEffect", OPTICS_FRAGMENT, {
      blendFunction: BlendFunction.SET,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, Uniform<unknown>>([
        ["uPrism", new Uniform(prism)],
        ["uStreak", new Uniform(streak)],
        ["uWarp", new Uniform(0)],
        ["uWave0", new Uniform(wave0)],
        ["uWave1", new Uniform(wave1)],
      ]),
    });

    this.prism = prism;
    this.streak = streak;
    this.wave0 = wave0;
    this.wave1 = wave1;
  }

  set warp(value: number) {
    (this.uniforms.get("uWarp") as Uniform<number>).value = value;
  }
}

const FINISH_FRAGMENT = /* glsl */ `
uniform vec4 uGrade;    // x: obsidian shadow crush, y: violet outer halo, z: lilac mid lift, w: specular peak boost
uniform vec2 uVignette; // x: corner strength, y: start radius
uniform float uGrain;   // organic luminance-weighted film grain
uniform float uEnergy;  // live swipe energy (0..1)
uniform float uLightOnly;
uniform vec4 uWave0;
uniform vec4 uWave1;

float filmNoise(const in vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

vec3 postWaveHalo(const in vec2 uv, const in vec4 w, const in float luma) {
  if (w.w <= 0.001) return vec3(0.0);
  float slantedX = uv.x - (uv.y - 0.5) * 0.16 * w.y;
  float s = ((slantedX - w.x) * w.y) / max(w.z, 0.001);
  float shape = s < 0.0 ? 0.62 : 1.4;
  float env = exp(-s * s * shape) * w.w;
  // Crisp indigo-violet leading edge, platinum crest, soft lilac-rose trailing wake.
  vec3 edge = s >= 0.0 ? vec3(0.42, 0.26, 1.0) : vec3(0.94, 0.52, 0.90);
  vec3 tint = mix(vec3(1.0, 0.96, 1.0), edge, smoothstep(0.14, 1.1, abs(s)));
  // Colour-dodge discipline: illuminates metal & bloom only, pure black stays black.
  return tint * (env * smoothstep(0.02, 0.30, luma) * 0.26);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 col = max(inputColor.rgb, vec3(0.0));
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));

  // 1. Obsidian shadow discipline: sink muddy dark-grey interiors toward pure #050505
  //    while leaving crisp bright edges and bloom highlights intact.
  if (uGrade.x > 0.001) {
    float darkWeight = 1.0 - smoothstep(0.02, 0.42, luma);
    vec3 crushed = pow(max(col, vec3(1e-5)), vec3(1.0 + uGrade.x));
    col = mix(col, crushed, darkWeight);
    luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  }

  // 2. Site-coherent molten split-tone:
  //    - outer bloom skirts glow electric indigo-violet (matching the landing page's webs)
  //    - mid-highlights carry pearlescent lilac ember (subtly richer during swipe)
  //    - hottest specular cores stay pure platinum-white
  float outerSkirt = smoothstep(0.012, 0.16, luma) * (1.0 - smoothstep(0.18, 0.56, luma));
  float midGlow = smoothstep(0.16, 0.46, luma) * (1.0 - smoothstep(0.56, 0.92, luma));
  float hotCore = smoothstep(0.68, 1.0, luma);

  vec3 violetAura = vec3(0.38, 0.22, 1.0);
  vec3 lilacEmber = mix(vec3(0.84, 0.66, 1.0), vec3(0.98, 0.72, 0.98), clamp(uEnergy * 0.75, 0.0, 1.0));
  col += violetAura * (outerSkirt * luma * (uGrade.y + 0.14 * uEnergy));
  col += lilacEmber * (midGlow * luma * (uGrade.z + 0.16 * uEnergy));
  col += vec3(0.99, 0.98, 1.0) * (hotCore * luma * uGrade.w);

  // 3. Post-bloom directional wave halo dodge on lit metal.
  col += postWaveHalo(uv, uWave0, luma) + postWaveHalo(uv, uWave1, luma);

  // 4. Gentle filmic highlight shoulder so swipe peaks remain silky.
  vec3 over = max(col - vec3(0.84), vec3(0.0));
  col = min(col, vec3(0.84)) + over / (vec3(1.0) + over * 1.25);

  // 5. Soft portrait framing vignette (scaled onto alpha too so transparent edges stay clean).
  float vig = 1.0;
  if (uVignette.x > 0.001) {
    vec2 centered = (uv - vec2(0.5)) * vec2(1.15, 1.0);
    float d = length(centered) * 2.0;
    vig = 1.0 - uVignette.x * smoothstep(uVignette.y, 1.55, d);
    col *= vig;
  }

  // 6. Luminance-weighted organic film grain matching globals.css (.grain).
  if (uGrain > 0.001) {
    float g = (filmNoise(gl_FragCoord.xy + vec2(fract(time * 23.7) * 173.0, fract(time * 17.3) * 97.0)) - 0.5) * 2.0;
    float litMask = smoothstep(0.015, 0.22, dot(col, vec3(0.2126, 0.7152, 0.0722)));
    col += vec3(g * uGrain * litMask);
  }

  col = clamp(col, 0.0, 1.0);
  float peakAlpha = max(col.r, max(col.g, col.b));
  float alpha = mix(1.0, clamp(max(inputColor.a * vig, peakAlpha), 0.0, 1.0), uLightOnly);
  outputColor = vec4(col, alpha);
}
`;

export class ChromeFinishEffect extends Effect {
  readonly grade = new Vector4(0, 0, 0, 0);
  readonly vignette = new Vector2(0, 0.6);
  readonly wave0 = new Vector4(0.5, 1, 0.16, 0);
  readonly wave1 = new Vector4(0.5, 1, 0.16, 0);

  constructor(lightOnly: boolean) {
    const grade = new Vector4(0, 0, 0, 0);
    const vignette = new Vector2(0, 0.6);
    const wave0 = new Vector4(0.5, 1, 0.16, 0);
    const wave1 = new Vector4(0.5, 1, 0.16, 0);

    super("ChromeFinishEffect", FINISH_FRAGMENT, {
      blendFunction: BlendFunction.SET,
      uniforms: new Map<string, Uniform<unknown>>([
        ["uGrade", new Uniform(grade)],
        ["uVignette", new Uniform(vignette)],
        ["uGrain", new Uniform(0)],
        ["uEnergy", new Uniform(0)],
        ["uLightOnly", new Uniform(lightOnly ? 1 : 0)],
        ["uWave0", new Uniform(wave0)],
        ["uWave1", new Uniform(wave1)],
      ]),
    });

    this.grade = grade;
    this.vignette = vignette;
    this.wave0 = wave0;
    this.wave1 = wave1;
  }

  set grain(value: number) {
    (this.uniforms.get("uGrain") as Uniform<number>).value = value;
  }

  set energy(value: number) {
    (this.uniforms.get("uEnergy") as Uniform<number>).value = value;
  }
}
