"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  INTRO_SEEN_STYLE_ID,
  INTRO_TIMING,
  introSeen,
  markIntroCued,
  markIntroDone,
  rememberIntro,
  type IntroConfig,
} from "@/lib/intro-timing";
import { lockScroll } from "@/lib/scroll-lock";

import styles from "./IntroOverlay.module.css";

/**
 * The opening clip.
 *
 * It sits over the hero, plays once, cues the hero content a second in, then
 * crossfades into the hero image. The clip's last frame *is* that image, so
 * with the same crop applied the handover has nothing to see.
 *
 * It plays at 1x and nothing here touches `playbackRate`. The speed ramp is
 * baked into the file — see `scripts/build-intro.mjs` for why driving it from
 * this side could not be made smooth on a phone.
 *
 * ## It can never trap the page
 *
 * Every path out is covered, because an intro that fails must not cost the
 * visitor the site:
 *
 * - reduced motion — never mounts at all
 * - already seen in this browsing session — stands down at once (see below)
 * - autoplay refused by the browser — cue fires immediately, overlay goes
 * - file missing or decode error — same
 * - a watchdog fires the cue anyway if playback stalls past its deadline
 *
 * The cue is a DOM event rather than shared state so the animation layer stays
 * decoupled: it waits for `vt:intro-cue`, and it also starts on its own if the
 * event never arrives.
 *
 * ## The page is held still while it runs
 *
 * Scrolling during the clip pulled the page out from under it — the hero was
 * gone before its opening had finished. The page is locked for the length of
 * the clip and released the instant it ends.
 *
 * The lock is bound to the same escape paths as everything else, so it cannot
 * outlive the clip: it is taken only after every early return has been passed,
 * released when the crossfade completes, released immediately if the visitor
 * skips, and released again by the effect's cleanup. Nothing that ends the
 * intro leaves the page stuck.
 *
 * ## Once per session
 *
 * It is an opening, so a visitor who comes back to the home page — from the
 * Journal, say — is not made to sit through it again. `intro-timing.ts` keeps
 * the record. There are two ways of arriving, and each needs its own care:
 *
 * - A full page load. The server cannot know, so the overlay is in the markup;
 *   an inline script in `page.tsx` hides it before the first paint, and the
 *   effect below then announces both milestones and unmounts it.
 * - A client-side navigation. No server markup to agree with, so the overlay
 *   is simply never rendered: its first state is already "done".
 */
const subscribeToNothing = () => () => {};

/** False while hydrating the server's markup, true on a client-side mount. */
function useClientMount(): boolean {
  return useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
}

function cue() {
  document.documentElement.removeAttribute("data-intro");
  markIntroCued();
}

export function IntroOverlay({ intro }: { intro: IntroConfig }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const cued = useRef(false);
  const releaseScroll = useRef<(() => void) | null>(null);
  // On a client-side mount the session's record can be read straight away, so
  // a return visit never renders the overlay at all. While hydrating it cannot:
  // the first render has to match the server's, and the effect takes over.
  const clientMount = useClientMount();
  const [phase, setPhase] = useState<"playing" | "fading" | "done">(() =>
    clientMount && introSeen() ? "done" : "playing",
  );

  /** Hands the page back. Safe to call any number of times. */
  const unlock = useCallback(() => {
    releaseScroll.current?.();
    releaseScroll.current = null;
  }, []);

  /** Fires the cue at most once. */
  const fireCue = useCallback(() => {
    if (cued.current) return;
    cued.current = true;
    cue();
  }, []);

  /**
   * Ends the intro: crossfade, then unmount.
   *
   * The cue goes out immediately — the page must not wait on a render to start
   * appearing — but the phase change is scheduled rather than set inline. This
   * is called from inside an effect on several paths, and a synchronous
   * `setState` there cascades renders.
   */
  const finish = useCallback(() => {
    fireCue();
    window.setTimeout(() => {
      setPhase((current) => (current === "done" ? current : "fading"));
      window.setTimeout(() => {
        setPhase("done");
        // The crossfade is timed to end as the clip does, so this is the moment
        // the intro is genuinely over — and the moment the page comes back.
        unlock();
        // Announced for whatever must not be seen while the clip is on screen.
        // Every path that ends the intro passes through here, including the
        // skip button, so none of them can leave a listener waiting.
        markIntroDone();
      }, INTRO_TIMING.fade * 1000);
    }, 0);
  }, [fireCue, unlock]);

  /**
   * The visitor asking to leave — Escape or the skip button.
   *
   * Unlike the clip ending on its own, this releases the page at once rather
   * than at the end of the crossfade: someone who has just asked to get out
   * should not find themselves still unable to scroll.
   */
  const dismiss = useCallback(() => {
    unlock();
    finish();
  }, [unlock, finish]);

  useEffect(() => {
    // Already seen in this session: no clip, no crossfade, no waiting. Both
    // milestones are announced at once — there is nothing on screen for the
    // page to wait behind — and the overlay goes.
    if (introSeen()) {
      fireCue();
      markIntroDone();
      const timer = window.setTimeout(() => {
        setPhase("done");
        document.getElementById(INTRO_SEEN_STYLE_ID)?.remove();
      }, 0);
      return () => window.clearTimeout(timer);
    }

    const video = videoRef.current;
    if (!video) {
      finish();
      return;
    }

    // Reduced motion: an opening animation is exactly what that preference is
    // asking not to be shown. Nothing is fetched and nothing is played.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }

    // Restored scroll position: on a reload part-way down the page the overlay
    // sits off-screen at the top of the document, so there would be nothing to
    // watch — and locking the page for it would be inexplicable.
    if (window.scrollY > 4) {
      finish();
      return;
    }

    document.documentElement.setAttribute("data-intro", "playing");

    const portrait = window.matchMedia("(max-width: 1023px)").matches;
    const src = (portrait ? intro.mobile : intro.desktop) ?? intro.desktop ?? intro.mobile;
    if (!src) {
      finish();
      return;
    }
    video.src = src;

    // Past every early return: the clip is really going to play, so hold the
    // page still for it.
    releaseScroll.current = lockScroll();

    const total =
      (portrait ? intro.durationMobile : intro.durationDesktop) || INTRO_TIMING.duration;

    // The cue, and the crossfade, on plain timers.
    //
    // They used to be driven from a per-frame loop, because the ramp needed one
    // anyway and the clip's position was the only honest clock. With the ramp
    // baked in, clip position and real time are the same thing, so a frame loop
    // would be doing nothing but waking the main thread sixty times a second
    // during the one animation that must not be interrupted.
    let cueTimer = 0;
    let fadeTimer = 0;
    const onPlaying = () => {
      video.removeEventListener("playing", onPlaying);
      // The clip is really on screen: that is the moment it counts as seen.
      // Not earlier — a visit that never played it (a deep link part-way down
      // the page, autoplay refused) should still get the opening next time.
      rememberIntro();
      // Both timers are measured back from the end of the clip, so the two cuts
      // hand over to the page at the same point in their own run.
      cueTimer = window.setTimeout(
        fireCue,
        Math.max(0, total - INTRO_TIMING.cueBeforeEnd) * 1000,
      );
      // Start the crossfade so it *ends* as the clip does, rather than
      // beginning at the last frame and cutting.
      fadeTimer = window.setTimeout(finish, Math.max(0, total - INTRO_TIMING.fade) * 1000);
    };
    video.addEventListener("playing", onPlaying);

    video.addEventListener("ended", finish);
    video.addEventListener("error", finish);

    // Autoplay is refused on some setups; there is nothing to fall back to but
    // the site itself, so hand it over immediately.
    //
    // An `AbortError` is not a refusal, though: it is this very element being
    // given a source again before the first `play()` had settled — which is
    // what React's development double-run of this effect does. Treating it as
    // one ended the intro the instant it began, on every `next dev` page load:
    // the hero came up at once and the overlay faded out under a clip that was
    // still playing. The second `play()` is the one that counts; if nothing
    // ever plays, the watchdog below still hands the page over.
    const started = video.play();
    if (started && typeof started.catch === "function") {
      started.catch((error: unknown) => {
        if ((error as { name?: string } | null)?.name !== "AbortError") finish();
      });
    }

    // Watchdog: if playback never reaches the cue — stalled network, codec the
    // browser will not decode — the hero must not stay hidden.
    // Deadlines in real time: the clip is over in about four seconds, so these
    // only bite if playback never really starts.
    const watchdog = window.setTimeout(fireCue, 4000);
    const hardStop = window.setTimeout(finish, 8000);

    return () => {
      window.clearTimeout(cueTimer);
      window.clearTimeout(fadeTimer);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("ended", finish);
      video.removeEventListener("error", finish);
      window.clearTimeout(watchdog);
      window.clearTimeout(hardStop);
      document.documentElement.removeAttribute("data-intro");
      unlock();
    };
  }, [fireCue, finish, unlock, intro]);

  // Let a visitor dismiss it. Four seconds is not long, but it is not nothing.
  useEffect(() => {
    if (phase === "done") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, dismiss]);

  if (phase === "done") return null;

  const style = {
    "--intro-fade": `${INTRO_TIMING.fade}s`,
    "--crop-desktop-scale": `${100 / intro.cropDesktop.height}%`,
    "--crop-desktop-offset": `${(-intro.cropDesktop.top / intro.cropDesktop.height) * 100}%`,
    "--crop-mobile-scale": `${100 / intro.cropMobile.height}%`,
    "--crop-mobile-offset": `${(-intro.cropMobile.top / intro.cropMobile.height) * 100}%`,
  } as React.CSSProperties;

  return (
    <div
      className={styles.overlay}
      data-phase={phase}
      style={style}
      aria-hidden="true"
      data-decor=""
      // The hook the return-visit script in `page.tsx` hides this by.
      data-intro-overlay=""
    >
      {/*
        No `src` and no `<source>` in the markup on purpose.
        A source in the served HTML starts the download during parse — for
        everyone, including visitors who asked for reduced motion and will never
        see a frame of it. That was 5.6 MB spent on nothing. The source is
        attached on hydration instead, once the motion preference is known, and
        a preload hint (see `page.tsx`) starts the fetch just as early for
        everyone who will actually watch it.
      */}
      <video
        ref={videoRef}
        className={styles.video}
        muted
        playsInline
        preload="auto"
        // No controls, no loop: it is scenery, not media the visitor operates.
        disablePictureInPicture
      />

      <button type="button" className={styles.skip} onClick={dismiss}>
        Salta
      </button>
    </div>
  );
}
