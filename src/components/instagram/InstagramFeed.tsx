"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { dropTransform, FORGE, frameClose, prime, stage } from "@/components/animation/motion-kit";
import { warmLatticeNear } from "@/components/chrome3d/lattice";
import { ChromeFrame } from "@/components/ui/ChromeFrame";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/Icons";
import { instagramContent } from "@/content/site-content";
import { instagramFeed } from "@/config/site-config";
import type { InstagramMedia } from "@/lib/instagram/types";

import { InstagramCard } from "./InstagramCard";
import { MediaLightbox } from "./MediaLightbox";
import styles from "./InstagramFeed.module.css";

gsap.registerPlugin(useGSAP, ScrollTrigger);

const pad = (value: number) => String(value).padStart(2, "0");

/*
 * The phone rail's coverflow, in the terms the frame writes it in. `offset` is
 * a card's distance from the middle of the rail in cards, signed.
 */
/** How far a card one place off-centre has turned away, in degrees. */
const FLOW_TURN = 24;
/** How much smaller it is. How much darker is the stylesheet's (`--away`). */
const FLOW_SHRINK = 0.12;
/**
 * How far it is drawn back toward the middle, as a share of a card's width.
 * Turned and shrunk it is a fifth narrower than its slot, which would leave a
 * sliver of it at the screen's edge; pulled in, a proper slice shows — the cue
 * that there is something to swipe to.
 */
const FLOW_TUCK = 0.11;
/** The photograph's travel inside its card, per card of scroll, and the
    enlargement that gives it that much room to move in. */
const FLOW_PARALLAX = 0.04;
const FLOW_OVERSCAN = 1.08;
/** A card counts as arrived within this many pixels of the middle. */
const LOCK_WITHIN = 4;

/** The shared view-transition name the tile and the enlarged photo trade. */
const MORPH = "vt-media";

/** The photograph inside the gallery's `index`th tile. */
function tileImage(list: HTMLElement | null, index: number): HTMLImageElement | null {
  const tile = list?.querySelectorAll<HTMLElement>("[data-media-card]")[index];
  return tile?.querySelector<HTMLImageElement>("img") ?? null;
}

/** Laid out, and at least partly inside the viewport. */
function onScreen(el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  return (
    box.width > 0 &&
    box.height > 0 &&
    box.bottom > 0 &&
    box.right > 0 &&
    box.top < window.innerHeight &&
    box.left < window.innerWidth
  );
}

/** View Transitions available, and motion welcome. */
function canMorph(): boolean {
  return (
    typeof document.startViewTransition === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * A gallery of Instagram media, in one of two compositions.
 *
 * ## `grid` — the feed
 *
 * The whole body of recent work on one wall: two rows across a wide screen,
 * the familiar three-by-three on a phone. It used to be a strip of seven
 * thumbnails 160px wide with the rest hidden behind arrows — the work, which
 * is the point of the page, was the smallest thing on it.
 *
 * It arrives as a cascade from its centre outward, each tile lifted off its
 * foot like a stencil while the photograph develops out of black and white;
 * under a pointer each tile turns toward it and a highlight slides across it.
 *
 * ## `rail` — the collections
 *
 * Stories are 9:16, and a phone is where they are native, so there they run as
 * a horizontal swipe — the browser's own, with its own momentum — dressed as a
 * coverflow: the current card faces the visitor at full size, its neighbours
 * turned away on either side, smaller and dimmer, and each photograph drifts
 * inside its card against the direction of travel, like something seen
 * through a window. When a card comes to rest in the middle its corners close
 * on it and a light crosses it. On a wide screen the rail sits in its chrome
 * frame, can be thrown with the mouse, and the cards lean with the speed of
 * the scroll. Either way they arrive dealt in from the right, like a hand of
 * cards, and the scrubber underneath is a real control: it can be dragged.
 *
 * Both compositions are a single list in the DOM, so there are no duplicate
 * image requests and no hydration mismatches between breakpoints. Scrolling
 * stays native — the controls only scroll the list.
 */
export function InstagramFeed({
  media,
  label = instagramContent.carouselLabel,
  shape = "post",
  variant = "rail",
}: {
  media: InstagramMedia[];
  /** Accessible name for this gallery — each one needs its own. */
  label?: string;
  /**
   * Card proportions. Feed posts are 4:5; the highlights are stories at 9:16,
   * and cropping those into a post-shaped card threw away most of the frame.
   */
  shape?: "post" | "story";
  variant?: "grid" | "rail";
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLUListElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const counterRef = useRef<HTMLSpanElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const isRail = variant === "rail";

  /*
   * Position of the enlarged tile in `media`, or null when nothing is open.
   *
   * An index rather than the item itself, because the lightbox steps through
   * this same list: it needs to know where in the gallery it currently is, not
   * just which picture it is showing.
   */
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  /** True while the open lightbox arrived by morph: its own fade stands down. */
  const [morphed, setMorphed] = useState(false);
  const openIndexRef = useRef<number | null>(null);
  useEffect(() => {
    openIndexRef.current = openIndex;
  }, [openIndex]);

  /*
   * On a phone the lightbox opens onto the chrome lattice, and it opens in a
   * third of a second: the lattice is made ready when the gallery comes near,
   * so that it is there from the first frame.
   */
  useEffect(() => {
    const wrap = wrapRef.current;
    return wrap ? warmLatticeNear(wrap) : undefined;
  }, []);

  /*
   * Opening and closing morph between the tile and the enlarged photograph.
   *
   * With the View Transitions API the browser snapshots the tile, swaps the
   * state, and flies the one picture into the other — size, position and crop.
   * One element at a time may carry the shared name, so it is handed over
   * inside the swap: off the tile, then onto the lightbox image (and back the
   * other way on close). Without the API, or under reduced motion, the state
   * simply changes and the lightbox's own fade plays.
   */
  const openLightbox = useCallback((index: number) => {
    const tile = tileImage(scrollerRef.current, index);
    if (!tile || !canMorph()) {
      setMorphed(false);
      setOpenIndex(index);
      return;
    }
    tile.style.viewTransitionName = MORPH;
    const transition = document.startViewTransition(() => {
      tile.style.viewTransitionName = "";
      flushSync(() => {
        setMorphed(true);
        setOpenIndex(index);
      });
      const shown = document.querySelector<HTMLElement>("[data-lightbox-image]");
      if (shown) shown.style.viewTransitionName = MORPH;
    });
    void transition.finished.finally(() => {
      document.querySelector<HTMLElement>("[data-lightbox-image]")?.style.removeProperty("view-transition-name");
    });
  }, []);

  const closeLightbox = useCallback(() => {
    const index = openIndexRef.current;
    const shown = document.querySelector<HTMLElement>("[data-lightbox-image]");
    const tile = index === null ? null : tileImage(scrollerRef.current, index);
    // A tile that is not laid out (hidden past the phone grid) or not on
    // screen has no box worth landing in; it closes plainly. Flown there
    // regardless, the photograph shot off the edge of the screen.
    if (!tile || !shown || !onScreen(tile) || !canMorph()) {
      setOpenIndex(null);
      return;
    }
    shown.style.viewTransitionName = MORPH;
    const transition = document.startViewTransition(() => {
      shown.style.viewTransitionName = "";
      tile.style.viewTransitionName = MORPH;
      flushSync(() => setOpenIndex(null));
    });
    void transition.finished.finally(() => {
      tile.style.removeProperty("view-transition-name");
    });
  }, []);

  /*
   * The rail keeps up with the lightbox.
   *
   * Stepping through the enlarged photographs moves the rail underneath to the
   * same card — unseen, behind the backdrop — so that closing lands the
   * photograph on a card that is on screen, and the visitor is left where they
   * got to rather than where they started.
   */
  const stepLightbox = useCallback(
    (index: number) => {
      setOpenIndex(index);
      const scroller = scrollerRef.current;
      const item = scroller?.children[index] as HTMLElement | undefined;
      if (!isRail || !scroller || !item) return;

      const frame = scroller.getBoundingClientRect();
      const box = item.getBoundingClientRect();
      const start = box.left - frame.left + scroller.scrollLeft;
      if (window.matchMedia("(max-width: 1023px)").matches) {
        // Phone: one card at a time, centred.
        scroller.scrollTo({ left: start + box.width / 2 - scroller.clientWidth / 2, behavior: "instant" });
      } else if (box.left < frame.left || box.right > frame.right) {
        // Wide: only when it has left the frame, and then to its leading edge.
        scroller.scrollTo({ left: start, behavior: "instant" });
      }
    },
    [isRail],
  );

  /** What a tile is showing right now, to stand in for the larger file. */
  const tileSource = useCallback((index: number) => {
    const image = tileImage(scrollerRef.current, index);
    return image && image.complete && image.naturalWidth > 0 ? image.currentSrc : undefined;
  }, []);

  /*
   * Grid columns on a wide screen: two full rows, never a ragged third. Ten
   * posts make five columns of two; twelve make six. An odd count drops the
   * last post rather than leaving a hole in the wall.
   */
  const wideColumns = Math.max(2, Math.min(6, Math.floor(media.length / 2)));
  const wideCount = wideColumns * 2;

  /* ---------------------------------------------------------------------- */
  /* Arrival, tilt, and the rail's live state                                */
  /*                                                                         */
  /* Everything that moves here moves by transform or opacity, on layers the */
  /* compositor can shift without repainting a photograph. The first cut     */
  /* animated clip-paths and colour filters on the images, and read every    */
  /* card's position on every scroll frame: Chrome's trace showed thirty     */
  /* times the image repaints and ten times the layouts of the page before   */
  /* it, which is what read as a stutter while scrolling.                    */
  /* ---------------------------------------------------------------------- */
  useGSAP(
    () => {
      const wrap = wrapRef.current;
      const scroller = scrollerRef.current;
      if (!wrap || !scroller) return;

      const items = gsap.utils.toArray<HTMLElement>("[data-stagger]", scroller);
      const cards = items.map((item) => item.firstElementChild as HTMLElement | null);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const narrow = window.matchMedia("(max-width: 1023px)");
      const part = (item: HTMLElement, selector: string) => item.querySelector<HTMLElement>(selector);

      /* ---- Arrival ------------------------------------------------------- */
      if (reduce) {
        wrap.setAttribute("data-inview", "");
      } else {
        // The frame's brackets close on the gallery as the cards arrive.
        const frame = wrap.querySelector(".chrome-frame");
        const close = frame ? frameClose(frame) : null;

        ScrollTrigger.create({
          trigger: wrap,
          start: "top 86%",
          once: true,
          onEnter: () => {
            close?.play();
            const shown = items.filter((item) => item.offsetParent !== null);
            const own = (selector: string) =>
              shown.map((item) => part(item, selector)).filter((el): el is HTMLElement => el !== null);
            const tiles = own("[data-media-card]");
            const photos = own("img");
            const veils = own("[data-veil]");

            // Read everything that will move before writing anything: started
            // one by one inside the frames, each tween read its card back.
            prime([...shown, ...tiles, ...photos]);
            // From here on, writes only — and each tween is a plain `to` from
            // a state set up front (see `stage`).

            // Marked first: when the inline values are cleared at the end, the
            // staging rule must already be letting the cards show.
            wrap.setAttribute("data-inview", "");

            // The photographs carry a CSS transition on `transform` for their
            // hover zoom. Left on, every frame GSAP wrote restarted it — four
            // thousand restarted transitions in one scroll — and the zoom-out
            // trailed a second behind the animation. Off for the arrival, back
            // on when each photograph lands.
            photos.forEach((photo) => {
              photo.style.transition = "none";
            });
            // Handing a photograph back to its CSS: the inline transform goes
            // now, the transition only a frame later. Restored together, the
            // transition saw the transform change — GSAP's final scale(1) to
            // the stylesheet's scale(1.001) — and ran a second-long, invisible
            // transition on every photograph, re-styled on every frame.
            const land = (photo: HTMLElement) => {
              dropTransform([photo]);
              requestAnimationFrame(() => photo.style.removeProperty("transition"));
            };

            if (isRail) {
              /*
               * Snapping is suspended while the hand is dealt. The cards are the
               * rail's snap points, and the browser keeps a snapped rail on its
               * card: as each card swept in from the right, the rail scrolled
               * after it — up to 200px — and fought the deal frame by frame.
               */
              scroller.style.scrollSnapType = "none";
              const deal = (index: number) => Math.min(index, 6) * 0.08;
              stage(shown, { x: 170, rotationY: -42, transformPerspective: 1100 }, { opacity: 0, origin: "0% 50%" });
              stage(photos, { scale: 1.28 });
              veils.forEach((veil) => {
                veil.style.opacity = "0.8";
                veil.style.willChange = "opacity";
              });
              shown.forEach((item, index) => {
                const photo = part(item, "img");
                const veil = part(item, "[data-veil]");
                const delay = deal(index);
                const last = index === shown.length - 1;
                gsap.to(
                  item,
                  {
                    opacity: 1,
                    x: 0,
                    rotationY: 0,
                    duration: 1.5,
                    // Cards beyond the first few are off to the right; they
                    // need no extra wait of their own.
                    delay,
                    ease: FORGE,
                    onComplete: () => {
                      dropTransform([item]);
                      item.style.removeProperty("opacity");
                      // The last card down lands last: the rail snaps again.
                      if (last) scroller.style.removeProperty("scroll-snap-type");
                    },
                  },
                );
                if (photo) {
                  gsap.to(photo, { scale: 1, duration: 1.9, delay, ease: FORGE, onComplete: () => land(photo) });
                }
                if (veil) {
                  gsap.to(veil, {
                    opacity: 0,
                    duration: 1.5,
                    delay,
                    ease: "power2.out",
                    clearProps: "opacity,willChange",
                  });
                }
              });
              return;
            }

            /*
             * The wall: a curtain from the centre outward. Each slot clips its
             * own card while the card rises into it and the photograph settles
             * the other way, out of a dark veil — a stencil lifting off, done
             * in transforms alone (a clip-path wipe repaints every frame).
             */
            const cascade = { each: 0.065, grid: "auto" as const, from: "center" as const };
            shown.forEach((item) => {
              item.style.overflow = "hidden";
            });
            veils.forEach((veil) => {
              veil.style.opacity = "0.85";
              veil.style.willChange = "opacity";
            });
            stage(tiles, { yPercent: 102 });
            stage(photos, { yPercent: -30, scale: 1.3 });
            gsap.to(
              tiles,
              {
                yPercent: 0,
                duration: 1.3,
                ease: FORGE,
                stagger: {
                  ...cascade,
                  // Each slot stops clipping as soon as its own card has landed.
                  onComplete(this: gsap.core.Tween) {
                    const card = this.targets()[0] as HTMLElement;
                    dropTransform([card]);
                    card.parentElement?.style.removeProperty("overflow");
                  },
                },
                // The wall is up: a light runs across it, tile by tile, and
                // from here the tiles answer a press (see the stylesheet —
                // neither may start while these transforms are being written).
                onComplete: () => wrap.setAttribute("data-arrived", ""),
              },
            );
            gsap.to(
              photos,
              {
                yPercent: 0,
                scale: 1,
                duration: 1.7,
                ease: FORGE,
                stagger: {
                  ...cascade,
                  onComplete(this: gsap.core.Tween) {
                    land(this.targets()[0] as HTMLElement);
                  },
                },
              },
            );
            gsap.to(veils, {
              opacity: 0,
              duration: 1.6,
              ease: "power2.out",
              stagger: cascade,
              clearProps: "opacity,willChange",
            });
          },
        });
      }

      /* ---- Grid: tiles turn toward the pointer --------------------------- */
      /*                                                                      */
      /* The highlight is a disc of light moved by transform over the photo,  */
      /* not a gradient re-centred by custom property: re-centring repainted  */
      /* the photograph under it on every mouse move.                         */
      /* ---------------------------------------------------------------------- */
      if (!isRail && !reduce && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
        type Tilt = { x: (value: number) => void; y: (value: number) => void };
        const tilts = new Map<HTMLElement, Tilt>();
        let current: HTMLElement | null = null;

        const tiltFor = (card: HTMLElement): Tilt => {
          let tilt = tilts.get(card);
          if (!tilt) {
            gsap.set(card, { transformPerspective: 700 });
            tilt = {
              x: gsap.quickTo(card, "rotationX", { duration: 0.7, ease: "power3" }),
              y: gsap.quickTo(card, "rotationY", { duration: 0.7, ease: "power3" }),
            };
            tilts.set(card, tilt);
          }
          return tilt;
        };
        const settle = (card: HTMLElement) => {
          const tilt = tiltFor(card);
          tilt.x(0);
          tilt.y(0);
        };

        const onMove = (event: PointerEvent) => {
          const card = (event.target as Element).closest<HTMLElement>("[data-media-card]");
          if (card !== current) {
            if (current) settle(current);
            current = card;
          }
          if (!card) return;
          const box = card.getBoundingClientRect();
          const nx = (event.clientX - box.left) / box.width;
          const ny = (event.clientY - box.top) / box.height;
          const tilt = tiltFor(card);
          tilt.y((nx - 0.5) * 16);
          tilt.x(-(ny - 0.5) * 16);
          const sheen = card.querySelector<HTMLElement>("[data-sheen]");
          // The disc is twice the tile; half its travel lands its centre on the pointer.
          if (sheen) sheen.style.transform = `translate3d(${((nx - 0.5) * 50).toFixed(2)}%, ${((ny - 0.5) * 50).toFixed(2)}%, 0)`;
        };
        const onLeave = () => {
          if (current) settle(current);
          current = null;
        };

        scroller.addEventListener("pointermove", onMove, { passive: true });
        scroller.addEventListener("pointerleave", onLeave);
        return () => {
          scroller.removeEventListener("pointermove", onMove);
          scroller.removeEventListener("pointerleave", onLeave);
        };
      }

      if (!isRail) return;

      /* ---- Rail: scrubber, count, focus, lean ---------------------------- */
      /*                                                                      */
      /* Geometry is measured once per resize and the scroll position does    */
      /* the rest — no element is measured during a scroll. Each card's       */
      /* transform is written directly, and only when it changes; while the   */
      /* rail is on screen its cards hold their own layers, so the compositor */
      /* moves them without repainting their photographs.                     */
      /* ---------------------------------------------------------------------- */
      const lean = { deg: 0 };
      // The photograph's own wrapper: the parallax moves that, and leaves the
      // image itself to the arrival and to the hover zoom.
      const pictures = items.map((item) => item.querySelector<HTMLElement>("picture"));
      const ticks = Array.from(trackRef.current?.querySelectorAll<HTMLElement>("i") ?? []);
      let centers: number[] = [];
      let cardWidth = 1;
      let step = 1;
      let gap = 0;
      let trackWidth = 0;
      // The scroll position, as the last scroll event read it, and the rail's
      // extent, as the last measure did: the frame reads nothing from the
      // page. Read there, after the page's other animations had written
      // theirs, each of these cost a full style and layout pass.
      let left = scroller.scrollLeft;
      let view = 1;
      let total = 1;
      const written: string[] = [];
      let raf = 0;
      let shownCount = 0;
      /** The card at rest in the middle of a phone's rail, or -1. */
      let active = -1;

      const measure = () => {
        const box = scroller.getBoundingClientRect();
        left = scroller.scrollLeft;
        view = scroller.clientWidth;
        total = scroller.scrollWidth;
        gap = Number.parseFloat(getComputedStyle(scroller).columnGap) || 0;
        centers = items.map((item) => {
          const r = item.getBoundingClientRect();
          return r.left - box.left + left + r.width / 2;
        });
        cardWidth = items[0]?.offsetWidth || 1;
        step = cardWidth + gap;
        trackWidth = trackRef.current?.clientWidth ?? 0;
      };

      const setActive = (index: number) => {
        if (index === active) return;
        items[active]?.removeAttribute("data-active");
        active = index;
        items[index]?.setAttribute("data-active", "");
      };

      const frame = () => {
        raf = 0;
        setCanScrollLeft(left > 4);
        setCanScrollRight(left < total - view - 4);

        const thumb = thumbRef.current;
        if (thumb && total > 0) {
          thumb.style.transform = `translate3d(${((left / total) * trackWidth).toFixed(1)}px, 0, 0) scaleX(${Math.min(1, view / total).toFixed(4)})`;
        }

        const phone = narrow.matches;
        const flow = phone && !reduce;
        const middle = left + view / 2;
        let nearest = 0;
        let nearestDistance = Infinity;
        cards.forEach((card, index) => {
          if (!card) return;
          const fromMiddle = (centers[index] ?? 0) - middle;
          const distance = Math.abs(fromMiddle);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearest = index;
          }

          let next: string;
          if (flow) {
            // Past a card and a half everything is the same card seen edge-on,
            // so most of a long rail is written once and never again.
            const offset = gsap.utils.clamp(-1.5, 1.5, fromMiddle / step);
            const away = Math.min(1, Math.abs(offset));
            const side = Math.sign(offset);
            /*
             * A card off the middle is darkened, not faded. Faded, the page's
             * chrome backdrop showed straight through the photograph — bright
             * lines across someone's drawing. `--away` drives a dark veil over
             * the card instead (see the stylesheet), and the card stays solid.
             */
            next =
              `perspective(900px) translate3d(${(-side * away * FLOW_TUCK * cardWidth).toFixed(1)}px, 0, 0) ` +
              `rotateY(${(side * away * FLOW_TURN).toFixed(2)}deg) scale(${(1 - FLOW_SHRINK * away).toFixed(3)})` +
              `|1|translate3d(${(-offset * FLOW_PARALLAX * cardWidth).toFixed(1)}px, 0, 0) scale(${FLOW_OVERSCAN})` +
              `|${away.toFixed(3)}`;
          } else {
            // The card nearest the middle is in focus; its neighbours fall off.
            const focus = phone ? Math.max(0, 1 - distance / (cardWidth * 1.05)) : 1;
            next = `scale(${(0.86 + 0.14 * focus).toFixed(3)}) skewX(${lean.deg.toFixed(2)}deg)|${(0.42 + 0.58 * focus).toFixed(3)}||0`;
          }
          if (written[index] === next) return;
          written[index] = next;
          const [transform, opacity, drift, away] = next.split("|");
          card.style.transform = transform;
          card.style.opacity = opacity;
          card.style.setProperty("--away", away);
          const picture = pictures[index];
          if (picture) picture.style.transform = drift;
        });

        // A card that has been moved off the middle is no longer the one at rest.
        if (active >= 0 && Math.abs((centers[active] ?? 0) - middle) > LOCK_WITHIN * 2) setActive(-1);

        // Phone: the card in the middle. Wide screen: how many have been
        // brought fully into view so far — N cards fit when N·step − gap is
        // inside the scrolled edge; the extra pixel absorbs fluid widths.
        const value = phone
          ? nearest + 1
          : Math.min(items.length, Math.max(1, Math.floor((left + view + gap + 1) / step)));
        if (value !== shownCount) {
          const counter = counterRef.current;
          if (counter) {
            counter.textContent = pad(value);
            // The new figure rolls up into place — not on the first write.
            if (shownCount !== 0 && !reduce) {
              counter.animate(
                [
                  { transform: "translate3d(0, 55%, 0)", opacity: 0 },
                  { transform: "translate3d(0, 0, 0)", opacity: 1 },
                ],
                { duration: 320, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
              );
            }
          }
          const track = trackRef.current;
          if (track) {
            track.setAttribute("aria-valuenow", String(value));
            track.setAttribute("aria-valuetext", `${pad(value)} / ${pad(items.length)}`);
          }
          shownCount = value;
        }
      };
      const request = () => {
        if (!raf) raf = requestAnimationFrame(frame);
      };

      /*
       * Arrival in the middle. Once the rail has stopped with a card centred,
       * that card is marked, and the stylesheet does the rest: its corners
       * close on it and a light crosses the photograph. Only on a phone, where
       * there is one card in the middle to speak of.
       */
      let rest = 0;
      const lock = () => {
        if (!narrow.matches || reduce) return setActive(-1);
        const middle = left + view / 2;
        let nearest = -1;
        let nearestDistance = LOCK_WITHIN;
        centers.forEach((center, index) => {
          const distance = Math.abs(center - middle);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearest = index;
          }
        });
        setActive(nearest);
      };

      const remeasure = () => {
        measure();
        // One mark on the scrubber per card, where that card sits in the rail.
        ticks.forEach((tick, index) => {
          tick.style.left = `${(((centers[index] ?? 0) / total) * 100).toFixed(3)}%`;
        });
        written.length = 0;
        request();
        lock();
      };

      const leanTo = gsap.quickTo(lean, "deg", { duration: 0.55, ease: "power3", onUpdate: request });
      let lastLeft = scroller.scrollLeft;
      let lastTime = performance.now();
      let release = 0;

      const onScroll = () => {
        left = scroller.scrollLeft;
        request();
        // No `scrollend` everywhere yet: a pause in the scroll events stands in.
        window.clearTimeout(rest);
        rest = window.setTimeout(lock, 140);
        if (reduce || narrow.matches) return;
        // Lean with the speed of the scroll, and straighten when it stops.
        const now = performance.now();
        const velocity = (left - lastLeft) / Math.max(16, now - lastTime);
        lastLeft = left;
        lastTime = now;
        leanTo(gsap.utils.clamp(-7, 7, -velocity * 6));
        window.clearTimeout(release);
        release = window.setTimeout(() => leanTo(0), 90);
      };
      const onScrollEnd = () => {
        window.clearTimeout(rest);
        left = scroller.scrollLeft;
        lock();
      };

      // Layers only while the rail is near the screen: a dozen cards each in
      // three rails would otherwise all hold GPU memory for the whole visit.
      const live = new IntersectionObserver(
        ([entry]) => {
          if (entry.isIntersecting) wrap.setAttribute("data-live", "");
          else wrap.removeAttribute("data-live");
        },
        { rootMargin: "200px 0px" },
      );
      live.observe(wrap);

      remeasure();
      scroller.addEventListener("scroll", onScroll, { passive: true });
      scroller.addEventListener("scrollend", onScrollEnd);
      const observer = new ResizeObserver(remeasure);
      observer.observe(scroller);
      narrow.addEventListener("change", remeasure);

      return () => {
        cancelAnimationFrame(raf);
        window.clearTimeout(release);
        window.clearTimeout(rest);
        scroller.removeEventListener("scroll", onScroll);
        scroller.removeEventListener("scrollend", onScrollEnd);
        observer.disconnect();
        live.disconnect();
        narrow.removeEventListener("change", remeasure);
        setActive(-1);
      };
    },
    { scope: wrapRef, dependencies: [isRail, media.length] },
  );

  /* ---------------------------------------------------------------------- */
  /* Rail controls                                                           */
  /* ---------------------------------------------------------------------- */
  const stepOf = (el: HTMLElement) => {
    const card = el.querySelector<HTMLElement>("li");
    const gap = Number.parseFloat(getComputedStyle(el).columnGap) || 0;
    return card ? card.offsetWidth + gap : el.clientWidth * 0.6;
  };

  const scrollByCards = useCallback((direction: 1 | -1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = stepOf(el);
    // Two cards at a time on a wide screen, where five or six are in view.
    const count = el.clientWidth > step * 3 ? 2 : 1;
    el.scrollBy({ left: step * direction * count, behavior: "smooth" });
  }, []);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        scrollByCards(1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        scrollByCards(-1);
      } else if (event.key === "Home" || event.key === "End") {
        const el = scrollerRef.current;
        if (!el) return;
        event.preventDefault();
        el.scrollTo({ left: event.key === "Home" ? 0 : el.scrollWidth, behavior: "smooth" });
      }
    },
    [scrollByCards],
  );

  /* ---------------------------------------------------------------------- */
  /* The scrubber is a control                                               */
  /*                                                                         */
  /* It was a picture of a scrollbar. It now is one: press anywhere on it    */
  /* and the rail goes there, drag and the rail follows the finger across    */
  /* the whole gallery, let go and it comes to rest on the nearest card.     */
  /* Snapping is off for as long as it is held — the rail would otherwise    */
  /* fight every position between two cards — and back on once it has        */
  /* settled on one, where there is nothing left for snapping to correct.    */
  /* ---------------------------------------------------------------------- */
  const scrub = useRef({
    pending: false,
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    moved: false,
  });

  const scrubTo = (clientX: number) => {
    const el = scrollerRef.current;
    const track = trackRef.current;
    if (!el || !track) return;
    const box = track.getBoundingClientRect();
    const at = gsap.utils.clamp(0, 1, (clientX - box.left) / Math.max(1, box.width));
    // The scrubber is a map of the whole rail: bring that point of it to the middle.
    el.scrollLeft = at * el.scrollWidth - el.clientWidth / 2;
  };

  const beginScrub = (target: HTMLDivElement, pointerId: number, clientX: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    try {
      target.setPointerCapture(pointerId);
    } catch {}
    gsap.killTweensOf(el, "scrollLeft");
    el.style.scrollSnapType = "none";
    scrub.current.active = true;
    scrub.current.pending = false;
    scrubTo(clientX);
  };

  const onScrubDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    if (!el || event.button !== 0) return;
    if (event.pointerType === "touch") {
      // Do not capture touch on down: let vertical page scrolling pass through
      // freely if the visitor's thumb moves downward across the 44px scrubber row.
      scrub.current = {
        pending: true,
        active: false,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
      };
      return;
    }
    scrub.current = {
      pending: false,
      active: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    beginScrub(event.currentTarget, event.pointerId, event.clientX);
  };

  const onScrubMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = scrub.current;
    if (state.active) {
      scrubTo(event.clientX);
      return;
    }
    if (!state.pending || event.pointerId !== state.pointerId) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (Math.abs(dy) > 7 && Math.abs(dy) >= Math.abs(dx)) {
      // Vertical scroll intent: release immediately so the page scrolls naturally.
      state.pending = false;
      return;
    }
    if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      state.moved = true;
      beginScrub(event.currentTarget, event.pointerId, event.clientX);
    }
  };

  const onScrubEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    const state = scrub.current;
    if (state.pending && !state.active && event.type === "pointerup" && el) {
      // Clean tap on the scrubber jumps to that card without blocking vertical scrolls.
      state.pending = false;
      gsap.killTweensOf(el, "scrollLeft");
      el.style.scrollSnapType = "none";
      scrubTo(event.clientX);
      state.active = true;
    } else {
      state.pending = false;
    }
    if (!state.active || !el) return;
    state.active = false;
    const step = stepOf(el);
    const max = el.scrollWidth - el.clientWidth;
    const target = gsap.utils.clamp(0, max, Math.round(el.scrollLeft / step) * step);
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    gsap.to(el, {
      scrollLeft: target,
      duration: reduce ? 0 : 0.45,
      ease: "power3.out",
      onComplete: () => {
        el.style.scrollSnapType = "";
      },
    });
  };

  /* ---------------------------------------------------------------------- */
  /* Pointer drag with a throw — desktop only; touch keeps native scrolling  */
  /*                                                                         */
  /* Snapping is suspended while the rail is held and thrown, and the throw  */
  /* is aimed at a card boundary, so when snapping returns there is nothing  */
  /* left for it to correct.                                                 */
  /* ---------------------------------------------------------------------- */
  const drag = useRef({ active: false, startX: 0, startScroll: 0, moved: false, lastX: 0, lastTime: 0, velocity: 0 });

  const onPointerDown = (event: React.PointerEvent<HTMLUListElement>) => {
    if (!isRail || event.pointerType === "touch" || event.button !== 0) return;
    const el = scrollerRef.current;
    if (!el) return;
    gsap.killTweensOf(el, "scrollLeft");
    el.style.scrollSnapType = "none";
    drag.current = {
      active: true,
      startX: event.clientX,
      startScroll: el.scrollLeft,
      moved: false,
      lastX: event.clientX,
      lastTime: performance.now(),
      velocity: 0,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLUListElement>) => {
    const el = scrollerRef.current;
    const state = drag.current;
    if (!state.active || !el) return;
    const dx = event.clientX - state.startX;
    if (Math.abs(dx) > 4) state.moved = true;
    el.scrollLeft = state.startScroll - dx;
    const now = performance.now();
    state.velocity = (event.clientX - state.lastX) / Math.max(8, now - state.lastTime);
    state.lastX = event.clientX;
    state.lastTime = now;
  };

  const endDrag = () => {
    const el = scrollerRef.current;
    const state = drag.current;
    if (!state.active || !el) return;
    state.active = false;

    const restoreSnap = () => {
      el.style.scrollSnapType = "";
    };
    if (!state.moved) return restoreSnap();

    const step = stepOf(el);
    const max = el.scrollWidth - el.clientWidth;
    const thrown = el.scrollLeft - state.velocity * 380;
    const target = gsap.utils.clamp(0, max, Math.round(thrown / step) * step);
    gsap.to(el, { scrollLeft: target, duration: 1.1, ease: "expo.out", onComplete: restoreSnap });
  };

  // Suppress the click that ends a drag so dragging never opens a post.
  const onClickCapture = (event: React.MouseEvent<HTMLUListElement>) => {
    if (drag.current.moved) {
      event.preventDefault();
      event.stopPropagation();
      drag.current.moved = false;
    }
  };

  const sizes = isRail
    ? "(max-width: 639px) 78vw, (max-width: 1023px) 37vw, 250px"
    : "(max-width: 719px) 31vw, (max-width: 1023px) 19vw, 230px";

  return (
    /* The controls live OUTSIDE the chrome frame: the frame's clip-path would
       otherwise cut them where they meet its edge. */
    <div
      ref={wrapRef}
      className={[
        styles.wrap,
        isRail ? styles.rail : styles.grid,
        shape === "story" ? styles.story : styles.post,
      ].join(" ")}
      style={{ "--cols-wide": wideColumns } as React.CSSProperties}
      data-gallery=""
    >
      <ChromeFrame metal notch={16} className={styles.frame} innerClassName={styles.frameInner} nodes brackets>
        <ul
          ref={scrollerRef}
          className={styles.scroller}
          aria-label={label}
          tabIndex={isRail ? 0 : undefined}
          onKeyDown={isRail ? onKeyDown : undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerLeave={endDrag}
          onPointerCancel={endDrag}
          onClickCapture={onClickCapture}
          data-cursor={isRail ? "drag" : undefined}
        >
          {media.map((item, index) => (
            <li
              key={item.id}
              className={styles.item}
              style={{ "--i": index } as React.CSSProperties}
              data-stagger=""
              data-beyond-grid={index >= instagramFeed.mobileGridCount ? "" : undefined}
              data-beyond-wide={index >= wideCount ? "" : undefined}
            >
              <InstagramCard
                media={item}
                showCaption
                sizes={sizes}
                priority={index < 3}
                onOpen={() => openLightbox(index)}
              />
            </li>
          ))}
        </ul>
      </ChromeFrame>

      {isRail ? (
        <div className={styles.controls}>
          <div
            ref={trackRef}
            className={styles.track}
            role="slider"
            tabIndex={0}
            aria-label={label}
            aria-orientation="horizontal"
            aria-valuemin={1}
            aria-valuemax={media.length}
            // Kept current by the rail itself as it scrolls (see `frame`).
            aria-valuenow={1}
            aria-valuetext={`${pad(1)} / ${pad(media.length)}`}
            onKeyDown={onKeyDown}
            onPointerDown={onScrubDown}
            onPointerMove={onScrubMove}
            onPointerUp={onScrubEnd}
            onPointerCancel={onScrubEnd}
            data-cursor="drag"
          >
            <span className={styles.ticks} aria-hidden="true">
              {media.map((item) => (
                <i key={item.id} />
              ))}
            </span>
            <span ref={thumbRef} className={styles.thumb} />
          </div>

          <span className={styles.count} aria-hidden="true">
            <span ref={counterRef} className="u-index">
              {pad(1)}
            </span>
            <span className={styles.countTotal}>/ {pad(media.length)}</span>
          </span>

          <span className={styles.arrows}>
            <button
              type="button"
              className={styles.control}
              onClick={() => scrollByCards(-1)}
              aria-label={instagramContent.previousLabel}
              disabled={!canScrollLeft}
            >
              <ChevronLeftIcon size={18} />
            </button>
            <button
              type="button"
              className={styles.control}
              onClick={() => scrollByCards(1)}
              aria-label={instagramContent.nextLabel}
              disabled={!canScrollRight}
            >
              <ChevronRightIcon size={18} />
            </button>
          </span>
        </div>
      ) : null}

      <MediaLightbox
        items={media}
        index={openIndex}
        onIndexChange={stepLightbox}
        onClose={closeLightbox}
        morphed={morphed}
        shape={shape}
        placeholderFor={tileSource}
      />
    </div>
  );
}
