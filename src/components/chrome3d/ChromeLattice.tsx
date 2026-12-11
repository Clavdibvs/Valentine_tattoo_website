"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

import type { StagePulse } from "./engine/stage";
import { showLattice } from "./lattice";

import styles from "./ChromeLattice.module.css";

/**
 * Widths of the screen the lattice gives way by for one photograph turned. The
 * photographs slide over it by a whole screen at a time; it follows them the
 * way something well behind them would, and never by more than this.
 */
const PACE = 0.12;

/** Photographs a second at which a swipe is flat out, and the lattice with it: the turn of a quick thumb. */
const FLAT_OUT = 3;

/** Milliseconds the lattice takes to come up to size as the gallery opens — the photograph's own opening, a little drawn out. */
const ARRIVAL = 620;

type Props = {
  /** How many photographs the gallery holds. */
  pages: number;
  /**
   * Which photograph is in the frame, counted from 0 — with the fraction a
   * finger has dragged the next one in by. Asked once a frame.
   */
  position: () => number;
  /** The space between one photograph and the next, in px. */
  gap: number;
  /** Live drag offsets: [signed horizontal drag in page-widths, vertical pull-down 0..1]. Asked once a frame. */
  drag?: () => readonly [number, number];
  /** Latest swipe / page-turn impulse for expanding liquid-chrome shockwaves. Asked once a frame. */
  pulse?: () => StagePulse | null;
};

/**
 * The chrome lattice as the ground an open gallery lies on, on a phone.
 *
 * It is the model of the clips, stood upright so that its strands run the way
 * the page's ornaments run, and it is not a picture. It comes up to size as
 * the photograph opens. As the photographs are swiped across, the camera moves
 * across the lattice with them — slower, so that they are seen to slide over
 * it — its light whirls, and the gap between two photographs going by is a
 * band of light on the metal under it.
 *
 * It fills its parent. The lattice itself is the page's one (`lattice.ts`),
 * made ready before any gallery is opened; wider than a phone there is none.
 */
export function ChromeLattice({ pages, position, gap, drag, pulse }: Props) {
  const layerRef = useRef<HTMLDivElement>(null);
  const gallery = useRef({ pages, position, gap, drag, pulse });
  useEffect(() => {
    gallery.current = { pages, position, gap, drag, pulse };
  });

  // In the commit that opens the gallery, not after it: the opening is a view
  // transition, and what it flies to has to be whole when it is photographed.
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer || !layer.offsetWidth) return;
    const opened = performance.now();
    let pace = PACE;
    return showLattice(layer, {
      progress: (reach) => {
        const { pages, position } = gallery.current;
        const turns = Math.max(pages - 1, 0);
        pace = turns ? Math.min(PACE, reach / turns) : 0;
        // A gallery too short to cross the whole lattice crosses its middle.
        return (reach - pace * turns) / 2 + pace * position();
      },
      flare: () => {
        const { position, gap } = gallery.current;
        const at = position();
        const turned = at - Math.floor(at);
        // The middle of the gap between the photograph leaving and the one
        // arriving: off the right edge as the turn begins, off the left as it
        // ends, and brightest half way.
        const space = gap / (layer.offsetWidth || 1);
        return [(1 - turned) * (1 + space) - space / 2, Math.sin(Math.PI * turned) ** 1.3];
      },
      arrival: () => {
        const t = Math.min((performance.now() - opened) / ARRIVAL, 1);
        return 1 - (1 - t) ** 3;
      },
      rush: () => pace * FLAT_OUT,
      drag: () => gallery.current.drag?.() ?? ([0, 0] as const),
      pulse: () => gallery.current.pulse?.() ?? null,
    });
  }, []);

  return <div ref={layerRef} className={styles.lattice} aria-hidden="true" data-chrome-lattice="" />;
}
