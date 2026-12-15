/**
 * `npm run og`: draws every card in cards.ts to public/og/<slug>.png and
 * writes src/lib/og-manifest.json (hash, size and alt text per card, plus the
 * hash of the inputs that scripts/check-og-cards.mjs compares). Commit both.
 * Runs under Node with tsx; never part of the Cloudflare build.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CARDS } from "./cards";
import { OG_SIZE, renderCard } from "./render";
import { MANIFEST, OG_DIR, fileHash, inputHash } from "../check-og-cards.mjs";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_BYTES = 1024 * 1024;

/** Refuses anything but a 1200x630 PNG under 1 MB (every platform's limit). */
function checkPng(slug: string, png: Buffer) {
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error(`${slug}: not a PNG`);
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width !== OG_SIZE.width || height !== OG_SIZE.height)
    throw new Error(`${slug}: ${width}x${height}, expected ${OG_SIZE.width}x${OG_SIZE.height}`);
  if (png.length > MAX_BYTES) throw new Error(`${slug}: ${png.length} bytes, over 1 MB`);
}

async function main() {
  mkdirSync(OG_DIR, { recursive: true });
  for (const f of readdirSync(OG_DIR))
    if (!Object.hasOwn(CARDS, f.replace(/\.png$/, "")) || !f.endsWith(".png")) rmSync(join(OG_DIR, f));
  const cards: Record<string, object> = {};
  for (const [slug, spec] of Object.entries(CARDS)) {
    const png = await renderCard(spec.content);
    checkPng(slug, png);
    writeFileSync(join(OG_DIR, `${slug}.png`), png);
    cards[slug] = {
      path: `/${OG_DIR.replace(/^public\//, "")}/${slug}.png`,
      hash: fileHash(png).slice(0, 16),
      width: OG_SIZE.width,
      height: OG_SIZE.height,
      alt: spec.alt,
    };
    console.log(`${OG_DIR}/${slug}.png  ${(png.length / 1024).toFixed(1)} KB`);
  }
  const manifest = {
    note: "Written by `npm run og` (scripts/og/build-cards.tsx). Do not edit by hand.",
    inputHash: inputHash(),
    cards,
  };
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`${MANIFEST}  ${Object.keys(cards).length} cards`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
