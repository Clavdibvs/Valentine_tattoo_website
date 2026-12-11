"use client";

import { useEffect, useRef, useState } from "react";

import { deviceTier } from "@/lib/device-tier";

import type { StageHandle, StageLookName } from "./engine/stage";
import type { ReliefManifest } from "./engine/types";

import styles from "./ChromeScene.module.css";

/**
 * The reliefs that exist. Each manifest is its own chunk, fetched with the
 * engine: neither is in the page's first load.
 */
const SCENES = {
  s04v: () => import("./scenes/s04v.json"),
} satisfies Record<string, () => Promise<{ default: unknown }>>;

export type ChromeSceneId = keyof typeof SCENES;

type Props = {
  scene: ChromeSceneId;
  /**
   * Where along the scene's move to be, from 0 to the `reach` it is handed:
   * 1 for a clip; for a ground, the room it has to move in, in widths of the
   * scene. Asked once a frame.
   */
  progress: (reach: number) => number;
  className?: string;
  /** How the metal is finished: the page's own way unless said otherwise (`LOOKS` in the engine). */
  look?: StageLookName;
  /** Test switches (the lab page): an exact pose, the optional passes forced on or off, the handle of the stage. */
  still?: boolean;
  effects?: boolean;
  onStage?: (stage: StageHandle | null) => void;
};

/** Screens of scrolling away at which three.js and the model are asked for — once the reader has set off. */
const AHEAD = "150% 0px";

/**
 * One of the chrome models of the clips, live in three.js.
 *
 * It fills its parent, and until it has drawn a frame it is nothing at all:
 * the engine, the manifest and the model are requested when the scene comes
 * within a screen and a half, and the canvas fades in once it is live. Under
 * reduced motion or a data-saver request nothing is requested, and a browser
 * that cannot draw it — or a phone that cannot draw it fast enough — is left
 * with what was there without it. So it is only ever an addition: whatever it
 * lies under or over has to be whole on its own.
 *
 * A scene that sits just below the first screen is "near" from the start, and
 * the page's opening is the worst moment to download a megabyte nobody has
 * asked to see. So nearness counts only once the page has been scrolled; a
 * scene that is on screen outright does not wait.
 */
export function ChromeScene({ scene, progress, className, look, still, effects, onStage }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef(progress);
  const onStageRef = useRef(onStage);
  // Bumped when a lost context comes back: the effect mounts a new stage.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    progressRef.current = progress;
    onStageRef.current = onStage;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;

    let cancelled = false;
    let stage: StageHandle | null = null;
    const release = () => {
      stage?.dispose();
      stage = null;
      onStageRef.current?.(null);
      host.removeAttribute("data-live");
    };

    const load = () => {
      void Promise.all([import("./engine/stage"), SCENES[scene]()]).then(([engine, manifest]) => {
        if (cancelled) return;
        stage = engine.mountChromeStage({
          host,
          manifest: manifest.default as ReliefManifest,
          tier: deviceTier(),
          progress: (reach) => progressRef.current(reach),
          still,
          effects,
          look,
          onLive: () => host.setAttribute("data-live", ""),
          onLost: (restored) => {
            host.removeAttribute("data-live");
            if (restored) setGeneration((n) => n + 1);
          },
          onSlow: release,
        });
        onStageRef.current?.(stage);
      });
    };

    let close = false;
    let moved = window.scrollY > 0;
    const consider = () => {
      if (!close) return;
      if (!moved) {
        const box = host.getBoundingClientRect();
        if (box.top >= window.innerHeight || box.bottom <= 0) return;
      }
      stop();
      load();
    };
    const onScroll = () => {
      moved = true;
      consider();
    };
    const near = new IntersectionObserver(
      (entries) => {
        close = entries[entries.length - 1].isIntersecting;
        consider();
      },
      { rootMargin: AHEAD },
    );
    const stop = () => {
      near.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
    near.observe(host);
    if (!moved) window.addEventListener("scroll", onScroll, { passive: true, once: true });

    return () => {
      cancelled = true;
      stop();
      release();
    };
  }, [scene, look, still, effects, generation]);

  return (
    <div ref={hostRef} className={className ? `${styles.scene} ${className}` : styles.scene} aria-hidden="true" data-decor="" />
  );
}
