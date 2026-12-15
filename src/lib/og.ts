import manifest from "./og-manifest.json";
import { SITE_URL } from "./site";

/**
 * Share-card images for the page metadata. The cards are static PNGs under
 * public/og/, drawn at development time by `npm run og` (scripts/og/) and
 * listed in og-manifest.json; Cloudflare serves them without running the
 * Worker. Nothing under src/ may draw an image: the Worker gets 10 ms of CPU
 * per request and a card takes 0.3 to 1.5 s (scripts/check-og-cards.mjs).
 *
 * `?v=` carries the PNG's hash, so a changed card gets a new URL and link
 * previews fetch it again instead of showing a cached old one.
 */
export type OgSlug = keyof typeof manifest.cards;

export function ogImages(slug: OgSlug) {
  const card = manifest.cards[slug];
  return [
    {
      url: `${SITE_URL}${card.path}?v=${card.hash}`,
      width: card.width,
      height: card.height,
      type: "image/png",
      alt: card.alt,
    },
  ];
}
