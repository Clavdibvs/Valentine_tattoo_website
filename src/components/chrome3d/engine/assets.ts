import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

export type ReliefMesh = {
  /** Four per vertex: position on the exporter's grid, then 1 on a wall and 0 on the face. */
  pixels: Uint16Array;
  /** Four per vertex: the vertex normal, -127..127. Only walls have one. */
  normals: Int8Array;
  index: Uint16Array | Uint32Array;
};

const MAGIC = 0x314d4356; // "VCM1"
const pad = (n: number) => (n + 3) & ~3;

/**
 * Reads the container `scripts/web/encode_mesh.mjs` writes: a JSON header and
 * three streams in meshoptimizer's codecs.
 */
export async function fetchMesh(url: string, signal: AbortSignal): Promise<ReliefMesh> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const file = await response.arrayBuffer();
  const view = new DataView(file);
  if (view.getUint32(0, true) !== MAGIC) throw new Error(`${url}: not a relief mesh`);

  const headerLength = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, headerLength))) as {
    vertices: number;
    indices: number;
    a: number;
    b: number;
    i: number;
  };
  let at = 8 + pad(headerLength);
  const take = (length: number) => {
    const part = new Uint8Array(file, at, length);
    at += pad(length);
    return part;
  };

  await MeshoptDecoder.ready;
  const a = new Uint8Array(header.vertices * 8);
  MeshoptDecoder.decodeVertexBuffer(a, header.vertices, 8, take(header.a));
  const b = new Uint8Array(header.vertices * 4);
  MeshoptDecoder.decodeVertexBuffer(b, header.vertices, 4, take(header.b));
  // Indices are decoded straight to the width the mesh needs.
  const wide = header.vertices > 65535;
  const index = new Uint8Array(header.indices * (wide ? 4 : 2));
  MeshoptDecoder.decodeIndexBuffer(index, header.indices, wide ? 4 : 2, take(header.i));

  return {
    pixels: new Uint16Array(a.buffer),
    normals: new Int8Array(b.buffer),
    index: wide ? new Uint32Array(index.buffer) : new Uint16Array(index.buffer),
  };
}

/**
 * An image whose bytes are data, not a picture: decoded without the browser
 * premultiplying or colour-managing it.
 */
export async function fetchBitmap(url: string, signal: AbortSignal): Promise<ImageBitmap> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const blob = await response.blob();
  try {
    return await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  } catch {
    return await createImageBitmap(blob);
  }
}
