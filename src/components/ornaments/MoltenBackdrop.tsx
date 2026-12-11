"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import MoltenMetal from "@/components/animation/molten/MoltenMetal";
import { onIntroDone } from "@/lib/intro-timing";

import styles from "./MoltenBackdrop.module.css";

/**
 * Purple molten light flowing through the metal of the backdrop.
 *
 * ## How it is composited
 *
 * The requirement is colour-dodge through a luminance matte, and the matte has
 * to come from the artwork rather than from anything on top of it. Three layers
 * inside one isolated group do that:
 *
 *   1. the WebGL field — viewport-sized, drawing the molten pattern
 *   2. a second copy of the backdrop strip, blended `multiply` over it
 *   3. the group itself, blended `color-dodge` onto the painted backdrop
 *
 * Multiplying by the artwork *is* the matte, and its response is exactly the
 * soft one asked for rather than a threshold: black areas multiply the field to
 * nothing and dodge by nothing, dim greys let a trace through, and the bright
 * chrome carries it at full strength. There is no cutoff anywhere in that
 * chain.
 *
 * The matte is opaque black behind the plates, so the feathered joins between
 * them cannot leak an unmatted band — a transparent matte would composite as
 * *no* multiply rather than as a multiply by zero.
 *
 * ## Why a second copy of the strip rather than a mask
 *
 * The backdrop is not one image. It is fourteen plates stacked into a column,
 * each stretched to its own share of the document, overlapping its neighbours
 * by a feather that changes with the viewport, and the whole column drifts on a
 * parallax. A CSS mask reproducing that would be a second set of magic numbers
 * to keep in step with the first, and it would drift the day either changed.
 *
 * Rendering the same component again cannot drift: the matte is laid out by the
 * same CSS, from the same assets, at the same breakpoints — and because it
 * carries the same `data-backdrop-strip` hook, the *same* parallax tween moves
 * both. Alignment is not maintained, it is structural. The duplicate costs no
 * network: every URL is already in cache from the painted strip.
 *
 * That shared tween is why the matte is in the document from the first render
 * rather than appearing with the canvas. `ScrollAnimations` collects the strips
 * once, on mount; a matte that arrived later was simply not in the tween, and
 * sat still while the artwork beneath it drifted half a screen away. Giving the
 * matte its own second tween would have re-introduced the same risk by another
 * route — two scrubbed timelines converging separately are not guaranteed to
 * agree frame by frame, and this pair has to agree exactly.
 *
 * Nothing is visible before the intro ends regardless: the group is at zero
 * opacity, and the WebGL field is what actually waits.
 *
 * ## Cost
 *
 * The canvas is viewport-sized and stays that way — a page this long would
 * otherwise mean a render target several times the height of the screen, which
 * is exactly what a phone cannot afford. It is positioned to the viewport each
 * frame instead, one composited transform, while the matte scrolls with the
 * document underneath it.
 *
 * ## When it appears
 *
 * Never during the opening clip. It mounts on `vt:intro-done` — the moment the
 * overlay leaves, which every ending shares, including the skip button — and
 * then fades up over two seconds. Mounting rather than merely revealing means
 * the motion starts when the visitor first sees it, and that nothing is running
 * behind the video.
 *
 * Under `prefers-reduced-motion` it never mounts at all: a perpetually moving
 * background is precisely what that preference asks not to be shown.
 */
/* ==========================================================================
   EVERY DIAL FOR THIS EFFECT IS IN THIS FILE, IN THESE TWO BLOCKS.
   Nothing else needs editing to change how it looks.
   ========================================================================== */

/**
 * The field itself — what the shader draws, before any compositing.
 *
 * The supplied preset, with one deliberate departure: `speed`. At the preset's
 * 0.35 the field was measurably almost still, so it was raised until the motion
 * reads as flowing. The palette is untouched.
 *
 * Worth knowing if you tune these:
 *
 *   speed       how fast the field flows. 0.35 was invisible, 0.8 reads well.
 *   brightness  how hot the field is before the matte. Raising this brightens
 *               the whole effect but pushes the hot cores to white sooner,
 *               because colour-dodge clips — that is where the purple is lost.
 *   glow        gain on the filaments. Similar effect to brightness, but
 *               concentrated in the threads rather than spread over the field.
 *   scale       zoom. Higher means finer, busier filaments.
 *   coreSize    thickness of the bright cores.
 */
const MOLTEN = {
  color1: "#1d0092",
  color2: "#ffb1fd",
  color3: "#fff0ff",
  speed: 1.5,
  scale: 8,
  detail: 3,
  glow: 2,
  coreSize: 0.13,
  swirl: 1,
  fold: -0.2,
  blackPoint: 0.02,
  brightness: 2,
  colorMode: "molten",
  grain: false,
  grainIntensity: 0,
  // No pointer tracking: the field does not follow anything around.
  mouseInteraction: false,
  mouseStrength: 0,
  opacity: 1,
  scrollBoost: 1.8,
} as const;

/** Extra directional drift and filament glow on phones while scrolling. */
const MOLTEN_MOBILE_SCROLL = {
  drift: 0.52,
  glow: 0.28,
} as const;

/**
 * The compositing — how much of that field survives contact with the artwork.
 *
 * This is the block to reach for when the effect feels too weak or too strong
 * overall, rather than the shader above.
 *
 *   --molten-opacity        strength of the whole layer over the page.
 *
 *   --molten-matte-gain     how much of the artwork's luminance the matte lets
 *                           through. THE MAIN DIAL. It is a plain multiply, so
 *                           raising it makes the effect more present everywhere
 *                           it already appears without ever lifting it off the
 *                           black — pure black times anything is still black.
 *
 *   --molten-matte-contrast shape of the matte's response. Was 1.18, which is
 *                           what made the blend feel heavy: this artwork sits
 *                           almost entirely below mid-grey, and contrast above
 *                           1 pushes everything below mid-grey *down*, so the
 *                           matte was choking the effect exactly where it had
 *                           room to breathe. Keep this at 1 or above — going
 *                           below lifts black off zero and the purple starts
 *                           hazing the empty areas, which is the one thing the
 *                           matte exists to prevent.
 */
const COMPOSITE = {
  "--molten-opacity": 1,
  "--molten-matte-gain": 1.7,
  "--molten-matte-contrast": 1,
  /*
   * The same dial for the portrait plates, which are drawings rather than
   * renders (see `scripts/build-backdrops.mjs`). 1.7 was set on hairlines; on
   * an airbrushed tube it takes the whole width to white and the shading —
   * the hand in it — is gone. At 1.3 only the core of each stroke burns out
   * and the body keeps its gradient. Read below 1024px, in
   * `PageBackdrop.module.css`.
   */
  "--molten-matte-gain-mobile": 1.3,
} as React.CSSProperties;

/**
 * The blade of light — phones only. What it is and why it sits outside the
 * molten group is in `MoltenBackdrop.module.css`; these are its dials.
 *
 * The three colours are not colours to look at. Colour-dodge divides what is
 * underneath by what is left of white, so each channel here is a gain: 0.5
 * doubles the grey beneath it, 0.67 triples it, and 1 would turn every grey to
 * white. That is why the core stays near a half — past that the strokes lose
 * their shading, which is the one thing the drawn plates have that the renders
 * did not.
 *
 *   opacity  strength of the whole pass. 0 switches it off.
 *   core     the middle of the band: close to neutral, leaning violet.
 *   lead     what the core drifts toward on the band's upper edge — the molten
 *            field's violet.
 *   trail    the same on its lower edge — the field's pink. An ornament
 *            scrolling up through the band warms from pink, through white, to
 *            violet, instead of simply getting brighter and darker again.
 *   depth    how deep the band is, in hundredths of the screen's height,
 *            from where it leaves black to where it returns to it. Soft all
 *            the way across, so it reads as about half that.
 *   tilt     the band's angle, in degrees. 0 is level; 10 drops it toward the
 *            right edge, so the two columns of ornament catch it a moment
 *            apart.
 *   centre   how much of the band survives over the middle of the screen,
 *            where the copy is. The ornaments live at the edges; an arch
 *            lighting up behind a paragraph helps nobody read it.
 */
const BLADE = {
  opacity: 1,
  core: [0.52, 0.47, 0.64],
  lead: [0.34, 0.22, 0.9],
  trail: [0.9, 0.36, 0.78],
  depth: 34,
  tilt: 10,
  centre: 0.4,
} as const;

/**
 * The band as a gradient.
 *
 * Built from many stops on a raised-cosine profile rather than written as
 * three. A CSS gradient is straight between its stops, so three of them make
 * a tent: a corner at the peak and one at each foot, and the eye finds a
 * corner in a gradient at once — it reads as a hairline lying across the
 * page. The raised cosine has no slope where it meets black and none at its
 * crest, and seventeen stops are enough that the straight pieces between them
 * cannot be seen.
 */
function bladeBand(): string {
  const STEPS = 16;
  const stops: string[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = (i / STEPS) * 2 - 1;
    const bell = Math.cos((t * Math.PI) / 2) ** 2;
    const edge = t < 0 ? BLADE.lead : BLADE.trail;
    const drift = Math.abs(t) ** 1.5;
    const rgb = BLADE.core.map((core, channel) =>
      Math.round(255 * bell * (core + (edge[channel] - core) * drift)),
    );
    stops.push(`rgb(${rgb.join(" ")}) ${((i / STEPS) * 100).toFixed(2)}%`);
  }
  return `linear-gradient(180deg, ${stops.join(", ")})`;
}

/**
 * The ring of light a tap sends out through the metal.
 *
 * It is the blade's light with a different shape, and it sits where the blade
 * does for the blade's reason: inside the molten group there is no headroom —
 * the matte is the brightest thing the group can hold, and a ring drawn into
 * the field itself (it was tried) changed nothing on screen. Out here it is a
 * plain colour-dodge on the finished backdrop: black stays black, so the ring
 * does not light the page — it lights the metal it passes over.
 *
 *   strength  how much of the dodge applies at the finger. It thins to nothing.
 *   life      how long the ring travels, in milliseconds.
 *   reach     how wide it ends, in multiples of the screen's longer side: past
 *             2, a tap in one corner still reaches the opposite one.
 *   band      how much of the ring's radius is light. It widens as it spreads.
 *   size      the ring's own size, in pixels, before it is scaled up. Small on
 *             purpose: it is a soft gradient, and the layer the compositor
 *             holds for it is this size squared, not the screen's.
 */
const RING = {
  strength: 0.95,
  life: 1500,
  reach: 2.3,
  band: 0.34,
  size: 256,
  /** How many can be travelling at once; a fourth tap reuses the oldest. */
  count: 3,
} as const;

/** A press counts as a tap if it ends this soon and this close to where it began. */
const TAP_MS = 450;
const TAP_PX = 12;

/**
 * The ring as a gradient: the blade's own raised-cosine band (see `bladeBand`)
 * bent into a circle, its pink on the inside edge and its violet leading.
 */
function ringBand(): string {
  const STEPS = 14;
  const from = (1 - RING.band) * 100;
  const stops: string[] = ["rgb(0 0 0) 0%"];
  for (let i = 0; i <= STEPS; i++) {
    const t = (i / STEPS) * 2 - 1;
    const bell = Math.cos((t * Math.PI) / 2) ** 2;
    const edge = t < 0 ? BLADE.trail : BLADE.lead;
    const drift = Math.abs(t) ** 1.5;
    const rgb = BLADE.core.map((core, channel) =>
      Math.round(255 * bell * (core + (edge[channel] - core) * drift)),
    );
    stops.push(`rgb(${rgb.join(" ")}) ${(from + (i / STEPS) * RING.band * 100).toFixed(2)}%`);
  }
  return `radial-gradient(closest-side, ${stops.join(", ")})`;
}

const RING_STYLE = {
  "--ring-band": ringBand(),
  "--ring-size": `${RING.size}px`,
} as React.CSSProperties;

const BLADE_STYLE = {
  "--blade-opacity": BLADE.opacity,
  "--blade-band": bladeBand(),
  "--blade-depth": `${BLADE.depth}lvh`,
  "--blade-tilt": `${BLADE.tilt}deg`,
  "--blade-centre-shade": 1 - BLADE.centre,
} as React.CSSProperties;

export function MoltenBackdrop({
  waitForIntro,
  blade = true,
  children,
}: {
  waitForIntro: boolean;
  /**
   * Whether the blade of light is drawn. Reading pages turn it off: their
   * scrim covers all but a sliver of the artwork, so the pass would cost a
   * full-screen blend on a long article and light almost nothing.
   */
  blade?: boolean;
  /** The matte: a second copy of the plate strip, supplied by `PageBackdrop`. */
  children: ReactNode;
}) {
  const [allowed, setAllowed] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [lit, setLit] = useState(false);
  const layerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const bladeRef = useRef<HTMLDivElement>(null);
  const beamRef = useRef<HTMLSpanElement>(null);
  const ringsRef = useRef<HTMLDivElement>(null);
  const [mobile, setMobile] = useState(false);

  // Scheduled rather than set inline, here and below: `onIntroDone` calls back
  // synchronously when the intro is already over, and a `setState` reached from
  // inside an effect on the same tick cascades renders.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const narrow = window.matchMedia("(max-width: 1023px)");
    const syncNarrow = () => setMobile(narrow.matches);
    const id = window.setTimeout(() => {
      setAllowed(true);
      syncNarrow();
    }, 0);
    narrow.addEventListener("change", syncNarrow);
    return () => {
      window.clearTimeout(id);
      narrow.removeEventListener("change", syncNarrow);
    };
  }, []);

  useEffect(() => {
    if (!allowed || mounted) return;

    let scheduled = 0;
    const arrive = () => {
      scheduled = window.setTimeout(() => setMounted(true), 0);
    };

    if (!waitForIntro) {
      arrive();
      return () => window.clearTimeout(scheduled);
    }

    // As everywhere else on this page, a fallback timer guarantees it arrives
    // even if the signal never does.
    const timer = window.setTimeout(arrive, 12000);
    const off = onIntroDone(() => {
      window.clearTimeout(timer);
      arrive();
    });
    return () => {
      off();
      window.clearTimeout(timer);
      window.clearTimeout(scheduled);
    };
  }, [allowed, mounted, waitForIntro]);

  // The two-second fade has to start from a rendered zero, so the opacity is
  // raised a frame after the layer is in the document rather than in the same
  // commit — a transition between values the browser never painted does not run.
  useEffect(() => {
    if (!mounted || lit) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setLit(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [mounted, lit]);

  /*
   * Hold the canvas over the viewport.
   *
   * The layer spans the document so its matte can scroll with the artwork, but
   * the canvas inside it must stay the size of the screen. Its offset is read
   * from the layer's own box rather than from `scrollY`, so it stays right
   * whatever the page does above it, and it is written as a transform so the
   * correction never costs a layout.
   *
   * The layer itself is not parallaxed — only the strips inside it are — so a
   * scroll listener is exact here; there is no scrubbed value to chase.
   */
  useEffect(() => {
    if (!mounted) return;
    let raf = 0;
    const sync = () => {
      raf = 0;
      const layer = layerRef.current;
      const viewport = viewportRef.current;
      if (!layer || !viewport) return;
      const hold = `translate3d(0, ${-layer.getBoundingClientRect().top}px, 0)`;
      viewport.style.transform = hold;
      // The blade and the rings share the layer's origin, so the same offset
      // pins them too.
      if (bladeRef.current) bladeRef.current.style.transform = hold;
      if (ringsRef.current) ringsRef.current.style.transform = hold;
    };
    const request = () => {
      if (!raf) raf = requestAnimationFrame(sync);
    };

    sync();
    window.addEventListener("scroll", request, { passive: true });
    window.addEventListener("resize", request);
    window.addEventListener("orientationchange", request);
    // The visual viewport moves independently of the layout viewport while the
    // browser's own chrome slides in and out on a phone.
    window.visualViewport?.addEventListener("resize", request);
    window.visualViewport?.addEventListener("scroll", request);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", request);
      window.removeEventListener("resize", request);
      window.removeEventListener("orientationchange", request);
      window.visualViewport?.removeEventListener("resize", request);
      window.visualViewport?.removeEventListener("scroll", request);
    };
  }, [mounted]);

  /*
   * Kinetic scroll inertia on the mobile blade of light.
   *
   * The blade already breathes slowly via CSS `translate` and `rotate`; this
   * layers a damped `transform` offset on top ONLY while the visitor is
   * scrolling on a phone, then stops its rAF loop completely at rest.
   * Scrolling down tilts the band a touch steeper and sweeps it slightly
   * counter to the rising chrome so the violet -> silver -> pink dispersion
   * glides more vividly across the ornaments, then settles back to identity.
   */
  useEffect(() => {
    if (!mounted || !blade || !mobile) return;
    const beam = beamRef.current;
    if (!beam) return;

    let raf = 0;
    let lastY = window.scrollY;
    let lastEventAt = performance.now();
    let lastFrameAt = 0;
    let push = 0;
    let signed = 0;
    let energy = 0;

    const tick = (now: number) => {
      raf = 0;
      const dt = lastFrameAt ? Math.min(0.05, (now - lastFrameAt) * 0.001) : 0.016;
      lastFrameAt = now;

      if (now - lastEventAt > 95) push = 0;
      const attack = Math.abs(push) > Math.abs(signed) ? 0.08 : 0.42;
      signed += (push - signed) * (1 - Math.exp(-dt / attack));
      const targetEnergy = Math.abs(push);
      energy += (targetEnergy - energy) * (1 - Math.exp(-dt / (targetEnergy > energy ? 0.09 : 0.48)));

      if (Math.abs(signed) < 0.002 && energy < 0.002 && push === 0) {
        signed = 0;
        energy = 0;
        beam.style.removeProperty("transform");
        return;
      }

      const shiftY = signed * 46;
      const tiltDeg = signed * 4.2;
      const scaleY = 1 + energy * 0.2;
      beam.style.transform = `translate3d(0, ${shiftY.toFixed(1)}px, 0) rotate(${tiltDeg.toFixed(2)}deg) scaleY(${scaleY.toFixed(3)})`;
      raf = requestAnimationFrame(tick);
    };

    const onScroll = () => {
      const now = performance.now();
      const y = window.scrollY;
      const dy = y - lastY;
      const dtMs = Math.max(8, now - lastEventAt);
      lastY = y;
      lastEventAt = now;
      push = Math.max(-1, Math.min(1, dy / dtMs / 2.4));
      if (!raf) {
        lastFrameAt = 0;
        raf = requestAnimationFrame(tick);
      }
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
      beam.style.removeProperty("transform");
    };
  }, [mounted, blade, mobile]);

  /*
   * A tap sends a ring out from the finger.
   *
   * A tap, not the start of a scroll: only a press that ends quickly where it
   * began. Scrolling already has its own answer in the field. The rings are
   * three pooled elements moved by the compositor; their layer is blended only
   * while one is travelling and hidden outright otherwise, so a page nobody
   * is tapping pays nothing for this.
   */
  useEffect(() => {
    const host = ringsRef.current;
    if (!mounted || !host) return;
    const pool = Array.from(host.children) as HTMLElement[];
    let next = 0;
    let travelling = 0;
    let press: { x: number; y: number; at: number } | null = null;

    const onDown = (event: PointerEvent) => {
      if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
      press = { x: event.clientX, y: event.clientY, at: performance.now() };
    };
    const onCancel = () => {
      press = null;
    };
    const onUp = (event: PointerEvent) => {
      const from = press;
      press = null;
      if (!from || !event.isPrimary) return;
      if (performance.now() - from.at > TAP_MS) return;
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_PX) return;
      // Under a dialog the backdrop is covered: nothing there to light.
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return;

      const ring = pool[next];
      next = (next + 1) % pool.length;
      if (!ring) return;
      const box = host.getBoundingClientRect();
      ring.style.left = `${event.clientX - box.left}px`;
      ring.style.top = `${event.clientY - box.top}px`;
      ring.getAnimations().forEach((animation) => animation.cancel());

      const full = (RING.reach * Math.max(window.innerWidth, window.innerHeight)) / RING.size;
      travelling += 1;
      host.setAttribute("data-live", "");
      // It leaves the finger briskly and slows as it spreads…
      const spread = ring.animate(
        [{ transform: `scale(${(full * 0.05).toFixed(3)})` }, { transform: `scale(${full.toFixed(3)})` }],
        { duration: RING.life, easing: "cubic-bezier(0.16, 0.7, 0.3, 1)" },
      );
      // …and thins steadily, so it ends by fading out rather than by stopping.
      ring.animate([{ opacity: RING.strength }, { opacity: 0 }], { duration: RING.life, easing: "linear" });
      const done = () => {
        travelling -= 1;
        if (travelling <= 0) host.removeAttribute("data-live");
      };
      spread.finished.then(done, done);
    };

    window.addEventListener("pointerdown", onDown, { passive: true });
    window.addEventListener("pointerup", onUp, { passive: true });
    window.addEventListener("pointercancel", onCancel, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      pool.forEach((ring) => ring.getAnimations().forEach((animation) => animation.cancel()));
    };
  }, [mounted]);

  return (
    <>
      <div
        ref={layerRef}
        className={styles.layer}
        style={COMPOSITE}
        data-lit={lit ? "" : undefined}
        aria-hidden="true"
        data-decor=""
      >
        {mounted ? (
          <div ref={viewportRef} className={styles.viewport}>
            <MoltenMetal
              {...MOLTEN}
              scrollDrift={mobile ? MOLTEN_MOBILE_SCROLL.drift : 0}
              scrollGlow={mobile ? MOLTEN_MOBILE_SCROLL.glow : 0}
            />
          </div>
        ) : null}

        {/* The matte. Present from the start so it shares the backdrop's tween;
            invisible until the field above arrives. */}
        <div className={styles.matte}>{children}</div>
      </div>

      {/* The blade of light. Mounted with the field so its opening pass starts
          when the visitor can see it, and never under reduced motion. */}
      {mounted && blade ? (
        <div
          ref={bladeRef}
          className={styles.blade}
          style={BLADE_STYLE}
          data-lit={lit ? "" : undefined}
          aria-hidden="true"
          data-decor=""
        >
          <span ref={beamRef} className={styles.beam} />
        </div>
      ) : null}

      {/* The rings a tap sends out. Above the molten group, as the blade is,
          and with it switched off on the reading pages. */}
      {mounted && blade ? (
        <div ref={ringsRef} className={styles.rings} style={RING_STYLE} aria-hidden="true" data-decor="">
          {Array.from({ length: RING.count }, (_, index) => (
            <span key={index} />
          ))}
        </div>
      ) : null}
    </>
  );
}
