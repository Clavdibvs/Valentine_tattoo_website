import { ViewTransition } from "react";

/**
 * Turns a change of page into a cross-fade instead of a cut.
 *
 * React only opens a view transition when a `<ViewTransition>` boundary enters,
 * leaves or updates in the navigation's commit. This is that boundary and
 * nothing else: a mark with no size to speak of, pinned to the corner of the
 * screen so it is in view at any scroll position. When one page's mark leaves
 * and the next page's arrives, the browser snapshots the screen before and
 * after and fades between the two.
 *
 * Why a mark and not a wrapper around the page, as the Next guide draws it:
 * a wrapped `<main>` becomes a layer of its own, painted above everything left
 * in the root snapshot — the fixed header included — for the length of the
 * fade, and the home page's is ten thousand pixels tall. The root snapshot is
 * exactly what was on screen, in the order it was on screen.
 *
 * One per `page.tsx`, never in a layout: a layout persists across the routes
 * under it, so nothing in it enters or leaves.
 *
 * The shared photograph (see `EditorialImage`) rides on the same transition.
 * The browser's own back and forward do not animate — React commits those
 * synchronously, and on a phone the back swipe already has a motion of its own.
 */
export function RouteTransition() {
  return (
    <ViewTransition enter="route" exit="route" default="none">
      <span className="route-mark" aria-hidden="true" />
    </ViewTransition>
  );
}
