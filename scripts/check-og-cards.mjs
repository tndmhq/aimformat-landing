#!/usr/bin/env node
/**
 * Share-card guard: the committed cards must be what `npm run og` would draw
 * now, and nothing may draw a card at request time.
 *
 * Share cards are static PNGs under public/og/, drawn by scripts/og/ at
 * development time and committed together with src/lib/og-manifest.json
 * (each card's hash and alt text, read by the page metadata). Drawing one
 * costs 0.3 to 1.5 s of CPU; the site runs on Cloudflare Workers Free (10 ms
 * per request), where a card drawn per request takes the site down (it did on
 * 15 December 2026). So this script, run by `npm run build` and the pre-commit
 * hook, fails when:
 *   - any input of the cards changed since they were last drawn (the hash of
 *     INPUTS and of next's version differs from the manifest's): run
 *     `npm run og` and commit what it writes;
 *   - a PNG under public/og/ is missing, extra, or not the one in the manifest;
 *   - a code-generated image route exists under src/app (opengraph-image,
 *     twitter-image, icon or apple-icon as .js/.ts/.tsx...): Next would draw
 *     it inside the Worker;
 *   - a source file under src/ imports next/og, @vercel/og or the renderer in
 *     scripts/og/ (eslint bans the same, but `next build` does not lint, so
 *     this is the check the Cloudflare build itself runs).
 * It draws nothing and needs no dependency, so the Cloudflare build stays
 * free of the renderer. Kept identical in aimformat-landing and tndm-landing.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

export const MANIFEST = "src/lib/og-manifest.json";
export const OG_DIR = "public/og";

/** Everything a card is drawn from. A change to any of them changes the hash. */
export const INPUTS = [
  "scripts/og/cards.ts",
  "scripts/og/render.tsx",
  "scripts/og/build-cards.tsx",
  "src/lib/palette.ts",
  "public/og-fonts/Fraunces-600.ttf",
];

export const fileHash = (buf) => createHash("sha256").update(buf).digest("hex");

/** Hash of the card inputs, plus next's version (next/og draws the PNGs). */
export function inputHash(root = process.cwd()) {
  const h = createHash("sha256");
  for (const f of INPUTS) {
    h.update(`${f}\0`);
    h.update(readFileSync(join(root, f)));
    h.update("\0");
  }
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  h.update(`next@${lock.packages["node_modules/next"].version}`);
  return h.digest("hex");
}

const IMAGE_ROUTE = /^(opengraph-image|twitter-image|icon|apple-icon)\d*\.(js|jsx|ts|tsx|mjs|cjs|mts|cts)$/;

function imageRoutes(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) found.push(...imageRoutes(p));
    else if (IMAGE_ROUTE.test(name)) found.push(p);
  }
  return found;
}

const SOURCE = /\.(js|jsx|ts|tsx|mjs|cjs|mts|cts)$/;
// An import, dynamic import or require of a drawing module.
const DRAWING_IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["'](next\/og|@vercel\/og|[^"']*scripts\/og(?:\/[^"']*)?)["']/;

function sources(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) found.push(...sources(p));
    else if (SOURCE.test(name)) found.push(p);
  }
  return found;
}

function main() {
  const root = process.cwd();
  const problems = [];
  if (!existsSync(join(root, MANIFEST))) {
    problems.push(`${MANIFEST} is missing: run \`npm run og\``);
  } else {
    const manifest = JSON.parse(readFileSync(join(root, MANIFEST), "utf8"));
    if (manifest.inputHash !== inputHash(root)) {
      problems.push(
        `the cards' inputs changed since they were drawn (${INPUTS.join(", ")}, next's version): run \`npm run og\` and commit ${OG_DIR}/ and ${MANIFEST}`,
      );
    }
    const expected = new Set();
    for (const [slug, card] of Object.entries(manifest.cards)) {
      const file = `${slug}.png`;
      expected.add(file);
      const p = join(root, OG_DIR, file);
      if (!existsSync(p)) problems.push(`${OG_DIR}/${file} is missing: run \`npm run og\``);
      else if (fileHash(readFileSync(p)).slice(0, card.hash.length) !== card.hash)
        problems.push(`${OG_DIR}/${file} is not the card in ${MANIFEST}: run \`npm run og\``);
    }
    if (existsSync(join(root, OG_DIR))) {
      for (const f of readdirSync(join(root, OG_DIR)))
        // Dotfiles (Finder's .DS_Store) are gitignored and never deployed.
        if (!f.startsWith(".") && !expected.has(f)) problems.push(`${OG_DIR}/${f} is not in ${MANIFEST}: run \`npm run og\``);
    }
  }
  for (const p of imageRoutes(join(root, "src", "app")))
    problems.push(
      `${relative(root, p)} draws an image at request time inside the Worker: make it a card in scripts/og/cards.ts`,
    );
  for (const p of sources(join(root, "src"))) {
    const m = readFileSync(p, "utf8").match(DRAWING_IMPORT);
    if (m)
      problems.push(
        `${relative(root, p)} imports ${m[1]}: nothing under src/ may draw an image, since it would run in the Worker`,
      );
  }
  if (problems.length) {
    console.error("✗ share cards:");
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log("✓ share cards: committed PNGs match their inputs; nothing under src/ draws an image");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
