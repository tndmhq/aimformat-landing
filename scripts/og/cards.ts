/**
 * Every share card on the site: the page it belongs to, its alt text and what
 * it shows. `npm run og` draws them to `public/og/<slug>.png` and records
 * each file's hash and alt text in `src/lib/og-manifest.json`, which the page
 * metadata reads (`src/lib/og.ts`). Change a card here, run `npm run og`, and
 * commit the PNG and the manifest with it; the build refuses a card that was
 * changed without being drawn again (scripts/check-og-cards.mjs).
 *
 * A new page gets a card here and passes its slug to `pageMeta`.
 */
import type { OgContent } from "./render";

export type CardSpec = { alt: string; content: OgContent };

export const CARDS = {
  home: {
    alt: ".aim: the open document format for the AI era",
    content: {
      eyebrow: "The open document format",
      wordmark: ".aim",
      headline: "The document format\nfor the AI era.",
      support:
        "Valid HTML5 and a Tailwind subset. Stable chunks, slides, and three-lane track changes, native to the file.",
      footerLeft: "Open source under the MIT License",
      domain: "aimformat.com",
    },
  },
  editors: {
    alt: "Where .aim files open: editors and viewers for the open format",
    content: {
      eyebrow: "Editors and viewers",
      wordmark: ".aim",
      headline: "Where .aim\nfiles open.",
      support:
        ".aim renders in any browser, because it is the page. An editor adds the review surface: word-level diffs, one-click accept and reject.",
      footerLeft: "A directory",
      domain: "aimformat.com/editors",
    },
  },
} satisfies Record<string, CardSpec>;
