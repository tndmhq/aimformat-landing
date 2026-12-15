# Open TODOs — aim-format landing

Deferred deliberately; revisit before (or at) launch.

## Before sharing widely
- [x] **OG image.** Done (2026-07-08), drawn per request by
  `opengraph-image.tsx` routes until 2026-12-15, when they answered 500 on
  Workers and a fix that drew them per request took the site down. Since then
  every card is a static PNG in `public/og/`, drawn by `npm run og` (README,
  Share cards). Metadata/canonical URL also moved to `aimformat.com`.
- [ ] **Buttondown.** Create the list, set `BUTTONDOWN_API_KEY` as a **Cloudflare
  Worker secret** (`npx wrangler secret put BUTTONDOWN_API_KEY`; the API route refuses
  to run in production without it — the live form won't work until it's set), and confirm
  the `editor-interest` tag exists so tagged signups don't error. (Site is live at
  [aimformat.com](https://aimformat.com) as of 2026-07-09.)

## Content queued behind product milestones
- [x] **Publish the draft spec publicly.** Done (2026-07-10): the repo is public
  with the spec at its root
  ([tndmhq/aimformat `spec.md`](https://github.com/tndmhq/aimformat/blob/main/spec.md),
  v0.2 as of this note), and site links such as the `llms.txt` Docs list point
  at the spec directly rather than the repo root.
- [ ] **Status / roadmap strip** ("Now: the v0.3 spec, the Python SDK and the
  MCP server") so present-tense feature claims are anchored to a visible timeline;
  exact Next/Later copy decided when the strip ships.
- [x] **Editor landing page.** Done: the editor site serves
  [usetndm.com](https://usetndm.com), reachable from
  [`/editors`](src/app/editors/page.tsx) and `llms.txt`; the newsletter
  checkbox segments editor-interested subscribers via the Buttondown tag.
- [x] **Direct footer link to the editor site.** Done (2026-10-01): the
  Imprint column links [usetndm.com](https://usetndm.com) ("Tndm, an editor
  for .aim") right under the neutral `/editors` pointer.
- [x] **GitHub link** in header/footer once the repo is public. Done (2026-07-10):
  live repo links in the hero (secondary "View the source" CTA), header, footer, and
  newsletter seal; FAQ + JSON-LD updated. Repo is public at
  [tndmhq/aimformat](https://github.com/tndmhq/aimformat).

## To discuss
- [ ] **Ledger table review** (chapter 7, "Where .aim sits"). The table self-grades `.aim` with five checkmarks
  while it's unreleased, and a couple of competitor cells are simplified
  ("PDF read-only", DOCX row). Consider adding a "bespoke AST / ProseMirror JSON"
  row — the substrate chapter already argues against that approach and it's the actual incumbent in
  AI editors. Parked pending discussion.

## Deferred PR review findings

### P2/P3

- 2026-12-15, aimformat-landing#17, P2, `open-next.config.ts:4`: every page, `/sitemap.xml`,
  `/robots.txt` and the icons are still rendered inside the Worker on each request.
  `defineCloudflareConfig()` means `incrementalCache: "dummy"` with cache interception
  off, so the prerendered pages are never served. This is the same mechanism that made the
  share cards draw per request; pages are cheap enough today (the smoke test passes on
  Workers Free), but the CPU cost per page was never measured. Fix: the
  static-assets incremental cache plus `enableCacheInterception: true`, smoke-tested on a
  preview. The deploy path then has to populate the cache (`opennextjs-cloudflare deploy`,
  a Workers Builds setting); check how first. Found by Fable reviewing the PR, standing in
  for Codex.
