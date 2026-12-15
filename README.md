# .aim format landing page

The landing page for [`.aim`](https://github.com/tndmhq/aimformat), the open
AI-native document format (by Tndm). This is the *format* site; the editor site
lives separately.

Design direction: "The Standing Type", a fine-press manuscript treatment where the
page itself is the product demo. The hero is a rendered `.aim` leaf marked up in
red/green editor's ink (the three-lane track-changes primitive) with a half-peeled
"view source" plate beneath. Printed as a two-ink press run — a spring hunter
green leads (display, actions) with a madder rubric for eyebrows and marks; no
text run ever mixes inks. `redline`/`greenline` are reserved exclusively for the
track-changes metaphor. Palette: `src/app/globals.css` `:root` block, mirrored
for TS consumers in `src/lib/palette.ts`.

Type: two families only, Fraunces for display and Newsreader for everything
else. There is no monospace face on the site, and no separating dot or section
sign in any string (maintainer rule, 2026-09-29). Labels, running heads,
captions and meta facts use the `.label-note` class; code, commands and file
source use `.code-text`, where the dark plate or highlight marks it as code.
Both are Newsreader with lining tabular figures, defined in
`src/app/globals.css`. A command inside prose is an `InlineCode` chip. Facts go
in label/value rows, short lists in commas, running heads left and right by
position. `npm run check:type` enforces the rules (any fixed-width face or
token, any banned glyph, typed or escaped), and `npm run build` runs it first,
so a violation cannot deploy.

The primary call to action is the newsletter. The public
[repository](https://github.com/tndmhq/aimformat) is linked as a secondary, deliberately
less-prominent CTA (the hero "View the source" button, plus quiet links in the header and
footer). Repo links are centralized in `RepoLink`/`REPO_URL` in
[`src/components/aim/primitives.tsx`](src/components/aim/primitives.tsx). A
**Quickstart** section (`src/components/landing/quickstart.tsx`) is the newsletter's
developer-facing counterpart: a copy-paste `pip install aimformat` "act now" moment
ahead of the newsletter CTA.

## Stack

- [Next.js 16](https://nextjs.org) (App Router), React 19, TypeScript
- Tailwind CSS v4
- [shadcn/ui](https://ui.shadcn.com) (Base UI primitives): Input, Accordion, Badge
- Fonts via `next/font/google` (self-hosted at build)
- Dependency-free syntax highlighter for the `.aim` code samples (`src/lib/highlight.tsx`)

## Getting started

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production build
npm run start    # serve the production build
npm run lint
npm run check:type   # no monospace, separating dots or section signs
npm run og           # draw the share cards into public/og/ (commit them)
npm run smoke -- <url>   # test a deployed version on Cloudflare (see Deployment)
```

## Share cards

The image in a link preview is a static PNG in `public/og/`, one per page.
`npm run og` draws them from `scripts/og/cards.ts` and writes
`src/lib/og-manifest.json`, which the page metadata reads; both are
committed. Cloudflare serves the PNGs as plain files, so the Worker never
draws one. That matters: drawing a card takes up to 1.5 s of CPU, and on the
Workers Free plan the Worker gets 10 ms per request. On 15 December 2026,
cards drawn per request took the site down.

To change a card, edit `scripts/og/cards.ts`, run `npm run og`, look at the
PNG, and commit it with the manifest. `npm run build` and the pre-commit hook
refuse a card that was not drawn again after a change, and any
`opengraph-image` route under `src/app`.

## Newsletter signup

The form posts to `POST /api/subscribe`
([`src/app/api/subscribe/route.ts`](src/app/api/subscribe/route.ts)), which validates
the address and forwards it to Buttondown. An optional "keep me posted on the
Tndm editor" checkbox rides along and becomes an `editor-interest` tag on the
subscriber, so editor demand stays measurable.

- Production: set `BUTTONDOWN_API_KEY` as a Cloudflare Worker secret (see
  [Deployment](#deployment); key from <https://buttondown.com/settings/api>). The route
  fails loudly if the key is missing in production: the filesystem there is ephemeral,
  so a silent fallback would drop addresses.
- Local dev: with no key set, signups append to `data/subscribers.json`
  (git-ignored) so the form works out of the box. Duplicates are a no-op; invalid
  addresses return `422`.

## Structure

```
src/
  app/
    layout.tsx              # fonts, metadata, viewport
    page.tsx                # composes the sections + JSON-LD
    globals.css             # paper palette + design tokens (Tailwind v4 @theme)
    api/subscribe/route.ts  # newsletter capture (stub, provider-swappable)
  components/
    aim/                    # design primitives (CodePlate, LeafCard, RedlineDemo, InkStamp, ...)
    landing/                # page sections (Hero, Manifesto, ThreeLanes, Anatomy, ...)
    ui/                     # shadcn/ui components
  lib/
    snippets.ts             # the real .aim code samples shown on the page
    highlight.tsx           # tiny markup/json/shell highlighter for the inked-plate code
```

## Deployment

Hosted on Cloudflare Workers via the [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare)
adapter. (Next.js 16 with a Node-runtime API route isn't a fit for static export or the
older Pages/`next-on-pages` edge path; OpenNext on Workers is the supported route.) Live at
[aimformat.com](https://aimformat.com): Worker `aimformat-landing`, Cloudflare account
`luca.campanella1@gmail.com`.

How it deploys: push to `main`. This repo is connected to Cloudflare Workers Builds,
so every push to `main` auto-builds and deploys (it runs `npx opennextjs-cloudflare build`,
then `npx wrangler deploy`; ~1–2 min to go live). That's the normal path: merge to `main`
and the live site follows, with no manual step. The `aimformat.com` custom domain is
declared as a route in [`wrangler.jsonc`](wrangler.jsonc), so it stays attached on every
build.

Manual deploy (fallback), for an out-of-band publish (CI down, or before a build
finishes):

```bash
npm run deploy     # opennextjs-cloudflare build + wrangler deploy; live in ~30–60s
npm run preview    # optional: run the Workers build locally under workerd
```

Every pushed branch also builds as a preview version with its own URL,
`https://<version>-aimformat-landing.<subdomain>.workers.dev`; the Workers
Builds check on the commit gives the full Preview URL. Preview URLs run on
Cloudflare with the same CPU limit as production; `npm run preview` does
not, so passing there proves nothing about CPU. Before merging, and again
after every deploy:

```bash
npm run smoke -- <the PR's Preview URL>   # before merging
npm run smoke -- https://aimformat.com    # after a deploy: GitHub Actions runs this for you
```

**After every push to `main`, GitHub Actions guards production**
([`.github/workflows/after-deploy.yml`](.github/workflows/after-deploy.yml),
[`scripts/after-deploy.sh`](scripts/after-deploy.sh)). It waits for the
Workers Builds check on the commit and for that version to be the active
deployment at 100%, gives the rollout a minute, runs the smoke test against
https://aimformat.com, and at the first failure rolls back with `wrangler rollback`, trying
the earlier versions newest first (at most two) until one passes the smoke
test. If neither does, it stops on the last one tried and says so: the cause
may be outside the deploy, or the new smoke test may expect something the
earlier versions lack. A red "After deploy" run means production was rolled
back, or needs a look; GitHub emails the pusher. After a rollback, revert the
merge on `main`, or the next push deploys it again. To prove the Cloudflare
token can still read the deployments, run the workflow by hand with mode
`check` (its Edit permission is first used by a real rollback). It reads the
secrets `CLOUDFLARE_API_TOKEN` (an API token with Workers Scripts: Edit on the
account, no expiry) and `CLOUDFLARE_ACCOUNT_ID`.

To roll back by hand: dashboard, `aimformat-landing`, Deployments, the previous
version's row menu, Rollback (instant), then revert the merge on `main`. When
you smoke production yourself, wait until Deployments shows the new version
as the active deployment at 100%, plus a minute: during a rollout some
requests still reach the previous version, which can make a good deploy fail.
Preview URLs are on in the dashboard and in [`wrangler.jsonc`](wrangler.jsonc)
(`preview_urls`), which `wrangler deploy` re-applies on every deploy.

One-time for manual deploys: Node 20+, `npm install`, and `npx wrangler login` (browser OAuth;
token stored in `~/.wrangler`, auto-refreshes). Workers Builds wiring, if it ever needs redoing:
dashboard → Workers & Pages → `aimformat-landing` → Settings → Build → Connect to Git.

The newsletter secret is set once and persists across deploys:

```bash
npx wrangler secret put BUTTONDOWN_API_KEY   # paste the key when prompted; from buttondown.com/settings/api
```

`/api/subscribe` fails loudly (500) in production without it, by design (the Workers
filesystem is ephemeral, so a silent fallback would drop signups).

Config files:

- [`wrangler.jsonc`](wrangler.jsonc): Worker name, `nodejs_compat`, static-asset binding, `aimformat.com` route.
- [`open-next.config.ts`](open-next.config.ts): OpenNext adapter config (minimal; no incremental cache for this near-static site).
- `next.config.ts`: calls `initOpenNextCloudflareForDev()` so Cloudflare bindings work under `next dev`.
