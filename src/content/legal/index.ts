/**
 * The legal notices the site publishes, in the order the footer lists them.
 *
 * Each text lives in the Markdown file of the same name in this folder, exactly
 * as it was approved — nothing in the code rewords it. `src/lib/legal.ts` reads
 * the file when the site is built and the page renders it; the date in its
 * "Ultimo aggiornamento" line is the page's date in the sitemap.
 *
 * To update a notice, replace its file and deploy. The description below is
 * the page's summary for search engines and link previews: if the notice
 * changes what it says (a new tag in Tag Manager, the Meta Pixel, the form
 * switched on), the description has to follow it.
 */
export const legalPages = [
  {
    slug: "privacy-policy",
    path: "/privacy-policy",
    label: "Privacy Policy",
    description:
      "Informativa sul trattamento dei dati personali di Valentine Tattoo: richieste via Instagram, Facebook ed email, inserzioni Meta, tempi di conservazione e diritti dell'interessato.",
  },
  {
    slug: "cookie-policy",
    path: "/cookie-policy",
    label: "Cookie Policy",
    description:
      "Cookie e tecnologie analoghe su valentinetattoo.it: la memoria di sessione dell'introduzione e Google Tag Manager, senza tag di analisi, pubblicità o profilazione.",
  },
] as const;

export type LegalPageEntry = (typeof legalPages)[number];
export type LegalSlug = LegalPageEntry["slug"];

export function legalPage(slug: LegalSlug): LegalPageEntry {
  const page = legalPages.find((entry) => entry.slug === slug);
  if (!page) throw new Error(`Unknown legal page: ${slug}`);
  return page;
}
