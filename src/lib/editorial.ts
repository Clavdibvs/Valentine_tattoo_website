import type { Metadata } from "next";
import { artist, siteUrl } from "@/config/site-config";
import type { EditorialArticle } from "@/content/editorial/types";
import { schemaIds, siteEntities } from "@/lib/structured-data";

export const journalPath = "/journal";
export const articlePath = (article: EditorialArticle) => `${journalPath}/${article.slug}`;

export function editorialMetadata(article: EditorialArticle): Metadata {
  const title = article.seoTitle;
  const url = `${siteUrl}${articlePath(article)}`;
  const images = [{ url: article.ogImage, width: 1200, height: 630, alt: `${article.title} — ${artist.brand}` }];
  return {
    title, description: article.description,
    authors: [{ name: artist.brand, url: `${siteUrl}${journalPath}` }],
    alternates: { canonical: articlePath(article) },
    robots: { index: true, follow: true },
    openGraph: {
      type: "article", locale: "it_IT", siteName: artist.brand, title,
      description: article.description, url, images,
      publishedTime: article.datePublished, modifiedTime: article.dateModified,
    },
    twitter: { card: "summary_large_image", title, description: article.description, images: [article.ogImage] },
  };
}

/**
 * A content date as the full ISO 8601 datetime Google's Article markup asks
 * for — a bare date is reported as an invalid datetime without a time zone.
 * The content records only the day, so it is stated as noon in Rome with
 * Rome's offset on that day, which keeps it on the same date for any reader.
 */
function editorialDateTime(date: string) {
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Rome", timeZoneName: "longOffset" })
    .formatToParts(new Date(`${date}T12:00:00Z`))
    .find((part) => part.type === "timeZoneName")?.value.replace("GMT", "");
  return `${date}T12:00:00${offset || "+00:00"}`;
}

/**
 * The article's graph. "Valentine Tattoo", the byline, is Valentina's own
 * name for her work, so author and publisher are her `Person` node — see
 * `lib/structured-data.ts` for why the brand is not an `Organization`.
 */
export function editorialSchema(article: EditorialArticle) {
  const url = `${siteUrl}${articlePath(article)}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      ...siteEntities(),
      {
        "@type": "WebPage", "@id": url, url, name: article.title,
        inLanguage: "it-IT", description: article.description, isPartOf: { "@id": schemaIds.website },
        breadcrumb: { "@id": `${url}#breadcrumb` }, mainEntity: { "@id": `${url}#article` },
      },
      {
        "@type": "Article", "@id": `${url}#article`, mainEntityOfPage: { "@id": url },
        headline: article.headline, description: article.description,
        inLanguage: "it-IT", datePublished: editorialDateTime(article.datePublished), dateModified: editorialDateTime(article.dateModified),
        author: { "@id": schemaIds.person }, publisher: { "@id": schemaIds.person },
        image: [
          `${siteUrl}${article.ogImage}`,
          ...article.chapters.flatMap((chapter) => chapter.type === "portfolio" ? chapter.images.map((image) => `${siteUrl}${image.src}-1200.webp`) : []),
        ],
        about: article.topics.map((name) => ({ "@type": "Thing", name })),
        mentions: { "@id": schemaIds.person }, citation: article.sources.map((source) => source.url),
      },
      {
        "@type": "BreadcrumbList", "@id": `${url}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Valentine Tattoo", item: siteUrl },
          { "@type": "ListItem", position: 2, name: "Journal", item: `${siteUrl}${journalPath}` },
          { "@type": "ListItem", position: 3, name: article.title, item: url },
        ],
      },
      {
        "@type": "FAQPage", "@id": `${url}#faq`, isPartOf: { "@id": url },
        mainEntity: article.faqs.map((faq) => ({
          "@type": "Question", name: faq.question,
          acceptedAnswer: { "@type": "Answer", text: faq.answer },
        })),
      },
    ],
  };
}

/** The Journal index: a collection page of the site, pointing at each article's node. */
export function journalSchema(articles: EditorialArticle[], description: string) {
  const url = `${siteUrl}${journalPath}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      ...siteEntities(),
      {
        "@type": "CollectionPage", "@id": url, url, name: "Journal",
        inLanguage: "it-IT", description, isPartOf: { "@id": schemaIds.website },
        hasPart: articles.map((article) => ({ "@id": `${siteUrl}${articlePath(article)}#article` })),
      },
    ],
  };
}

export function formattedEditorialDate(date: string) {
  return new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Rome" }).format(new Date(`${date}T12:00:00Z`));
}
