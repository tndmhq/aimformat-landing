#!/usr/bin/env node
/**
 * Smoke test of a deployed version of the site, on Cloudflare itself.
 *
 *   node scripts/smoke.mjs <base-url> [--rounds 3] [--concurrency 4]
 *
 * <base-url> is a preview version's URL (https://<version>-<worker>.<subdomain>.workers.dev,
 * the "Version ID" of the Workers Builds check on the PR's head commit) before
 * a merge, or the production origin after the deploy.
 *
 * Why it exists: the site runs on Cloudflare Workers Free, 10 ms of CPU per
 * request. A change that does real work per request (on 15 December 2026,
 * share cards drawn at request time) passes `npm run preview`, which enforces
 * no CPU limit, and then takes the site down: Cloudflare kills the requests
 * and page requests on the same instance fail with them. Preview URLs do
 * enforce the limit, and a burst of a dozen requests trips it reliably.
 *
 * What it does: reads the sitemap, adds the unlisted pages, then requests
 * every page and every share image the pages advertise, `--rounds` times with
 * `--concurrency` requests in flight. It fails unless every page answers 200
 * with its content type, and every image answers 200 image/png, 1200x630,
 * under 1 MB, served as a static file (no x-opennext header, so the Worker
 * never ran; HTML pages must carry that header, or the check means nothing). Each page must carry absolute og:image and twitter:image URLs on
 * the canonical origin, twitter:card summary_large_image, og:image:width and
 * height, and an og:title that names the brand.
 *
 * A preview build advertises the canonical origin (metadataBase and the
 * sitemap name it), so every advertised URL is checked to be on that origin
 * and then requested on <base-url> with the same path: a preview is tested
 * against its own files, never production's.
 *
 * The per-repo block below differs between aimformat-landing and
 * tndm-landing; the rest of the file is identical in both: change both.
 */

// ---- per-repo block --------------------------------------------------------
const SITE = {
  origin: "https://aimformat.com",
  brand: ".aim",
  // Pages left out of the sitemap on purpose.
  extraPaths: [],
  // Expected content type by path; every other page is text/html.
  contentTypes: { "/llms.txt": "text/plain" },
};
// ---- end of per-repo block -------------------------------------------------

const MAX_IMAGE_BYTES = 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const TIMEOUT_MS = 30_000;

function parseArgs(argv) {
  const opts = { rounds: 3, concurrency: 4, base: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--rounds" || a === "--concurrency") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) usage(`${a} takes a whole number of at least 1`);
      opts[a.slice(2)] = n;
    } else if (a.startsWith("-")) usage(`unknown option ${a}`);
    else if (!opts.base) opts.base = a;
    else usage(`unexpected argument ${a}`);
  }
  if (!opts.base) usage("missing <base-url>");
  let url;
  try {
    url = new URL(opts.base);
  } catch {
    usage(`not a URL: ${opts.base}`);
  }
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1")
    usage(`use https: ${opts.base}`);
  opts.base = url.origin;
  return opts;
}

function usage(msg) {
  console.error(`smoke: ${msg}\nusage: node scripts/smoke.mjs <base-url> [--rounds 3] [--concurrency 4]`);
  process.exit(2);
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENTITIES[e] ?? m;
  });
}

/** Every <meta> tag as { key: property or name, content }. */
function metas(html) {
  const out = [];
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = {};
    for (const [, k, v] of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[k.toLowerCase()] = decode(v);
    const key = attrs.property ?? attrs.name;
    if (key && attrs.content !== undefined) out.push({ key, content: attrs.content });
  }
  return out;
}

/** Path and query of a URL that must be on the canonical origin, or null. */
function canonicalPath(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  return u.origin === SITE.origin ? u.pathname + u.search : null;
}

async function get(base, path) {
  const started = Date.now();
  try {
    const res = await fetch(base + path, {
      redirect: "manual",
      headers: { "user-agent": "tndm-smoke/1" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, body, ms: Date.now() - started };
  } catch (e) {
    return { status: 0, error: e.name === "TimeoutError" ? `no answer in ${TIMEOUT_MS / 1000} s` : String(e), ms: Date.now() - started };
  }
}

/** Why a failed response failed, in a few words. */
function describe(r) {
  if (r.status === 0) return r.error;
  const text = r.body.subarray(0, 8000).toString("utf8");
  if (/exceeded resource limits|Error 1102/i.test(text)) return `${r.status} Cloudflare CPU limit (Worker exceeded resource limits)`;
  const title = text.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim();
  return `${r.status} ${r.headers.get("content-type") ?? "no content type"}${title ? ` "${decode(title)}"` : r.body.length < 80 ? ` "${text.trim()}"` : ""}`;
}

function checkPage(path, r) {
  const want = SITE.contentTypes[path] ?? "text/html";
  if (r.status !== 200) return describe(r);
  const type = r.headers.get("content-type") ?? "";
  if (!type.startsWith(want)) return `content type ${type || "none"}, expected ${want}`;
  // The positive control for checkImage: if pages stop carrying the header
  // (poweredByHeader off, a cache in front), its absence on an image no
  // longer proves the Worker was skipped, so fail and rethink the check.
  if (want === "text/html" && !r.headers.has("x-opennext"))
    return "no x-opennext header, so the static-file check on images proves nothing: update smoke.mjs";
  return null;
}

function checkImage(r) {
  if (r.status !== 200) return describe(r);
  const type = r.headers.get("content-type") ?? "";
  if (!type.startsWith("image/png")) return `content type ${type || "none"}, expected image/png`;
  if (r.headers.has("x-opennext")) return "served by the Worker (x-opennext), not as a static file";
  const b = r.body;
  if (b.length > MAX_IMAGE_BYTES) return `${b.length} bytes, over 1 MB`;
  if (b.length < 24 || PNG_SIGNATURE.some((v, i) => b[i] !== v)) return "not a PNG";
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  if (w !== 1200 || h !== 630) return `${w}x${h}, expected 1200x630`;
  return null;
}

/** Problems with a page's share tags; also collects the image paths. */
function checkTags(path, html, images) {
  const problems = [];
  const tags = metas(html);
  const all = (k) => tags.filter((t) => t.key === k).map((t) => t.content);
  const one = (k) => all(k)[0];
  for (const key of ["og:image", "twitter:image"]) {
    const urls = all(key);
    if (urls.length === 0) problems.push(`no ${key}`);
    for (const u of urls) {
      const p = canonicalPath(u);
      if (p === null) problems.push(`${key} ${u} is not an absolute URL on ${SITE.origin}`);
      else images.add(p);
    }
  }
  if (one("twitter:card") !== "summary_large_image") problems.push(`twitter:card is ${one("twitter:card") ?? "missing"}`);
  if (one("og:image:width") !== "1200" || one("og:image:height") !== "630")
    problems.push(`og:image:width/height ${one("og:image:width")}x${one("og:image:height")}, expected 1200x630`);
  const title = one("og:title");
  if (!title || !title.includes(SITE.brand)) problems.push(`og:title "${title ?? ""}" does not name ${SITE.brand}`);
  return problems.map((p) => `${path}: ${p}`);
}

async function pool(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]);
      }
    }),
  );
  return results;
}

async function main() {
  const { base, rounds, concurrency } = parseArgs(process.argv.slice(2));
  console.log(`smoke: ${base} (${rounds} rounds, ${concurrency} in flight)`);
  const failures = [];
  const fail = (what, why) => failures.push(`${what}: ${why}`);

  const sitemap = await get(base, "/sitemap.xml");
  const pages = new Set(SITE.extraPaths);
  if (sitemap.status !== 200) fail("/sitemap.xml", describe(sitemap));
  else {
    let listed = 0;
    for (const [, loc] of sitemap.body.toString("utf8").matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
      const u = decode(loc);
      const p = canonicalPath(u);
      if (p === null) fail("/sitemap.xml", `${u} is not on ${SITE.origin}`);
      else pages.add(p === "" ? "/" : p);
      listed++;
    }
    if (listed === 0) fail("/sitemap.xml", "lists no pages");
  }
  const pageList = [...pages];

  // Round 1 reads the pages' tags to learn which images they advertise.
  const images = new Set();
  let requests = 1;
  let failed = sitemap.status === 200 ? 0 : 1;
  const first = await pool(pageList, concurrency, (p) => get(base, p));
  let firstBad = 0;
  first.forEach((r, i) => {
    const p = pageList[i];
    const why = checkPage(p, r);
    if (why) {
      firstBad++;
      fail(`round 1 ${p}`, why);
    } else if ((SITE.contentTypes[p] ?? "text/html") === "text/html") {
      for (const problem of checkTags(p, r.body.toString("utf8"), images)) fail("tags", problem);
    }
  });

  const imageList = [...images];
  for (let round = 1; round <= rounds; round++) {
    const jobs = [
      ...(round === 1 ? [] : pageList.map((p) => ({ p, kind: "page" }))),
      ...imageList.map((p) => ({ p, kind: "image" })),
    ];
    const results = await pool(jobs, concurrency, (j) => get(base, j.p));
    let bad = round === 1 ? firstBad : 0;
    results.forEach((r, i) => {
      const { p, kind } = jobs[i];
      const why = kind === "page" ? checkPage(p, r) : checkImage(r);
      if (why) {
        bad++;
        fail(`round ${round} ${p}`, why);
      }
    });
    const done = round === 1 ? [...first, ...results] : results;
    requests += done.length;
    failed += bad;
    console.log(`  round ${round}: ${done.length} requests, ${bad} failed, slowest ${Math.max(0, ...done.map((r) => r.ms))} ms`);
  }

  console.log(`  ${pageList.length} pages: ${pageList.join(" ")}`);
  console.log(`  ${imageList.length} images: ${imageList.join(" ")}`);
  if (failures.length) {
    console.error(`✗ smoke failed: ${failed} of ${requests} requests failed, ${failures.length} problems`);
    for (const f of failures) console.error(`  ${f}`);
    process.exit(1);
  }
  console.log(`✓ smoke passed: ${requests} requests, every page and image as expected`);
}

main();
