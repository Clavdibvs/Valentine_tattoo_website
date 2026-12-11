"use client";

import {
  animate,
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
  type PanInfo,
} from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ChromeLattice } from "@/components/chrome3d/ChromeLattice";
import type { StagePulse } from "@/components/chrome3d/engine/stage";
import { SigilStar } from "@/components/ornaments/SigilStar";
import { ChromeButton } from "@/components/ui/ChromeButton";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ExternalIcon,
  InstagramIcon,
} from "@/components/ui/Icons";
import { instagramContent } from "@/content/site-content";
import type { InstagramMedia } from "@/lib/instagram/types";
import { useScrollLock } from "@/lib/scroll-lock";

import styles from "./MediaLightbox.module.css";

const FOCUSABLE =
  'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

export type LightboxShape = "post" | "story";

/** Width over height of the frame every photograph of a gallery is shown in. */
const SHAPE_RATIO: Record<LightboxShape, number> = { post: 4 / 5, story: 9 / 16 };

/**
 * What the frame measures, for the browser's choice of file: the screen's
 * width, or what the height leaves once the bar and the footer have taken
 * theirs (about 190px of the panel), whichever binds first. It has to be said
 * in `sizes` because the choice is made before layout exists to be measured.
 */
const LIGHTBOX_SIZES: Record<LightboxShape, string> = {
  post: "min(100vw, calc((100vh - 190px) * 0.8))",
  story: "min(100vw, calc((100vh - 190px) * 0.5625))",
};

/** A photograph this close to the frame's proportions simply takes them. */
const RATIO_TOLERANCE = 0.02;

/** Space between one photograph and the next while the page turns, in px. */
const PAGE_GAP = 28;

/** A swipe turns the page once its throw would carry it this far (px, capped by the page). */
const TURN_DISTANCE = 100;
/** How much of the release speed counts as travel, in seconds. */
const TURN_THROW = 0.22;
/** A deliberate pull down closes past this distance (px), or a brisk downward flick past both thresholds. */
const CLOSE_DISTANCE = 148;
const CLOSE_FLICK_DISTANCE = 76;
const CLOSE_VELOCITY = 760;

/** A constraint far enough away to never be reached: the axis is free. */
const FREE = 4000;

/** Critically damped: the photograph arrives and stops, with no bounce. */
const SETTLE = { type: "spring", stiffness: 420, damping: 41 } as const;

const pad = (value: number) => String(value).padStart(2, "0");

/** Monotonic id shared across galleries so every swipe or opening impulse is unique to the singleton 3D stage. */
let nextPulseId = 0;

/**
 * The enlarged view of a gallery tile.
 *
 * A tap on a tile used to leave the site immediately. It now opens the image
 * here, and the link to Instagram is a second, explicit step underneath it —
 * so looking at the work no longer costs the visitor the page they were on.
 *
 * ## One frame for the whole gallery
 *
 * Every photograph of a gallery is shown in the same frame: the gallery's own
 * shape — 4:5 for the feed, 9:16 for the stories — at the largest size the
 * screen allows. The frame is computed in CSS from the stage it sits in
 * (container units), never from the file.
 *
 * It used to be the other way round: the image was `width: auto` under a
 * `max-height`, so it could never be larger than the browser believed the file
 * to be — and seventeen Reel posters were 675px files declared as 800 and
 * 1200. On a phone they opened at 58% of the photographs beside them. A frame
 * that does not ask the file anything cannot be told the wrong answer.
 *
 * ## A phone's gestures
 *
 * The photograph and its two neighbours sit on one track that follows the
 * finger: sideways turns the page, with the next picture already arriving
 * behind the one leaving; downward pulls the picture away from a backdrop that
 * thins as it goes, and lets go of it past a threshold. Arrow keys and the
 * arrows on a pointer device move the same track. On touch the arrows are
 * hidden from sight — they sat on the picture's edges — and kept for screen
 * readers, for whom a swipe means something else.
 *
 * ## Why the footer can never be pushed away
 *
 * The whole point of this component is the button under the image, and on a
 * phone that is exactly what a naive layout loses. The panel is sized in `svh`
 * — the *smallest* the viewport ever gets, so nothing hides behind Safari's
 * collapsing toolbar — and the stage is the one flexible row in it: the frame
 * takes what is left after the bar and the footer, never the reverse.
 *
 * ## Why it is rendered through a portal
 *
 * `position: fixed` is only relative to the viewport while no ancestor has a
 * transform, filter or perspective on it — any of those makes that ancestor the
 * containing block instead. The tiles sit inside sections that GSAP animates
 * and that carry `data-parallax`, so rendered in place the overlay measured
 * 1400x715 starting 164px down the page. Moving the subtree to `document.body`
 * removes every transformed ancestor from the chain.
 */
export function MediaLightbox({
  items,
  index,
  onIndexChange,
  onClose,
  morphed = false,
  shape = "post",
  placeholderFor,
}: {
  /** The whole gallery this lightbox belongs to. */
  items: InstagramMedia[];
  /** Position of the open item, or `null` when the lightbox is closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /**
   * The photograph flew in from its tile (a view transition): the figure must
   * not fade in on top of that flight, or the picture dims halfway through.
   */
  morphed?: boolean;
  /** The gallery's proportions: the frame every photograph is shown in. */
  shape?: LightboxShape;
  /**
   * The image a tile is already showing, if it has one loaded. It stands in
   * until the larger file arrives, so a photograph never opens as an empty box.
   */
  placeholderFor?: (index: number) => string | undefined;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const titleId = useId();
  const open = index !== null;
  const media = index === null ? null : (items[index] ?? null);

  /*
   * The portal target, resolved once at mount so nothing touches `document`
   * while rendering on the server.
   *
   * React never renders portals into the server HTML and never hydrates them
   * against it — they always mount fresh on the client — so returning `null`
   * on the server and `document.body` on the client is not a mismatch: both
   * contribute nothing where the component actually sits in the tree.
   */
  const [portalTarget] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : document.body,
  );

  // The page behind the overlay stays exactly where it was.
  useScrollLock(open);

  /* -------------------------------------------------------------------- */
  /* The track                                                             */
  /* -------------------------------------------------------------------- */
  /*
   * `x` and `y` are where the finger has taken the track, and nothing else:
   * at rest both are zero, so the open photograph is in place from the first
   * frame without anything having been measured — which the morph from the
   * tile depends on, since it flies to wherever the photograph is at that
   * moment.
   */
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  // Pulled down, the backdrop thins and the picture comes away from it.
  const dim = useTransform(y, [0, 340], [1, 0.2], { clamp: true });
  const pull = useTransform(y, [0, 340], [1, 0.84], { clamp: true });
  const chrome = useTransform(y, [0, 140], [1, 0], { clamp: true });

  const settle = useCallback(
    (value: MotionValue<number>, velocity = 0) => {
      if (reduce) value.jump(0);
      else animate(value, 0, { ...SETTLE, velocity });
    },
    [reduce],
  );

  /*
   * Clamped rather than wrapped, and the control at the end is disabled — the
   * same way the carousel on the page behaves at its own edges. Wrapping would
   * mean the visitor can never tell they have seen everything.
   */
  const hasPrev = index !== null && index > 0;
  const hasNext = index !== null && index < items.length - 1;

  const goPrev = useCallback(() => {
    if (index !== null && index > 0) onIndexChange(index - 1);
  }, [index, onIndexChange]);

  const goNext = useCallback(() => {
    if (index !== null && index < items.length - 1) onIndexChange(index + 1);
  }, [index, items.length, onIndexChange]);

  /** Speed the finger left the track with, handed to the page turn it started. */
  const release = useRef(0);
  /** Latest shockwave impulse handed to `ChromeLattice` without triggering React renders. */
  const pulseRef = useRef<StagePulse | null>(null);
  /** Avoids double-emitting when `onDragEnd` already fired the impulse for a page turn. */
  const dragPulsedRef = useRef(false);
  /** Axis locked by Motion's `dragDirectionLock` for the active gesture, so horizontal swipes can never trigger pull-to-close. */
  const lockedAxisRef = useRef<"x" | "y" | null>(null);

  const emitPulse = useCallback((px: number, py: number, dir: number, strength: number) => {
    nextPulseId += 1;
    pulseRef.current = { id: nextPulseId, x: px, y: py, dir, strength };
  }, []);

  /*
   * Turning the page.
   *
   * The slides are placed by their distance from the open one, so when the
   * index changes every slide moves over by one page at once. The track is
   * moved back by the same page in the same frame — nothing on screen has
   * moved — and then let go: it settles to zero, which is the new photograph
   * arriving. A swipe released at -130px therefore continues from -130px, at
   * the speed it was released with.
   */
  const shown = useRef<number | null>(index);
  /** The photograph in the frame, kept while the lightbox closes: the ground under it must not leap back to the first. */
  const framed = useRef(index ?? 0);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = index;
    if (index !== null) framed.current = index;
    // Closing: the pose is kept, so the way out starts where the finger left it.
    if (index === null) {
      pulseRef.current = null;
      dragPulsedRef.current = false;
      return;
    }
    if (before === null) {
      x.jump(0);
      y.jump(0);
      dragPulsedRef.current = false;
      return;
    }

    const turned = index - before;
    if (turned === 0) return;
    const velocity = release.current;
    release.current = 0;
    const fromDrag = dragPulsedRef.current;
    dragPulsedRef.current = false;
    if (!fromDrag && !reduce) {
      emitPulse(turned > 0 ? 0.64 : 0.36, 0.5, Math.sign(turned), 0.72);
    }
    // More than one page at once is a cut, not a ride past everything between.
    if (reduce || Math.abs(turned) !== 1) {
      x.jump(0);
      return;
    }
    const page = (stageRef.current?.clientWidth ?? window.innerWidth) + PAGE_GAP;
    x.jump(x.get() + turned * page);
    animate(x, 0, { ...SETTLE, velocity });
  }, [emitPulse, index, reduce, x, y]);

  /**
   * Where the gallery stands, for the ground it lies on (`ChromeLattice`): the
   * photograph in the frame, and how far the track has carried the next one
   * in. The page and the track change together, above, so this never jumps
   * when a page turns.
   */
  const standing = useCallback(() => {
    const wide = (stageRef.current?.clientWidth ?? window.innerWidth) + PAGE_GAP;
    return framed.current - x.get() / wide;
  }, [x]);

  /** Live drag offsets [horizontal in page-widths, vertical pull-down 0..1] for the 3D chrome lattice. */
  const latticeDrag = useCallback((): readonly [number, number] => {
    const wide = (stageRef.current?.clientWidth ?? window.innerWidth) + PAGE_GAP;
    return [-x.get() / wide, Math.min(Math.max(y.get() / 340, 0), 1)];
  }, [x, y]);

  const latticePulse = useCallback(() => pulseRef.current, []);

  const onDragStart = useCallback(() => {
    lockedAxisRef.current = null;
  }, []);

  const onDirectionLock = useCallback((axis: "x" | "y") => {
    lockedAxisRef.current = axis;
  }, []);

  /**
   * A flick counts as much as a long drag: a short, fast swipe is how people
   * actually page through images on a phone, so the release speed is counted
   * as distance still to come.
   *
   * Pull-to-close is strictly gated on an unmistakably vertical downward drag
   * (`lockedAxis === "y"`, real downward travel `y.get() > 0`, and steep
   * downward angle), so curved one-handed horizontal swipes never accidentally
   * dismiss the lightbox.
   */
  const onDragEnd = useCallback(
    (_event: unknown, info: PanInfo) => {
      const { offset, velocity, point } = info;
      const axis = lockedAxisRef.current;
      lockedAxisRef.current = null;
      const pulledY = y.get();

      const verticalDismissIntent =
        (axis === "y" || (axis === null && pulledY >= 24)) &&
        pulledY > 24 &&
        offset.y > Math.abs(offset.x) * 1.55;

      if (verticalDismissIntent) {
        const shouldClose =
          pulledY > CLOSE_DISTANCE || (pulledY > CLOSE_FLICK_DISTANCE && velocity.y > CLOSE_VELOCITY);
        if (shouldClose) {
          onClose();
        } else {
          settle(y, velocity.y);
          if (x.get() !== 0) settle(x, velocity.x);
        }
        return;
      }

      // If a curved horizontal thumb swipe briefly locked to Y without turning
      // into a real downward pull, settle Y smoothly back and still evaluate X.
      if (pulledY !== 0) settle(y, velocity.y);

      const page = stageRef.current?.clientWidth ?? window.innerWidth;
      const thrown = offset.x + velocity.x * TURN_THROW;
      const needed = Math.min(TURN_DISTANCE, page * 0.28);
      const horizontalDominant =
        axis === "x" || Math.abs(offset.x) > Math.abs(offset.y) * 1.15;
      const turn = horizontalDominant ? (thrown < -needed ? 1 : thrown > needed ? -1 : 0) : 0;
      const target = index === null ? -1 : index + turn;
      const px = Math.min(Math.max((point.x - window.scrollX) / Math.max(window.innerWidth, 1), 0.1), 0.9);
      const py = Math.min(Math.max((point.y - window.scrollY) / Math.max(window.innerHeight, 1), 0.12), 0.88);

      if (turn !== 0 && target >= 0 && target < items.length) {
        release.current = velocity.x;
        if (!reduce) {
          dragPulsedRef.current = true;
          const strength = Math.min(0.95, 0.62 + Math.abs(velocity.x) / 1800);
          emitPulse(px, py, turn, strength);
        }
        onIndexChange(target);
      } else {
        // Elastic rebound against the edge wakes a soft, restrained horizontal wave.
        if (horizontalDominant && !reduce && (Math.abs(offset.x) > 48 || Math.abs(velocity.x) > 420)) {
          const edgeStrength = Math.min(0.45, Math.max(0.28, Math.abs(offset.x) / 200));
          const edgeDir = -Math.sign(offset.x || velocity.x || 1);
          emitPulse(offset.x > 0 ? 0.14 : 0.86, py, edgeDir, edgeStrength);
        }
        settle(x, velocity.x);
      }
    },
    [emitPulse, index, items.length, onClose, onIndexChange, reduce, settle, x, y],
  );

  /**
   * A click beside the photograph closes on pointer devices. On touch screens,
   * tapping slightly outside the image box while attempting a horizontal swipe
   * must never accidentally dismiss the lightbox — touch users close via the
   * explicit close control or a deliberate downward pull.
   */
  const onTap = useCallback(
    (event: MouseEvent | TouchEvent | PointerEvent) => {
      if (
        (typeof TouchEvent !== "undefined" && event instanceof TouchEvent) ||
        ("pointerType" in event && event.pointerType !== "mouse")
      ) {
        return;
      }
      const target = event.target as Element | null;
      if (!target?.closest("[data-lightbox-photo]")) onClose();
    },
    [onClose],
  );

  // Suppress mobile browser left/right bezel back-swipe navigation when swiping
  // horizontally across gallery photographs inside the lightbox stage.
  useEffect(() => {
    if (!open || items.length <= 1) return;
    const stage = stageRef.current;
    if (!stage) return;
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touch) return;
      if (touch.clientX < 28 || touch.clientX > window.innerWidth - 28) {
        event.preventDefault();
      }
    };
    stage.addEventListener("touchstart", onTouchStart, { passive: false });
    return () => stage.removeEventListener("touchstart", onTouchStart);
  }, [open, items.length]);

  /* -------------------------------------------------------------------- */
  /* Escape, arrows, focus trap                                            */
  /* -------------------------------------------------------------------- */
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        goPrev();
        return;
      }

      if (event.key !== "Tab") return;

      const panel = panelRef.current;
      if (!panel) return;

      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [onClose, goNext, goPrev],
  );

  useEffect(() => {
    if (!open) return;
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, handleKeyDown]);

  /* -------------------------------------------------------------------- */
  /* Focus in on open, back to the tile on close                           */
  /* -------------------------------------------------------------------- */
  /*
   * The element to return to is captured when the lightbox opens rather than
   * passed in: the tiles live in a carousel, and a ref per tile would mean
   * threading one through every card for the sake of a single interaction.
   */
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
      // A frame, so the panel is mounted and its controls are focusable.
      const raf = requestAnimationFrame(() => {
        panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
      });
      return () => cancelAnimationFrame(raf);
    }

    /*
     * `preventScroll` matters here. Returning focus to the tile is right for
     * keyboard users, but `focus()` also scrolls that element into view — and
     * on a short screen the tile is often no longer where it was, so closing
     * the lightbox jumped the page by several hundred pixels. Focus moves, the
     * page does not.
     */
    returnFocusRef.current?.focus({ preventScroll: true });
    returnFocusRef.current = null;
  }, [open]);

  /* -------------------------------------------------------------------- */
  /* Variants                                                              */
  /* -------------------------------------------------------------------- */
  const overlay = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: reduce ? { duration: 0.01 } : { duration: 0.24, ease: [0.22, 0.61, 0.36, 1] as const },
    },
    exit: {
      opacity: 0,
      transition: reduce ? { duration: 0.01 } : { duration: 0.18, ease: "easeIn" as const },
    },
  };

  const frame = reduce || morphed
    ? { hidden: { opacity: 1 }, visible: { opacity: 1 }, exit: { opacity: 1 } }
    : {
        hidden: { opacity: 0, scale: 0.97 },
        visible: {
          opacity: 1,
          scale: 1,
          transition: { duration: 0.34, ease: [0.22, 0.61, 0.36, 1] as const },
        },
        exit: { opacity: 0, scale: 0.985, transition: { duration: 0.16 } },
      };

  const copy = instagramContent.lightbox;
  const multiple = items.length > 1;

  if (!portalTarget) return null;

  return createPortal(
    <AnimatePresence>
      {media && index !== null ? (
        <motion.div
          key="media-lightbox"
          className={styles.overlay}
          variants={overlay}
          initial="hidden"
          animate="visible"
          exit="exit"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <motion.div className={styles.backdrop} style={{ opacity: dim }} aria-hidden="true" onClick={onClose}>
            {/* On a phone the photographs slide over the chrome lattice. */}
            <ChromeLattice
              pages={items.length}
              position={standing}
              gap={PAGE_GAP}
              drag={latticeDrag}
              pulse={latticePulse}
            />
          </motion.div>

          <div ref={panelRef} className={styles.panel}>
            <h2 id={titleId} className="sr-only">
              {copy.label}
            </h2>

            <motion.div className={styles.bar} style={{ opacity: chrome }}>
              {multiple ? (
                <p className={styles.counter} aria-hidden="true">
                  <span className="u-index">{pad(index + 1)}</span>
                  <span className={styles.counterTotal}>/ {pad(items.length)}</span>
                </p>
              ) : null}

              <button type="button" className={styles.close} onClick={onClose} aria-label={copy.close}>
                <CloseIcon size={22} />
              </button>
            </motion.div>

            <motion.figure className={styles.figure} variants={frame}>
              {multiple ? (
                <>
                  <button
                    type="button"
                    className={`${styles.nav} ${styles.prev}`}
                    onClick={goPrev}
                    disabled={!hasPrev}
                    aria-label={copy.previous}
                  >
                    <ChevronLeftIcon size={20} />
                  </button>
                  <button
                    type="button"
                    className={`${styles.nav} ${styles.next}`}
                    onClick={goNext}
                    disabled={!hasNext}
                    aria-label={copy.next}
                  >
                    <ChevronRightIcon size={20} />
                  </button>
                </>
              ) : null}

              <div
                ref={stageRef}
                className={styles.stage}
                style={{ "--shape": SHAPE_RATIO[shape], "--page-gap": `${PAGE_GAP}px` } as React.CSSProperties}
              >
                <motion.div
                  className={styles.track}
                  style={{ x, y, scale: pull }}
                  /*
                   * Both axes, locked to whichever the finger takes first:
                   * sideways turns the page, downward lets go of the picture.
                   * Sideways is free only toward a photograph that exists; at
                   * either end of the gallery, and upward, the track resists.
                   */
                  drag={multiple ? true : "y"}
                  dragDirectionLock
                  dragConstraints={{ left: hasNext ? -FREE : 0, right: hasPrev ? FREE : 0, top: 0, bottom: FREE }}
                  dragElastic={{ left: 0.16, right: 0.16, top: 0.08, bottom: 0.16 }}
                  dragMomentum={false}
                  onDragStart={onDragStart}
                  onDirectionLock={onDirectionLock}
                  onDragEnd={onDragEnd}
                  onTap={onTap}
                  data-multiple={multiple ? "" : undefined}
                >
                  {/* The open photograph and its neighbours, keyed by item so a
                      slide that stays on the track keeps its element — and its
                      loaded image — as the page turns. */}
                  {[-1, 0, 1].map((slot) => {
                    const item = items[index + slot];
                    if (!item) return null;
                    return (
                      <div
                        key={item.id}
                        className={styles.slide}
                        style={{ "--slot": slot } as React.CSSProperties}
                        aria-hidden={slot === 0 ? undefined : true}
                      >
                        <MediaImage
                          media={item}
                          shape={shape}
                          current={slot === 0}
                          placeholderFor={placeholderFor}
                          position={index + slot}
                        />
                      </div>
                    );
                  })}
                </motion.div>
              </div>

              {media.captionExcerpt ? (
                <figcaption className={styles.caption}>{media.captionExcerpt}</figcaption>
              ) : null}
            </motion.figure>

            <motion.div className={styles.footer} variants={frame}>
              <motion.div className={styles.footerInner} style={{ opacity: chrome }}>
                <p className={`u-label ${styles.footerEyebrow}`}>
                  <SigilStar size={10} />
                  <span>{copy.ctaEyebrow}</span>
                  <SigilStar size={10} />
                </p>

                <ChromeButton
                  href={media.permalink}
                  external
                  size="md"
                  tracked
                  icon={<InstagramIcon size={19} />}
                  trailing={<ExternalIcon size={14} />}
                >
                  {copy.cta}
                </ChromeButton>
              </motion.div>
            </motion.div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    portalTarget,
  );
}

/**
 * A plain `<img>` rather than `next/image`.
 *
 * Locally exported media already ships the widths the build produced, so there
 * is nothing for the optimizer to do; remote Instagram media comes in a single
 * CDN size, so there is nothing for it to choose between.
 *
 * Its box is the gallery's frame, narrowed or shortened only for a photograph
 * of genuinely different proportions (the one square post among the 4:5s) — so
 * that one shows whole, at the same width as the rest, instead of cropped. The
 * proportions come from the manifest; media from the live API does not say, and
 * takes the frame until the file has loaded and can be asked.
 */
function MediaImage({
  media,
  shape,
  current,
  position,
  placeholderFor,
}: {
  media: InstagramMedia;
  shape: LightboxShape;
  /** The open photograph, as opposed to a neighbour waiting beside it. */
  current: boolean;
  position: number;
  placeholderFor?: (index: number) => string | undefined;
}) {
  const typeLabel = instagramContent.mediaTypeLabels[media.mediaType];
  const alt = media.captionExcerpt
    ? `${typeLabel} su Instagram: ${media.captionExcerpt}`
    : `${typeLabel} pubblicato su Instagram`;

  const frame = SHAPE_RATIO[shape];
  const declared = media.width && media.height ? media.width / media.height : null;
  const [measured, setMeasured] = useState<number | null>(null);
  const own = declared ?? measured ?? frame;
  const ratio = Math.abs(own / frame - 1) < RATIO_TOLERANCE ? frame : own;

  // Read once, as the slide mounts: by then the tile has long been on screen.
  const [placeholder] = useState(() => placeholderFor?.(position));

  return (
    <picture className={styles.picture}>
      {media.srcSet ? (
        <source type="image/webp" srcSet={media.srcSet} sizes={LIGHTBOX_SIZES[shape]} />
      ) : null}
      <img
        src={media.displayUrl}
        alt={alt}
        className={styles.image}
        style={
          {
            "--ratio": ratio,
            backgroundImage: placeholder ? `url(${JSON.stringify(placeholder)})` : undefined,
          } as React.CSSProperties
        }
        width={media.width}
        height={media.height}
        decoding="async"
        draggable={false}
        onLoad={
          declared === null
            ? (event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                if (naturalWidth > 0 && naturalHeight > 0) setMeasured(naturalWidth / naturalHeight);
              }
            : undefined
        }
        data-lightbox-photo=""
        // The gallery hands the shared view-transition name to this image, so
        // the tile that was clicked can fly into it (see InstagramFeed).
        data-lightbox-image={current ? "" : undefined}
      />
    </picture>
  );
}
