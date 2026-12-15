import type { Metadata } from "next";
import { ogImages, type OgSlug } from "./og";

/**
 * Per-page metadata for subpages.
 *
 * Next shallow-merges metadata down the segment tree and *replaces* (never
 * deep-merges) the nested `openGraph`/`twitter` objects. A page that sets only
 * top-level `title`/`description` therefore inherits the root layout's homepage
 * `og:title` / `og:description` / `og:url` wholesale — so a shared subpage link
 * would show the homepage's text and point at the homepage. Building the full
 * `openGraph`/`twitter` objects here keeps every share page-specific.
 *
 * `path` is relative (e.g. "/editors"); it resolves to an absolute URL against
 * the `metadataBase` set in the root layout, and also feeds `rel="canonical"`.
 * Replacing `openGraph` also drops the root's card image, so `card` names the
 * page's own share card (scripts/og/cards.ts); its static PNG goes into both
 * `openGraph.images` and `twitter.images` (src/lib/og.ts).
 */
export function pageMeta(o: {
  title: string;
  description: string;
  path: string;
  card: OgSlug;
}): Metadata {
  // Link previews carry the tab title, brand included: Next's ".aim: %s"
  // template does not reach og:title or twitter:title, and a preview that
  // read only "Editors" would not say what it is about.
  const shareTitle = `.aim: ${o.title}`;
  return {
    title: o.title,
    description: o.description,
    alternates: { canonical: o.path },
    openGraph: {
      type: "website",
      siteName: ".aim",
      title: shareTitle,
      description: o.description,
      url: o.path,
      images: ogImages(o.card),
    },
    twitter: {
      card: "summary_large_image",
      title: shareTitle,
      description: o.description,
      images: ogImages(o.card),
    },
  };
}
