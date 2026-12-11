"use client";

import { useEffect, useRef, useState } from "react";

import { ChromeScene } from "./ChromeScene";
import type { StageHandle, StageLookName } from "./engine/stage";

type Setup = {
  /** A fixed position along the move, or null to play back and forth. */
  at: number | null;
  /** Side of a square stage in CSS px, or 0 to fill the window. */
  square: number;
  still: boolean;
  effects: boolean | undefined;
  seconds: number;
  look: StageLookName;
  /** The page's black behind the stage, or nothing at all (for a cut-out still). */
  backing: boolean;
};

declare global {
  interface Window {
    __chromeLab?: { set: (t: number | null) => void; stats: () => ReturnType<StageHandle["stats"]> };
  }
}

/**
 * The bench behind `/lab/chrome`. Query string:
 *
 *   t=0.5        a position along the scene's move, 0-1
 *   square=1080  a square stage of that many px
 *   still=1      exactly that pose: no easing, no drift of the light
 *   fx=0 | 1     optional passes off / on (default: what the device gets)
 *   play=12      seconds for one pass when no frame is given
 *   look=clip    the clip as rendered, instead of the page's finish
 *   bg=none      nothing behind the stage (it is light on transparency)
 */
export function ChromeLab() {
  const [setup, setSetup] = useState<Setup | null>(null);
  const at = useRef<number | null>(null);
  const stage = useRef<StageHandle | null>(null);
  const seconds = useRef(12);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const number = (key: string) => (q.has(key) ? Number(q.get(key)) : null);
    const fixed = number("t");
    at.current = fixed;
    seconds.current = number("play") ?? 12;
    window.__chromeLab = {
      set: (t) => {
        at.current = t;
      },
      stats: () => stage.current?.stats() ?? null,
    };
    // The query string only exists in the browser.
    setSetup({
      at: fixed,
      square: number("square") ?? 0,
      still: q.get("still") === "1",
      effects: q.has("fx") ? q.get("fx") === "1" : undefined,
      seconds: seconds.current,
      look: q.get("look") === "clip" ? "clip" : "site",
      backing: q.get("bg") !== "none",
    });
    return () => {
      delete window.__chromeLab;
    };
  }, []);

  if (!setup) return null;
  const box = setup.square
    ? { position: "fixed" as const, left: 0, top: 0, width: setup.square, height: setup.square }
    : { position: "fixed" as const, inset: 0 };

  return (
    <main style={{ position: "fixed", inset: 0, background: setup.backing ? "#050505" : "transparent" }}>
      <div style={box}>
        <ChromeScene
          scene="s04v"
          look={setup.look}
          still={setup.still}
          effects={setup.effects}
          onStage={(handle) => {
            stage.current = handle;
          }}
          progress={(reach) => {
            if (at.current !== null) return at.current * reach;
            // Back and forth, so the loop has no jump.
            const phase = (performance.now() / 1000 / seconds.current) % 2;
            return (phase < 1 ? phase : 2 - phase) * reach;
          }}
        />
      </div>
    </main>
  );
}
