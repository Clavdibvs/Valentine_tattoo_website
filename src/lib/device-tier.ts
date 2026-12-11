/**
 * How much a device can be asked to draw in real time.
 *
 * There is little to go on — a browser says next to nothing about its GPU, and
 * what it says about cores and memory is rounded or capped (Safari reports
 * neither truthfully) — so this only separates the devices that say outright
 * they are small from everything else, and sets a ceiling on pixels. The
 * renderers watch their own frame times and step down from there.
 */
export type DeviceTier = {
  /** Start without the optional passes (bloom and the like). */
  modest: boolean;
  /** Most pixels a full-screen canvas should have; a device pixel ratio is derived from it. */
  pixels: number;
};

export function deviceTier(): DeviceTier {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const modest = (nav.deviceMemory !== undefined && nav.deviceMemory <= 3) || (nav.hardwareConcurrency ?? 8) <= 2;
  // A phone at its full 3x is some three million pixels; a little under reads
  // the same in the hand and leaves the GPU a margin. Desktops have the room.
  const pixels = modest ? 1.5e6 : touch ? 2.4e6 : 5.2e6;
  return { modest, pixels };
}
