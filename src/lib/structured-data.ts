import { artist, instagramProfile, siteMetadata, siteUrl } from "@/config/site-config";
import { faqContent } from "@/content/site-content";
import { hasPortrait, PORTRAIT_PATHS } from "@/lib/portrait";

/**
 * Structured data: the entities every page describes, written once.
 *
 * ## The entity model
 *
 * - **Valentina Stucchi is the central entity**, a `Person`. "Valentine Tattoo"
 *   is the name she signs her work with, so it is her `alternateName` and the
 *   brand she maintains (`brand`). It is not an `Organization`: no company by
 *   that name has been documented, and Google asks for `Person`, never
 *   `Organization`, when the author is a person.
 * - **Crossbone Studio is where she receives clients**, and nothing more is
 *   claimed: it appears only as her `workLocation`, a plain `Place`. Not
 *   `worksFor`, `affiliation` or a `LocalBusiness` — no employment, contract or
 *   ownership has been documented, and a business entity marked up on this site
 *   would invite search engines to read the site, and the brand, as the
 *   studio's.
 * - **The website is hers**: `WebSite` names her as `publisher`, and every
 *   page's `WebPage` is `isPartOf` it.
 *
 * Every page repeats the full entity nodes instead of only pointing at them:
 * crawlers read one page at a time and do not follow an `@id` to another URL.
 * The `@id`s must stay stable — they are identifiers, not links, and renaming
 * one splits the entity in two for anything that has already read it.
 *
 * Nothing here goes beyond what the site itself says. There is no street
 * address, phone number, opening hours or rating, because none has been
 * supplied; inventing them to satisfy a validator would publish false facts
 * about a real person and a real studio.
 */

export const homeUrl = `${siteUrl}/`;

export const schemaIds = {
  website: `${siteUrl}/#website`,
  person: `${siteUrl}/#valentina-stucchi`,
  brand: `${siteUrl}/#brand`,
} as const;

/** Serialized for `dangerouslySetInnerHTML`, with `<` escaped so no string can close the script early. */
export function jsonLd(data: object) {
  return { __html: JSON.stringify(data).replace(/</g, "\\u003c") };
}

/** WebSite, Person and Brand: the nodes every page's graph opens with. */
export function siteEntities() {
  const portrait = hasPortrait("main") ? `${siteUrl}${PORTRAIT_PATHS.main}` : null;

  return [
    {
      "@type": "WebSite",
      "@id": schemaIds.website,
      url: homeUrl,
      name: artist.brand,
      inLanguage: "it-IT",
      publisher: { "@id": schemaIds.person },
    },
    {
      "@type": "Person",
      "@id": schemaIds.person,
      name: artist.name,
      alternateName: artist.brand,
      // The copy calls her "tatuatrice"; the About signature says "Tattoo Artist".
      jobTitle: ["Tatuatrice", artist.role],
      description: siteMetadata.description,
      url: homeUrl,
      ...(portrait ? { image: portrait } : {}),
      sameAs: [instagramProfile.url],
      // Her styles as the About section and the FAQ name them, plus the two
      // languages the Journal guide covers in depth.
      knowsAbout: ["Tatuaggio", "Cyber tribal", "Cybersigilism", "Tatuaggio biomeccanico", "Dark ornamental", "Neo tribal"],
      workLocation: {
        "@type": "Place",
        name: artist.studio,
        address: {
          "@type": "PostalAddress",
          addressLocality: artist.city,
          addressRegion: "Puglia",
          addressCountry: "IT",
        },
        containedInPlace: { "@type": "AdministrativeArea", name: "Provincia di Bari" },
      },
      brand: { "@id": schemaIds.brand },
    },
    {
      "@type": "Brand",
      "@id": schemaIds.brand,
      name: artist.brand,
      url: homeUrl,
      logo: `${siteUrl}/brand/logo-valentine-288.webp`,
    },
  ];
}

/**
 * The home page: the site's entities, the page itself, and its FAQ.
 *
 * The page is a `WebPage` whose `mainEntity` is Valentina — not a
 * `ProfilePage`, which Google reserves for pages focused on a single person and
 * rules out for a main home page that carries other content (the galleries,
 * the booking form, the FAQ, the Journal).
 *
 * The FAQ is generated from the same array `FaqSection` renders, so the markup
 * cannot describe a question the page does not show.
 */
export function homeSchema() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      ...siteEntities(),
      {
        "@type": "WebPage",
        "@id": homeUrl,
        url: homeUrl,
        name: siteMetadata.title,
        description: siteMetadata.description,
        inLanguage: "it-IT",
        isPartOf: { "@id": schemaIds.website },
        mainEntity: { "@id": schemaIds.person },
      },
      {
        "@type": "FAQPage",
        "@id": `${siteUrl}/#faq`,
        isPartOf: { "@id": homeUrl },
        mainEntity: faqContent.items.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: { "@type": "Answer", text: item.answer },
        })),
      },
    ],
  };
}
