import { deviceTier } from "@/lib/device-tier";

import type { StageHandle, StagePulse } from "./engine/stage";
import type { ReliefManifest } from "./engine/types";

import styles from "./ChromeLattice.module.css";

/**
 * The one chrome lattice of the page, kept ready.
 *
 * A gallery opens in a third of a second, and the lattice it opens onto has to
 * be there from the first frame of that — which three.js, a megabyte of model
 * and a shader compile cannot be, if they only start then. So the lattice is
 * made ahead (`warmLattice`, called when a gallery comes within reach), drawn
 * once out of sight, and parked: its model, its maps and its programs stay on
 * the GPU, its drawing buffers are let go, and nothing is drawn. Opening a
 * gallery moves its canvas under the photographs and wakes it (`showLattice`);
 * closing parks it again.
 *
 * Phones only, and never under reduced motion or a data-saver request. A
 * browser that cannot draw it, or a phone that cannot draw it fast enough,
 * simply has no lattice: the galleries are whole without it.
 */
export type LatticeDrive = {
  /** Where across the lattice to be, from 0 to the `reach` handed over (in widths of the screen). */
  progress: (reach: number) => number;
  /** A band of light across it: where (0 to 1) and how strong (0 to 1). */
  flare: () => readonly [number, number];
  /** 0 as it arrives, 1 once it has. */
  arrival: () => number;
  /** The speed across it, in widths a second, at which it is being moved flat out. */
  rush: () => number;
  /** Live gesture drag offsets: [signed horizontal drag in page-widths, vertical pull-down 0..1]. */
  drag?: () => readonly [number, number];
  /** Latest swipe / page-turn shockwave impulse. */
  pulse?: () => StagePulse | null;
};

const PHONE = "(max-width: 47.9375rem)";
const ZERO_DRAG = [0, 0] as const;
const IDLE: LatticeDrive = {
  progress: () => 0,
  flare: () => [0.5, 0],
  arrival: () => 1,
  rush: () => 1,
  drag: () => ZERO_DRAG,
  pulse: () => null,
};

/** `gone`: this device has shown it cannot hold it; it is not tried again. */
let state: "cold" | "warming" | "warm" | "gone" = "cold";
let stage: StageHandle | null = null;
/** What the stage draws into, and where that waits between galleries. */
let host: HTMLDivElement | null = null;
let shelf: HTMLDivElement | null = null;
let under: HTMLElement | null = null;
let drive = IDLE;

function wanted(): boolean {
  if (typeof window === "undefined") return false;
  if (!window.matchMedia(PHONE).matches) return false;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !connection?.saveData;
}

function drop(next: "cold" | "gone") {
  stage?.dispose();
  stage = null;
  host?.remove();
  shelf?.remove();
  host = null;
  shelf = null;
  state = next;
}

/** Makes the lattice ready. Safe to call often: it happens once. */
export function warmLattice() {
  if (state !== "cold" || !wanted()) return;
  state = "warming";

  // The shelf is the size of the screen, so the lattice is prepared at the
  // size it will be shown at; it is never seen.
  const waiting = document.createElement("div");
  waiting.setAttribute("aria-hidden", "true");
  waiting.className = styles.shelf;
  const drawn = document.createElement("div");
  drawn.className = styles.ground;
  waiting.appendChild(drawn);
  document.body.appendChild(waiting);
  shelf = waiting;
  host = drawn;

  void Promise.all([import("./engine/stage"), import("./scenes/s04v.json")])
    .then(([engine, manifest]) => {
      if (host !== drawn) return;
      stage = engine.mountChromeStage({
        host: drawn,
        manifest: manifest.default as ReliefManifest,
        tier: deviceTier(),
        parked: under === null,
        progress: (reach) => drive.progress(reach),
        flare: () => drive.flare(),
        arrival: () => drive.arrival(),
        rush: () => drive.rush(),
        drag: () => drive.drag?.() ?? ZERO_DRAG,
        pulse: () => drive.pulse?.() ?? null,
        onLive: () => {
          state = "warm";
          drawn.setAttribute("data-live", "");
        },
        // A lost context is made again the next time a gallery is near.
        onLost: () => drop("cold"),
        onSlow: () => drop("gone"),
      });
    })
    .catch(() => drop("cold"));
}

/**
 * Makes the lattice ready once `element` — a gallery — is within reach of a
 * page that has been scrolled: not at the page's opening, which has enough to
 * do, and a moment after the scroll rather than in the middle of it. Returns
 * what stops waiting.
 */
export function warmLatticeNear(element: Element): () => void {
  if (state !== "cold" || !wanted()) return () => {};
  let near = false;
  let moved = window.scrollY > 0;
  let timer = 0;
  const consider = () => {
    if (!near || !moved) return;
    stop();
    timer = window.setTimeout(warmLattice, 350);
  };
  const onScroll = () => {
    moved = true;
    consider();
  };
  const watcher = new IntersectionObserver(
    (entries) => {
      near = entries[entries.length - 1].isIntersecting;
      consider();
    },
    { rootMargin: "150% 0px" },
  );
  const stop = () => {
    watcher.disconnect();
    window.removeEventListener("scroll", onScroll);
  };
  watcher.observe(element);
  if (!moved) window.addEventListener("scroll", onScroll, { passive: true, once: true });
  return () => {
    stop();
    window.clearTimeout(timer);
  };
}

/**
 * Puts the lattice under `into` and drives it with `driven`. Returns what
 * takes it away again. If it was not ready it is made now, and joins when it is.
 */
export function showLattice(into: HTMLElement, driven: LatticeDrive): () => void {
  warmLattice();
  if (!host) return () => {};
  under = into;
  drive = driven;
  into.appendChild(host);
  stage?.resume();
  return () => {
    if (under !== into) return;
    under = null;
    drive = IDLE;
    stage?.pause();
    if (host && shelf) shelf.appendChild(host);
  };
}
