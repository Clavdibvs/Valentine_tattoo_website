import Link from "next/link";
import { Fragment, type ReactNode } from "react";

import { legalPage, type LegalSlug } from "@/content/legal";
import { readLegalDocument, type LegalBlock, type LegalInline, type LegalSection } from "@/lib/legal";

import styles from "./LegalDocument.module.css";

function Inline({ nodes }: { nodes: LegalInline[] }): ReactNode {
  return nodes.map((node, index) => {
    if (node.type === "text") return <Fragment key={index}>{node.value}</Fragment>;
    if (node.type === "strong") {
      return (
        <strong key={index}>
          <Inline nodes={node.children} />
        </strong>
      );
    }
    if (node.kind === "page") {
      return (
        <Link key={index} prefetch={false} href={node.href}>
          <Inline nodes={node.children} />
        </Link>
      );
    }
    if (node.kind === "mail") {
      return (
        <a key={index} href={node.href}>
          <Inline nodes={node.children} />
        </a>
      );
    }
    return (
      <a key={index} href={node.href} target="_blank" rel="noopener noreferrer">
        <Inline nodes={node.children} />
        <span className="sr-only"> (si apre in una nuova scheda)</span>
        <span className={styles.away} aria-hidden="true">
          ↗
        </span>
      </a>
    );
  });
}

function Block({ block }: { block: LegalBlock }) {
  switch (block.type) {
    case "paragraph":
      return (
        <p>
          <Inline nodes={block.content} />
        </p>
      );
    case "list":
      return (
        <ul>
          {block.items.map((item, index) => (
            <li key={index}>
              <Inline nodes={item} />
            </li>
          ))}
        </ul>
      );
    case "subheading":
      return <h3 id={block.id}>{block.text}</h3>;
  }
}

/** The number, then the title: "5." set in the house ember, as the Journal numbers its chapters. */
function SectionTitle({ section }: { section: LegalSection }) {
  return (
    <>
      {section.number ? <span className={styles.number}>{section.number}</span> : null}
      {section.number ? " " : null}
      <span>{section.title}</span>
    </>
  );
}

/**
 * The sections, to jump to: beside the text on a wide screen, where it stays
 * in view; folded above it on a phone, where eleven lines of index would push
 * the notice itself off the first screen.
 */
function LegalIndex({ sections }: { sections: LegalSection[] }) {
  if (sections.length < 2) return null;
  const entries = (
    <ol>
      {sections.map((section) => (
        <li key={section.id}>
          <a href={`#${section.id}`}>
            <SectionTitle section={section} />
          </a>
        </li>
      ))}
    </ol>
  );
  return (
    <>
      <nav className={styles.index} aria-label="Indice">
        <p className={styles.indexLabel} aria-hidden="true">
          Indice
        </p>
        {entries}
      </nav>
      <details className={styles.indexFolded}>
        <summary>
          Indice
          <span className={styles.plus} aria-hidden="true">
            +
          </span>
        </summary>
        <nav aria-label="Indice">{entries}</nav>
      </details>
    </>
  );
}

/**
 * A legal notice, as its Markdown file has it (`src/content/legal/`).
 *
 * Set in the Journal's editorial voice but plainer: one column of text that is
 * easy to read on a phone, over the same artwork, each section on its own pool
 * of shadow so the ornaments never run under the words.
 */
export function LegalDocument({ slug }: { slug: LegalSlug }) {
  const page = legalPage(slug);
  const notice = readLegalDocument(slug);

  return (
    <article id="home" className={styles.page} aria-labelledby="legal-title">
      <header className={styles.header}>
        <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
          <Link prefetch={false} href="/">
            Valentine Tattoo
          </Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">{page.label}</span>
        </nav>
        <div className={`text-pool ${styles.heading}`} data-reveal="">
          <h1 id="legal-title" className={`${styles.title} u-chrome-text`} data-reveal-child="">
            {notice.title}
          </h1>
          {notice.updated ? (
            <p className={styles.updated} data-reveal-child="">
              {notice.updated.label}: <time dateTime={notice.updated.iso}>{notice.updated.text}</time>
            </p>
          ) : null}
        </div>
      </header>

      <div className={styles.layout}>
        <LegalIndex sections={notice.sections} />
        <div className={styles.body}>
          {notice.intro.length ? (
            <div className={`text-pool ${styles.section}`} data-quiet="">
              {notice.intro.map((block, index) => (
                <Block key={index} block={block} />
              ))}
            </div>
          ) : null}
          {notice.sections.map((section) => (
            <section
              key={section.id}
              className={`text-pool ${styles.section}`}
              data-quiet=""
              aria-labelledby={section.id}
            >
              <h2 id={section.id}>
                <SectionTitle section={section} />
              </h2>
              {section.blocks.map((block, index) => (
                <Block key={index} block={block} />
              ))}
            </section>
          ))}
        </div>
      </div>
    </article>
  );
}
