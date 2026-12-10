import { ViewTransition } from "react";
import type { EditorialImage as ImageData } from "@/content/editorial/types";
import styles from "./EditorialArticle.module.css";

/**
 * The name an article's cover carries wherever it appears, so that a change of
 * page between two of those places moves one photograph instead of swapping
 * two — see "Route transitions" in globals.css.
 */
export const coverTransitionName = (slug: string) => `journal-cover-${slug}`;

/** Existing gallery exports already contain responsive WebP variants. */
export function EditorialImage({ image, className, eager = false, sizes = "(max-width: 699px) 90vw, 45vw", transitionName }: {
  image: ImageData; className?: string; eager?: boolean; sizes?: string;
  /** Shared-element name for this photograph across a route change. */
  transitionName?: string;
}) {
  const gallery = !image.src.endsWith(".webp");
  const photo = (
    <div className={styles.photo}>
      <picture>
        {gallery ? <source type="image/webp" srcSet={`${image.src}-400.webp 400w, ${image.src}-800.webp 800w, ${image.src}-1200.webp 1200w`} sizes={sizes} /> : null}
        {/* Responsive, pre-optimized local files bypass a redundant optimizer pass. */}
        <img
          src={gallery ? `${image.src}-800.webp` : image.src} alt={image.alt}
          width={image.width ?? 800} height={image.height ?? 1000}
          style={{ objectPosition: image.position }}
          loading={eager ? "eager" : "lazy"} fetchPriority={eager ? "high" : "auto"} decoding="async"
        />
      </picture>
      <span className={styles.photoCorner} aria-hidden="true" />
    </div>
  );
  return (
    <figure className={[styles.figure, className].filter(Boolean).join(" ")}>
      {/* Only the photograph travels; its caption belongs to the page it is on.
          `default="none"`: a named boundary would otherwise cross-fade on every
          unrelated transition too. */}
      {transitionName ? <ViewTransition name={transitionName} share="journal-cover" default="none">{photo}</ViewTransition> : photo}
      <figcaption>{image.caption}</figcaption>
    </figure>
  );
}
