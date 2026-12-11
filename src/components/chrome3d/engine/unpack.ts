import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  ClampToEdgeWrapping,
  Color,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Mesh,
  NearestFilter,
  NoColorSpace,
  RawShaderMaterial,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  Texture,
  WebGLCubeRenderTarget,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";

/**
 * The data textures arrive as 8-bit images, because that is what a browser
 * downloads and decodes well: the normals with 12 bits a component split over
 * three channels, the light dome as a square root. Neither can be filtered in
 * that form — the hardware would interpolate the packing, not the value.
 *
 * So each is drawn once, through a shader that undoes the packing, into a
 * half-float texture. From then on the GPU filters and mipmaps real values,
 * and the material reads them with ordinary taps.
 *
 * The dome changes shape on the way. It is stored as the clips had it, a
 * latitude-longitude image whose poles lie on the lens axis — and a pole of
 * such an image is a single point that every longitude runs into. The pole
 * that faces the model is exactly what a surface facing the camera reflects,
 * and a curved mirror enlarges it: read directly, the longitudes fan out into
 * rays, and the rays break into beads that crawl. Drawn into the six faces of
 * a cube, with each texel averaging the patch of sky it stands for, the dome
 * has no special points left.
 */

const VERTEX = /* glsl */ `
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

/**
 * R: x high byte, G: y high byte, B: the two low nibbles. Out: the normal's x
 * and y, -1..1, and in the third channel how fast the normal turns there, in
 * radians a texel — what the material needs to know how much of the light one
 * pixel of that mirror takes in.
 */
const NORMALS = /* glsl */ `
precision highp float;
uniform sampler2D uPacked;
uniform ivec2 uAt;
out vec4 value;

vec3 normalAt(ivec2 texel) {
  ivec2 last = textureSize(uPacked, 0) - 1;
  vec3 c = floor(texelFetch(uPacked, clamp(texel, ivec2(0), last), 0).rgb * 255.0 + 0.5);
  float xLow = floor(c.b / 16.0);
  vec2 xy = (c.rg * 16.0 + vec2(xLow, c.b - xLow * 16.0)) / 4095.0 * 2.0 - 1.0;
  return vec3(xy, sqrt(max(1.0 - dot(xy, xy), 0.0)));
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy) - uAt;
  vec3 here = normalAt(texel);
  float across = length(normalAt(texel + ivec2(1, 0)) - normalAt(texel - ivec2(1, 0)));
  float down = length(normalAt(texel + ivec2(0, 1)) - normalAt(texel - ivec2(0, 1)));
  value = vec4(here.xy, 0.5 * max(across, down), 1.0);
}
`;

/**
 * One face of the dome's cube. In: the latitude-longitude image, the square
 * root of radiance / peak. Out: radiance, each texel the mean of a 4 x 4 grid
 * of directions across it.
 *
 * `uFace` turns a point of the face (-1..1 each way, 1 out) into the direction
 * the GPU will later look that texel up with. Directions are in the dome's own
 * axes: longitude about z, from x; latitude toward +z; the image's top row at
 * the +z pole.
 */
const DOME = /* glsl */ `
precision highp float;
uniform sampler2D uPacked;
uniform mat3 uFace;
uniform float uPeak;
uniform float uSize;
out vec4 value;

const float PI = 3.141592653589793;

void main() {
  float sum = 0.0;
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      vec2 at = (floor(gl_FragCoord.xy) + (vec2(float(i), float(j)) + 0.5) / 4.0) / uSize * 2.0 - 1.0;
      vec3 d = normalize(uFace * vec3(at, 1.0));
      vec2 uv = vec2(atan(d.y, d.x) / (2.0 * PI), 0.5 - asin(clamp(d.z, -1.0, 1.0)) / PI);
      // Explicit level: the longitude jumps by a whole turn along one line, and
      // an automatic choice of mip level would read that as a huge footprint.
      float root = textureLod(uPacked, uv, 0.0).r;
      sum += root * root;
    }
  }
  value = vec4(sum / 16.0 * uPeak, 0.0, 0.0, 1.0);
}
`;

/**
 * The six faces in the order the GPU numbers them (+x, -x, +y, -y, +z, -z),
 * each as the matrix from a point of the face (s, t, 1) to its direction — the
 * inverse of the rule by which a cube map picks a face and a texel.
 */
const FACES = [
  [0, 0, 1, 0, -1, 0, -1, 0, 0],
  [0, 0, -1, 0, -1, 0, 1, 0, 0],
  [1, 0, 0, 0, 0, 1, 0, 1, 0],
  [1, 0, 0, 0, 0, -1, 0, -1, 0],
  [1, 0, 0, 0, -1, 0, 0, 0, 1],
  [-1, 0, 0, 0, -1, 0, 0, 0, -1],
].map(([a, b, c, d, e, f, g, h, i]) => new Matrix3().set(a, b, c, d, e, f, g, h, i));

/**
 * Whether this GPU renders to half-float textures at all. Without them there
 * is nowhere to put the unpacked values, and no relief to show.
 */
export function canUnpack(renderer: WebGLRenderer): boolean {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.deleteFramebuffer(frame);
  gl.deleteTexture(texture);
  // The renderer keeps its own record of what is bound; it was just bypassed.
  renderer.resetState();
  return complete;
}

export type Unpacker = {
  /** A half-float texture of the given size, linearly filtered and mipmapped. */
  target: (width: number, height: number) => WebGLRenderTarget;
  /** Draws a packed strip of normals into `target` with its left edge at `x`. */
  normals: (target: WebGLRenderTarget, image: ImageBitmap, x: number) => void;
  /** The light dome as a cube of `size` texels a side, in radiance. */
  dome: (image: ImageBitmap, peak: number, size: number) => WebGLCubeRenderTarget;
  dispose: () => void;
};

export function createUnpacker(renderer: WebGLRenderer): Unpacker {
  const geometry = new BufferGeometry();
  // One triangle that covers the target: no diagonal, no second primitive.
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  const make = (fragmentShader: string) =>
    new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: VERTEX,
      fragmentShader,
      uniforms: {
        uPacked: { value: null },
        uAt: { value: [0, 0] },
        uFace: { value: new Matrix3() },
        uPeak: { value: 1 },
        uSize: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });
  const materials = { normals: make(NORMALS), dome: make(DOME) };
  const mesh = new Mesh(geometry, materials.normals);
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.add(mesh);
  const camera = new Camera();

  /** The image as the GPU should see it: bytes, top row first. */
  const packed = (image: ImageBitmap, smooth: boolean) => {
    const texture = new Texture(image as unknown as HTMLImageElement);
    texture.colorSpace = NoColorSpace;
    texture.flipY = false;
    texture.premultiplyAlpha = false;
    texture.generateMipmaps = false;
    texture.minFilter = smooth ? LinearFilter : NearestFilter;
    texture.magFilter = smooth ? LinearFilter : NearestFilter;
    texture.wrapS = smooth ? RepeatWrapping : ClampToEdgeWrapping;
    texture.needsUpdate = true;
    return texture;
  };

  /** Runs `draw` with the renderer pointed elsewhere, and puts everything back. */
  const aside = (draw: () => void) => {
    const before = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    draw();
    renderer.setRenderTarget(before);
    renderer.autoClear = auto;
  };

  const options = {
    format: RGBAFormat,
    type: HalfFloatType,
    colorSpace: NoColorSpace,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
  } as const;

  return {
    target(width, height) {
      const target = new WebGLRenderTarget(width, height, { ...options, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping });
      // What no strip covers reads as a normal that faces the camera.
      const colour = renderer.getClearColor(new Color());
      const alpha = renderer.getClearAlpha();
      aside(() => {
        renderer.setRenderTarget(target);
        renderer.setClearColor(0x000000, 1);
        renderer.clear(true, false, false);
        renderer.setClearColor(colour, alpha);
      });
      return target;
    },

    normals(target, image, x) {
      const texture = packed(image, false);
      materials.normals.uniforms.uPacked.value = texture;
      materials.normals.uniforms.uAt.value = [x, 0];
      mesh.material = materials.normals;
      // Row 0 of the image goes to row 0 of the texture: the material addresses
      // both the same way, top row first.
      target.viewport.set(x, 0, image.width, image.height);
      target.scissor.set(x, 0, image.width, image.height);
      target.scissorTest = true;
      aside(() => {
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
      });
      texture.dispose();
    },

    dome(image, peak, size) {
      const cube = new WebGLCubeRenderTarget(size, options);
      const texture = packed(image, true);
      const uniforms = materials.dome.uniforms;
      uniforms.uPacked.value = texture;
      uniforms.uPeak.value = peak;
      uniforms.uSize.value = size;
      mesh.material = materials.dome;
      aside(() => {
        // The mip chain is built once, after the last face.
        cube.texture.generateMipmaps = false;
        FACES.forEach((face, i) => {
          if (i === FACES.length - 1) cube.texture.generateMipmaps = true;
          uniforms.uFace.value = face;
          renderer.setRenderTarget(cube, i);
          renderer.render(scene, camera);
        });
      });
      texture.dispose();
      return cube;
    },

    dispose() {
      geometry.dispose();
      materials.normals.dispose();
      materials.dome.dispose();
    },
  };
}
