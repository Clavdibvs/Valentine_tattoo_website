import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Metadata } from "next";

import { artist, siteMetadata, siteUrl } from "@/config/site-config";
import { legalPage, type LegalSlug } from "@/content/legal";

/**
 * The legal notices, from their Markdown files to something a page can draw.
 *
 * The files use the small part of Markdown the notices need: one `#` title,
 * `##` and `###` headings, paragraphs, `-` lists, `**bold**` and
 * `[links](…)`. Anything else stops the build, naming the file and the line,
 * rather than reaching the page as stray asterisks: a notice that reads
 * differently from the one that was approved is worse than a failed deploy,
 * which leaves the previous version online.
 *
 * Two things are added in the drawing and nothing is reworded: e-mail
 * addresses become `mailto:` links, and links to the site's own address
 * (`valentinetattoo.it`, with or without `www`) become links inside the site.
 */

export type LegalInline =
  | { type: "text"; value: string }
  | { type: "strong"; children: LegalInline[] }
  /** `page`: a page of this site; `web`: another site; `mail`: an address to write to. */
  | { type: "link"; kind: "page" | "web" | "mail"; href: string; children: LegalInline[] };

export type LegalBlock =
  | { type: "paragraph"; content: LegalInline[] }
  | { type: "list"; items: LegalInline[][] }
  | { type: "subheading"; id: string; text: string };

export type LegalSection = {
  id: string;
  /** "5." when the heading is numbered, as the notices' are. */
  number: string | null;
  title: string;
  blocks: LegalBlock[];
};

export type LegalDocument = {
  title: string;
  /** The "Ultimo aggiornamento" line under the title, when there is one. */
  updated: { label: string; text: string; iso: string } | null;
  /** Anything between the title and the first section. */
  intro: LegalBlock[];
  sections: LegalSection[];
};

const MONTHS = [
  "gennaio",
  "febbraio",
  "marzo",
  "aprile",
  "maggio",
  "giugno",
  "luglio",
  "agosto",
  "settembre",
  "ottobre",
  "novembre",
  "dicembre",
];

const UPDATED = /^\*\*(Ultimo aggiornamento):\s*(\d{1,2})\s+(\p{L}+)\s+(\d{4})\*\*$/iu;

/** Bold, a link, or a bare e-mail address — the first that starts earliest. */
const INLINE = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^()\s]+)\)|([\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,})/giu;

/** What is left of Markdown in plain text once the above is taken out. */
const LEFTOVER = /[*`]|\]\(/;

type Fail = (why: string) => never;

function slugify(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function plain(value: string, fail: Fail) {
  if (LEFTOVER.test(value)) fail(`formattazione non prevista in «${value.slice(0, 60)}»`);
  return value;
}

function destination(url: string, fail: Fail): { kind: "page" | "web" | "mail"; href: string } {
  const own = /^https?:\/\/(?:www\.)?valentinetattoo\.it(\/[^?#\s]*)?([?#]\S*)?$/i.exec(url);
  if (own) return { kind: "page", href: `${own[1] || "/"}${own[2] ?? ""}` };
  if (url.startsWith("/")) return { kind: "page", href: url };
  if (/^https?:\/\//i.test(url)) return { kind: "web", href: url };
  if (/^mailto:/i.test(url)) return { kind: "mail", href: url };
  return fail(`link non valido: ${url}`);
}

function inline(source: string, fail: Fail, links = true): LegalInline[] {
  const nodes: LegalInline[] = [];
  let at = 0;
  for (const match of source.matchAll(INLINE)) {
    if (match.index > at) nodes.push({ type: "text", value: plain(source.slice(at, match.index), fail) });
    const [whole, strong, label, url, email] = match;
    if (strong !== undefined) {
      nodes.push({ type: "strong", children: inline(strong, fail, links) });
    } else if (label !== undefined) {
      if (!links) fail(`un link dentro un altro link: «${whole}»`);
      nodes.push({ type: "link", ...destination(url, fail), children: inline(label, fail, false) });
    } else if (links) {
      nodes.push({ type: "link", kind: "mail", href: `mailto:${email}`, children: [{ type: "text", value: email }] });
    } else {
      nodes.push({ type: "text", value: email });
    }
    at = match.index + whole.length;
  }
  if (at < source.length) nodes.push({ type: "text", value: plain(source.slice(at), fail) });
  return nodes;
}

export function parseLegalDocument(source: string, name: string): LegalDocument {
  let line = 0;
  const fail: Fail = (why) => {
    throw new Error(`${name}.md, riga ${line}: ${why}`);
  };

  let title: string | null = null;
  let updated: LegalDocument["updated"] = null;
  const intro: LegalBlock[] = [];
  const sections: LegalSection[] = [];
  const ids = new Set<string>();
  const unique = (text: string) => {
    const base = slugify(text) || "sezione";
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base}-${n}`;
    ids.add(id);
    return id;
  };
  const into = () => (sections.length ? sections[sections.length - 1].blocks : intro);

  let paragraph: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (paragraph.length) {
      const text = paragraph.join(" ");
      const date = !updated && !sections.length && !intro.length ? UPDATED.exec(text) : null;
      if (date) {
        const month = MONTHS.indexOf(date[3].toLowerCase()) + 1;
        if (!month) fail(`mese non riconosciuto: ${date[3]}`);
        const pad = (value: number | string) => String(value).padStart(2, "0");
        updated = { label: date[1], text: `${date[2]} ${date[3]} ${date[4]}`, iso: `${date[4]}-${pad(month)}-${pad(date[2])}` };
      } else {
        into().push({ type: "paragraph", content: inline(text, fail) });
      }
      paragraph = [];
    }
    if (list.length) {
      into().push({ type: "list", items: list.map((item) => inline(item, fail)) });
      list = [];
    }
  };

  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    line++;
    const text = raw.trim();
    if (!text) {
      flush();
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(text);
    if (heading) {
      flush();
      const level = heading[1].length;
      const value = plain(heading[2].trim(), fail);
      if (level === 1) {
        if (title !== null || intro.length || sections.length) fail("il titolo (#) va scritto una volta sola, in cima");
        title = value;
      } else if (title === null) {
        fail("il file deve cominciare con il titolo (# …)");
      } else if (level === 2) {
        const numbered = /^(\d+)\.\s+(.+)$/.exec(value);
        sections.push({
          id: unique(value),
          number: numbered ? `${numbered[1]}.` : null,
          title: numbered ? numbered[2] : value,
          blocks: [],
        });
      } else if (level === 3) {
        into().push({ type: "subheading", id: unique(value), text: value });
      } else {
        fail(`titoli di livello ${level} non previsti (solo #, ## e ###)`);
      }
      continue;
    }

    if (title === null) fail("il file deve cominciare con il titolo (# …)");
    if (/^(>|\||```|<|\d+[.)]\s)/.test(text)) fail(`formattazione non prevista: «${text.slice(0, 40)}»`);

    const item = /^[-*]\s+(.+)$/.exec(text);
    if (item) {
      if (paragraph.length) flush();
      list.push(item[1]);
    } else if (list.length) {
      // A line straight after an item, with no blank line, continues it.
      list[list.length - 1] += ` ${text}`;
    } else {
      paragraph.push(text);
    }
  }
  line++;
  flush();

  if (title === null) fail("manca il titolo (# …)");
  return { title: title as string, updated, intro, sections };
}

/**
 * Read when the pages are built: they are static, so the files are not needed
 * afterwards. The folder is written out in the call itself, so the build's
 * file tracing takes in this folder and nothing else — a path it cannot see
 * makes it ship the whole project with the server code.
 */
export function readLegalDocument(slug: LegalSlug): LegalDocument {
  return parseLegalDocument(readFileSync(join(process.cwd(), "src/content/legal", `${slug}.md`), "utf8"), slug);
}

export function legalMetadata(slug: LegalSlug): Metadata {
  const page = legalPage(slug);
  const title = `${page.label} | ${artist.brand}`;
  return {
    title,
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: {
      type: "website",
      locale: siteMetadata.locale,
      siteName: artist.brand,
      url: `${siteUrl}${page.path}`,
      title,
      description: page.description,
    },
    twitter: { card: "summary", title, description: page.description },
  };
}
