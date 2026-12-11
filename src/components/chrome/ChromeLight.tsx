"use client";

import { useEffect, useRef, useState } from "react";

import { mountChromeLight } from "./chrome-light";

import styles from "./ChromeLight.module.css";

/**
 * The opening comes first. The glint's landing pass marks the heading
 * `data-glint-landed` when it is over (`ScrollAnimations`), and the light is
 * asked for a beat after that; if the mark never comes — no opening ran — it
 * starts this long after the page has loaded instead.
 */
const AFTER_LANDING_MS = 250;
const WITHOUT_LANDING_MS = 9000;

/**
 * The baked normals of the lettering (see `scripts/bake-chrome.py`). They are
 * cached for a month (`next.config.ts`): bake again, bump the `v`.
 */
const NORMALS = "/chrome/s01/normals.webp?v=1";

type Props = {
  normals?: string;
};

/**
 * The live light on the hero lettering — see `chrome-light.ts` for what it is
 * and how it moves.
 *
 * Rendered inside the heading, after the wordmark. It finds the wordmark and
 * the hero around it, waits for the opening sequence and the glint's landing
 * pass to be over, and only then asks for its texture. Once its first frame is on screen it
 * marks the heading `data-chrome-live`, which is the cue for the CSS glint to
 * stand down (`ScrollAnimations`); if the context is ever lost for good the
 * mark comes off and the glint takes the job back.
 *
 * It never starts under reduced motion or a data-saver request, and a browser
 * without WebGL2 simply keeps the glint.
 */
export function ChromeLight({ normals = NORMALS }: Props) {
  const hostRef = useRef<HTMLSpanElement>(null);
  // Bumped when a lost context comes back: the effect runs again on a new canvas.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    const heading = host?.parentElement;
    const mark = heading?.querySelector("img");
    const stage = host?.closest("section");
    if (!host || !heading || !mark || !stage) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;

    let unmount = () => {};
    const start = () => {
      unmount = mountChromeLight({
        host,
        mark,
        normals,
        stage,
        onLive: () => {
          host.setAttribute("data-live", "");
          heading.setAttribute("data-chrome-live", "");
        },
        onLost: (restored) => {
          host.removeAttribute("data-live");
          heading.removeAttribute("data-chrome-live");
          if (restored) setGeneration((n) => n + 1);
        },
      });
    };

    let timer = 0;
    let started = false;
    const startIn = (ms: number) => {
      if (started) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        started = true;
        landing.disconnect();
        start();
      }, ms);
    };
    const landed = () => heading.hasAttribute("data-glint-landed");
    const landing = new MutationObserver(() => {
      if (landed()) startIn(AFTER_LANDING_MS);
    });
    const schedule = () => {
      if (generation || landed()) return startIn(generation ? 0 : AFTER_LANDING_MS);
      landing.observe(heading, { attributes: true, attributeFilter: ["data-glint-landed"] });
      startIn(WITHOUT_LANDING_MS);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });

    return () => {
      window.removeEventListener("load", schedule);
      window.clearTimeout(timer);
      landing.disconnect();
      unmount();
      host.removeAttribute("data-live");
      heading.removeAttribute("data-chrome-live");
    };
  }, [normals, generation]);

  return <span ref={hostRef} className={styles.light} aria-hidden="true" />;
}
