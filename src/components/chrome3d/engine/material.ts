import {
  DataTexture,
  DoubleSide,
  GLSL3,
  LinearFilter,
  Matrix3,
  NoColorSpace,
  RawShaderMaterial,
  RedFormat,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type CubeTexture,
  type Texture,
} from "three";

import type { ReliefManifest } from "./types";

/**
 * The chrome of the clips, in one material.
 *
 * Chrome has no colour of its own: every pixel is the light dome, seen in a
 * mirror whose tilt is the surface normal. So the whole look is three things
 * done precisely — the normal, the mirror, and the tones — and nothing else.
 *
 * The normal comes from the map of the full model (the mesh under it is a
 * light stand-in for the shape), read with a cubic filter: bilinear would bend
 * the normal in straight segments from texel to texel, and a mirror shows
 * every kink. Walls, which the map cannot see, carry their own.
 *
 * The mirror meets the dome where the clip's did: the dome is a sphere 1.2 m
 * across the model, not a sky at infinity, so the reflected ray is followed to
 * the sphere before the image is looked up.
 *
 * The tones are the clip's: its exposure, its contrast and Blender's view
 * transform, baked into a table by the exporter. The material writes display
 * values, so the edge of the metal is antialiased in the tones the eye sees
 * (resolved in linear light, a white edge on black keeps its stair-steps).
 *
 * On the page the metal has to be the page's metal, and three more things make
 * it so (`StageLook` in `stage.ts` sets them): a second light, the site's
 * lilac, reflected from the same dome turned another way — the two-tone chrome
 * of the lettering; a tint that leans the dark tones toward the cool violet
 * the backdrop's ornaments are drawn in; and an output that is light alone,
 * transparent wherever the metal is dark, so the relief sits in the backdrop
 * the way its plates do instead of standing on a black box of its own.
 */

const VERTEX = /* glsl */ `
precision highp float;

in vec4 aPixel;   // canvas x, y, depth on the exporter's grid; 1 on a wall
in vec4 aNormal;  // walls only

uniform mat4 projectionMatrix;
uniform mat4 viewMatrix;
uniform vec4 uOrigin;   // xyz: where the grid starts; w: its step
uniform vec4 uLens;     // reference camera: focal length, principal point, distance of the canvas plane
uniform vec4 uMapBox;   // the normal texture on the canvas: x, y, 1 / width, 1 / height

// Antialiasing shades a pixel once, at its centre, even when the triangle only
// covers a corner of it — and the centre may then lie well off the triangle.
// On a face seen nearly edge-on, "off the triangle" is far away in the map:
// the pixel would be shaded with a normal from somewhere else, and a fold
// would be a row of bright beads. The centroid qualifier keeps the point inside the part
// of the pixel that is really covered.
centroid out vec3 vWorld;
centroid out vec2 vMap;
// The same, uncorrected: what the screen-space derivatives are taken from.
out vec2 vMapPlain;
out vec3 vWallNormal;
out float vWall;

void main() {
  vec3 pixel = uOrigin.xyz + aPixel.xyz * uOrigin.w;
  // Out of the reference camera's image and into the world. The model's own
  // axes are a camera's (x right, y down, z forward); the scene's are y up and
  // z toward the viewer, the same frame turned half a turn about x.
  float z = uLens.w * (1.0 + pixel.z / uLens.x);
  vec3 world = vec3((pixel.x - uLens.y) * z / uLens.x, -(pixel.y - uLens.z) * z / uLens.x, -z);

  vWorld = world;
  // A model vertex sits on a pixel's centre.
  vMap = (pixel.xy - uMapBox.xy + 0.5) * uMapBox.zw;
  vMapPlain = vMap;
  vWall = aPixel.w;
  vWallNormal = vec3(aNormal.x, -aNormal.y, -aNormal.z);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
precision highp float;

uniform sampler2D uNormals;
uniform vec2 uNormalsSize;
uniform highp samplerCube uDome;
uniform mat3 uDomeTurn;     // world direction -> the dome's own axes
uniform vec3 uDomeShape;    // radius, radians a texel, width of the mirror's own blur in radians
uniform sampler2D uTone;
uniform float uTonePeak;
uniform vec3 uEye;
uniform vec3 uBase;
uniform vec4 uFrame;        // 1 / viewport in px, vignette, exposure
uniform float uShade;
uniform mat3 uAccentTurn;   // world direction -> the dome's axes, as the second light sees it
uniform vec3 uAccent;       // the second light's colour times its strength; zero: none
uniform vec2 uAccentBand;   // radiance at which it starts to show, and at which it is whole
uniform vec3 uGradeLow;     // what the darkest tones are multiplied by
uniform vec3 uGradeHigh;    // and the brightest
uniform vec2 uContrast;     // display values are scaled by x, then raised to y: above 1 the middle tones sink and the lights stay
uniform float uLightOnly;   // 1: alpha follows the light (premultiplied); 0: opaque
uniform vec4 uLine;         // the metal drawn in lines: rim exponent, rim strength, crease strength, how much of the mirror itself is left
uniform vec3 uFlow;         // light running along the strands: phase, strength, how much of it the body takes
uniform vec3 uFlowLow;      // its colour where it is faint
uniform vec3 uFlowHigh;     // and where it is full
uniform vec3 uFlare;        // a band of light across the picture: where (0-1), strength, half-width
uniform float uRim;         // px of the window's rim over which the relief goes out
uniform vec4 uSwipe;        // x: energy (0-1), y: signed velocity (-1..1), z: smoothed direction (-1..1), w: rightward molten flow drift
uniform vec4 uWave0;        // x: wave front X (UV), y: direction (+1 right, -1 left), z: band width, w: strength
uniform vec4 uWave1;        // second overlapping directional wave slot
uniform float uWaveRipple;  // subtle horizontal liquid-mercury normal ripple amplitude
uniform float uIridescence; // thin-film cyber-chrome Fresnel rim iridescence strength

centroid in vec3 vWorld;
centroid in vec2 vMap;
in vec2 vMapPlain;
in vec3 vWallNormal;
in float vWall;

out vec4 colour;

// A cubic B-spline through the map, in four bilinear taps: the normal and its
// first two derivatives are continuous across texels.
vec3 cubic(vec2 uv) {
  vec2 at = uv * uNormalsSize - 0.5;
  vec2 base = floor(at);
  vec2 f = at - base;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 p0 = (base - 0.5 + w1 / g0) / uNormalsSize;
  vec2 p1 = (base + 1.5 + w3 / g1) / uNormalsSize;
  return g0.y * (g0.x * textureLod(uNormals, vec2(p0.x, p0.y), 0.0).rgb + g1.x * textureLod(uNormals, vec2(p1.x, p0.y), 0.0).rgb)
       + g1.y * (g0.x * textureLod(uNormals, vec2(p0.x, p1.y), 0.0).rgb + g1.x * textureLod(uNormals, vec2(p1.x, p1.y), 0.0).rgb);
}

float tone(float radiance) {
  float at = sqrt(clamp(radiance / uTonePeak, 0.0, 1.0));
  return texture(uTone, vec2((at * 255.0 + 0.5) / 256.0, 0.5)).r;
}

float grain(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec3 view = normalize(vWorld - uEye);
  // Texels of the map to a pixel of the screen (derivatives are taken here,
  // before any branch).
  vec2 span = fwidth(vMapPlain * uNormalsSize);
  float texels = max(span.x, span.y);
  float shrink = log2(max(texels, 1.0));
  vec3 wallNormal = normalize(vWallNormal);
  float wallTurn = max(length(dFdx(wallNormal)), length(dFdy(wallNormal)));

  // The normal, and the angle it turns through across this one pixel — and
  // across one texel of the map, which is a fact of the surface, not of the view.
  vec3 normal;
  float turn;
  float crease = 0.0;
  if (vWall > 0.5) {
    normal = dot(wallNormal, view) > 0.0 ? -wallNormal : wallNormal;
    turn = wallTurn;
  } else {
    // Where the map is drawn smaller than it is, the mip chain is the right
    // filter; everywhere else — which is nearly everywhere — the cubic.
    vec3 texel = cubic(vMap);
    if (shrink > 0.0) texel = mix(texel, textureLod(uNormals, vMap, shrink).rgb, min(shrink * 2.0, 1.0));
    normal = normalize(vec3(texel.x, -texel.y, sqrt(max(1.0 - dot(texel.xy, texel.xy), 0.0004))));
    turn = texel.z * texels;
    crease = texel.z;
  }
  vec2 fragUv = gl_FragCoord.xy * uFrame.xy;

  // Directional liquid-chrome wave curtains sweeping horizontally across the relief:
  // subtly ripple the surface normal along X so studio reflections glide laterally.
  float rippleX = 0.0;
  float waveEnv0 = 0.0;
  float waveS0 = 0.0;
  if (uWave0.w > 0.001) {
    float sx = fragUv.x - (fragUv.y - 0.5) * 0.16 * uWave0.y;
    waveS0 = ((sx - uWave0.x) * uWave0.y) / max(uWave0.z, 0.001);
    float shape0 = waveS0 < 0.0 ? 0.65 : 1.45;
    waveEnv0 = exp(-waveS0 * waveS0 * shape0) * uWave0.w;
    rippleX += uWave0.y * sin(clamp(waveS0, -2.4, 2.4) * 2.1) * waveEnv0;
  }
  float waveEnv1 = 0.0;
  float waveS1 = 0.0;
  if (uWave1.w > 0.001) {
    float sx = fragUv.x - (fragUv.y - 0.5) * 0.16 * uWave1.y;
    waveS1 = ((sx - uWave1.x) * uWave1.y) / max(uWave1.z, 0.001);
    float shape1 = waveS1 < 0.0 ? 0.65 : 1.45;
    waveEnv1 = exp(-waveS1 * waveS1 * shape1) * uWave1.w;
    rippleX += uWave1.y * sin(clamp(waveS1, -2.4, 2.4) * 2.1) * waveEnv1;
  }
  if (uWaveRipple > 0.001 && abs(rippleX) > 1e-5) {
    normal = normalize(normal + vec3(rippleX * uWaveRipple, rippleX * uWaveRipple * 0.12, 0.0));
  }

  // The map was drawn for one camera. From another, a steep normal can end up
  // facing away from the eye: bring it back to grazing, or its mirror would
  // look into the metal.
  float facing = dot(normal, -view);
  if (facing < 0.03) normal = normalize(normal - view * (0.03 - facing));
  facing = max(dot(normal, -view), 0.0);

  // Follow the mirrored ray to the dome, a sphere about the origin.
  vec3 ray = reflect(view, normal);
  float along = dot(vWorld, ray);
  float reach = -along + sqrt(max(along * along - dot(vWorld, vWorld) + uDomeShape.x * uDomeShape.x, 0.0));
  vec3 toward = normalize(vWorld + ray * reach);
  vec3 seen = uDomeTurn * toward;

  // How much of the dome one pixel takes in: a mirror that turns by an angle
  // sweeps its reflection through twice that. Where the normal turns faster
  // than the pixels can follow — creases, the rolled edge — this is what keeps
  // the highlight from breaking into beads and crawling: the dome is read as
  // blurred as the pixel is wide. The turn comes from the map itself (stored
  // beside the normal), not from differences between neighbouring pixels,
  // which are only known in blocks of four and would show as blocks.
  float lod = log2(max(length(vec2(2.0 * turn, uDomeShape.z)) / uDomeShape.y, 1.0));
  float light = textureLod(uDome, seen, lod).r;
  // The second light is the same dome, turned its own way and coloured: only
  // its lamps show, as ribbons that cross the white ones. A level softer,
  // which is how a coloured gel reads.
  float other = textureLod(uDome, uAccentTurn * toward, lod + 1.0).r;
  vec3 lit = vec3(light) + uAccent * (other * smoothstep(uAccentBand.x, uAccentBand.y, other));

  // Metal: its own tint head-on, a clear mirror at a glance.
  vec3 mirror = uBase + (1.0 - uBase) * pow(1.0 - facing, 5.0);
  vec2 screen = gl_FragCoord.xy * uFrame.xy * 2.0 - 1.0;
  float falloff = 1.0 - uFrame.z * pow(dot(screen, screen), 1.25);
  vec3 radiance = mirror * lit * uFrame.w * max(falloff, 0.0) * uShade;

  vec3 display = pow(min(vec3(tone(radiance.r), tone(radiance.g), tone(radiance.b)) * uContrast.x, 1.0), vec3(uContrast.y));

  // The page's own chrome is drawn in lines: hairlines of light with a glow
  // about them, on black. So is this, when uLine says so. The lines are the
  // places a pen would have gone: the rim of every strand, where the surface
  // turns away from the eye; its creases; and the cut edge of the metal
  // itself, which is the wall. A line is as bright as the lamp it mirrors,
  // and never quite out. What is left of the mirror between the lines is the
  // sheen that says the lines are the edges of something.
  float edge = pow(1.0 - facing, uLine.x) * uLine.y + smoothstep(0.02, 0.2, crease) * uLine.z;
  float line = clamp(mix(edge, uLine.y, step(0.5, vWall)), 0.0, 1.0);
  float lamp = clamp(light * 0.5, 0.0, 1.0);
  vec3 body = display;
  display = body * uLine.w + vec3(line * mix(0.5, 1.0, lamp));

  // Organic domain-warped molten current flowing predominantly RIGHT -> LEFT
  // across the viewport (matching rightward travel through the gallery),
  // accelerating as you swipe forward and reversing smoothly on back-swipe.
  vec2 at = vMapPlain * uNormalsSize;
  float bodyLuma = dot(body, vec3(0.333));
  if (uFlow.y > 0.001) {
    // Adding uSwipe.w to x and +tFlow shifts liquid filaments cleanly right -> left (-x).
    vec2 fp = at * 0.0046 + vec2(uSwipe.w, 0.0);
    float tFlow = uFlow.x;
    vec2 warp = vec2(
      sin(fp.x * 1.35 + fp.y * 0.45 + tFlow),
      cos(fp.y * 1.15 - fp.x * 0.78 - tFlow * 0.65 + 1.3)
    );
    vec2 r = fp + 0.56 * warp;
    float veinA = 0.5 + 0.5 * sin(r.x * 2.15 + r.y * 0.58 + tFlow * 1.08);
    float veinB = 0.5 + 0.5 * sin(r.x * 1.45 - r.y * 0.92 + tFlow * 0.64 + 2.1);
    float filament = pow(veinA, 4.2) * (0.38 + 0.62 * veinB);
    float ember = pow(veinA * veinB, 1.9) * 0.36;
    vec3 moltenCol = mix(uFlowLow, uFlowHigh, smoothstep(0.08, 0.72, filament));
    moltenCol = mix(moltenCol, vec3(1.0, 0.94, 1.0), smoothstep(0.68, 1.0, filament));
    display += moltenCol * ((filament + ember) * uFlow.y * (line + uFlow.z * bodyLuma));
  }

  // Subtle thin-film cyber-chrome iridescence along grazing rims and sculpted ridges.
  if (uIridescence > 0.001) {
    float rimF = pow(1.0 - facing, 2.7);
    float phase = facing * 4.8 + dot(ray.xy, vec2(1.3, -0.9)) + uFlow.x * 0.3;
    vec3 irid = mix(vec3(0.42, 0.28, 1.0), vec3(0.96, 0.66, 0.98), 0.5 + 0.5 * sin(phase));
    float sheen = (rimF * 0.68 + smoothstep(0.035, 0.22, crease) * 0.42) * (0.35 + 0.65 * lamp);
    display += irid * (sheen * uIridescence);
  }

  // Chromatic angled light blade tracking the gap between two photographs going by.
  if (uFlare.y > 0.001) {
    float dirSign = abs(uSwipe.z) > 0.05 ? uSwipe.z : 1.0;
    float slant = (fragUv.y - 0.5) * 0.14 * dirSign;
    float across = (fragUv.x - uFlare.x + slant) / max(uFlare.z, 0.001);
    float flare = exp(-across * across) * uFlare.y;
    float side = clamp(across * dirSign, -1.6, 1.6);
    vec3 bladeEdge = side >= 0.0 ? vec3(0.40, 0.24, 1.0) : vec3(0.96, 0.46, 0.88);
    vec3 bladeTint = mix(vec3(1.0, 0.96, 1.0), bladeEdge, smoothstep(0.16, 1.35, abs(side)));
    display = display * (1.0 + 1.05 * flare) + bladeTint * (flare * (0.52 * line + 0.38 * bodyLuma));
  }

  // Sweeping directional chromatic wave curtains on swipe (crisp violet lead,
  // platinum crest, silky lilac-rose trailing wake across lit metal only).
  float waveCarrier = 0.58 * line + 0.40 * bodyLuma + 0.18 * dot(display, vec3(0.333));
  if (waveEnv0 > 0.001) {
    vec3 edge0 = waveS0 >= 0.0 ? vec3(0.40, 0.24, 1.0) : vec3(0.94, 0.50, 0.88);
    vec3 col0 = mix(vec3(1.0, 0.96, 1.0), edge0, smoothstep(0.14, 1.1, abs(waveS0)));
    display += col0 * (waveEnv0 * waveCarrier);
  }
  if (waveEnv1 > 0.001) {
    vec3 edge1 = waveS1 >= 0.0 ? vec3(0.40, 0.24, 1.0) : vec3(0.94, 0.50, 0.88);
    vec3 col1 = mix(vec3(1.0, 0.96, 1.0), edge1, smoothstep(0.14, 1.1, abs(waveS1)));
    display += col1 * (waveEnv1 * waveCarrier);
  }

  // The relief stops where its window stops: it goes out before it gets there.
  vec2 inside = min(at, uNormalsSize - at);
  if (uRim > 0.0) display *= smoothstep(0.0, uRim, min(inside.x, inside.y));

  float luma = dot(display, vec3(0.2126, 0.7152, 0.0722));
  display *= mix(uGradeLow, uGradeHigh, smoothstep(0.0, 0.8, luma));
  // Half a step of noise: eight bits would otherwise band the slow gradients.
  display += (grain(gl_FragCoord.xy) - 0.5) / 255.0;
  display = clamp(display, 0.0, 1.0);
  colour = vec4(display, mix(1.0, max(display.r, max(display.g, display.b)), uLightOnly));
}
`;

export type ChromeMaterial = RawShaderMaterial & {
  uniforms: {
    uOrigin: { value: Vector4 };
    uLens: { value: Vector4 };
    uMapBox: { value: Vector4 };
    uNormals: { value: Texture | null };
    uNormalsSize: { value: Vector2 };
    uDome: { value: CubeTexture | null };
    uDomeTurn: { value: Matrix3 };
    uDomeShape: { value: Vector3 };
    uTone: { value: Texture };
    uTonePeak: { value: number };
    uEye: { value: Vector3 };
    uBase: { value: Vector3 };
    uFrame: { value: Vector4 };
    uShade: { value: number };
    uAccentTurn: { value: Matrix3 };
    uAccent: { value: Vector3 };
    uAccentBand: { value: Vector2 };
    uGradeLow: { value: Vector3 };
    uGradeHigh: { value: Vector3 };
    uContrast: { value: Vector2 };
    uLightOnly: { value: number };
    uLine: { value: Vector4 };
    uFlow: { value: Vector3 };
    uFlowLow: { value: Vector3 };
    uFlowHigh: { value: Vector3 };
    uFlare: { value: Vector3 };
    uRim: { value: number };
    uSwipe: { value: Vector4 };
    uWave0: { value: Vector4 };
    uWave1: { value: Vector4 };
    uWaveRipple: { value: number };
    uIridescence: { value: number };
  };
};

/** Texels along a side of the dome's cube: a quarter turn in this many steps is the stored image's own detail. */
export const DOME_SIZE = 256;

export function createChromeMaterial(manifest: ReliefManifest): ChromeMaterial {
  const tone = new DataTexture(Uint8Array.from(manifest.tone.lut), manifest.tone.lut.length, 1, RedFormat, UnsignedByteType);
  tone.colorSpace = NoColorSpace;
  tone.minFilter = LinearFilter;
  tone.magFilter = LinearFilter;
  tone.needsUpdate = true;

  const { canvas, mesh, dome, material } = manifest;
  // GGX at this roughness is a lobe about this wide (radians): a fraction of a
  // dome texel, kept so a rougher export would simply work.
  const lobe = material.rough * material.rough * 1.4;

  return new RawShaderMaterial({
    glslVersion: GLSL3,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: DoubleSide,
    uniforms: {
      uOrigin: { value: new Vector4(mesh.origin[0], mesh.origin[1], mesh.origin[2], mesh.step) },
      uLens: { value: new Vector4(canvas.f, canvas.cx, canvas.cy, canvas.zn) },
      uMapBox: { value: new Vector4(0, 0, 1, 1) },
      uNormals: { value: null },
      uNormalsSize: { value: new Vector2(1, 1) },
      uDome: { value: null },
      uDomeTurn: { value: new Matrix3() },
      uDomeShape: { value: new Vector3(dome.radius, Math.PI / 2 / DOME_SIZE, lobe) },
      uTone: { value: tone },
      uTonePeak: { value: manifest.tone.peak },
      uEye: { value: new Vector3() },
      uBase: { value: new Vector3(material.base[0], material.base[1], material.base[2]) },
      uFrame: { value: new Vector4(1, 1, 0, 1) },
      uShade: { value: 1 },
      uAccentTurn: { value: new Matrix3() },
      uAccent: { value: new Vector3(0, 0, 0) },
      uAccentBand: { value: new Vector2(0, 1) },
      uGradeLow: { value: new Vector3(1, 1, 1) },
      uGradeHigh: { value: new Vector3(1, 1, 1) },
      uContrast: { value: new Vector2(1, 1) },
      uLightOnly: { value: 0 },
      // As rendered: no lines, the whole mirror, no running light, no band, no rim.
      uLine: { value: new Vector4(3, 0, 0, 1) },
      uFlow: { value: new Vector3(0, 0, 0) },
      uFlowLow: { value: new Vector3(1, 1, 1) },
      uFlowHigh: { value: new Vector3(1, 1, 1) },
      uFlare: { value: new Vector3(0.5, 0, 0.2) },
      uRim: { value: 0 },
      uSwipe: { value: new Vector4(0, 0, 1, 0) },
      uWave0: { value: new Vector4(0.5, 1, 0.16, 0) },
      uWave1: { value: new Vector4(0.5, 1, 0.16, 0) },
      uWaveRipple: { value: 0 },
      uIridescence: { value: 0 },
    },
  }) as ChromeMaterial;
}
