# AGENTS.md

Guidance for AI agents working in this repository (cross-agent standard file;
Claude Code reads it via the pointer in `CLAUDE.md`).

## Repository

`aimformat-landing` — the **public** marketing site for the open
[`.aim` format](https://github.com/tndmhq/aimformat) (developer audience).
Next.js 16 / React 19 / Tailwind v4; see [`README.md`](README.md) for stack,
structure, and the newsletter setup, and [`TODO.md`](TODO.md) for deferred
work. The editor's landing site is a separate private repo (`tndm-landing`).

**This repo is public: no strategy, pricing, competitor framing, or YC
material.** Exception (Luca, 2026-07-16): biographical credentials may name
a past employer's batch — "Typewise (YC S22)" is fine; Tndm's own YC plans
are not. Site copy follows the writing guidelines kept in the private
workspace (`tndm-workspace/knowledge/`).

## Deploys

- **Nothing heavy runs per request.** The Worker is on Workers Free, 10 ms of
  CPU per request; past that Cloudflare kills the request, and page requests
  on the same instance fail with it (outage of 2026-12-15). Images are static
  files: share cards are drawn by `npm run og` and committed (README, Share
  cards), and `scripts/check-og-cards.mjs` plus an eslint rule keep `next/og`
  out of `src/`.
- **Smoke on Cloudflare before a merge and after every deploy** (maintainer,
  2026-12-15). A PR merges only after a clean Codex pass and
  `npm run smoke -- <the Preview URL of the PR's head commit>` passing, with
  the output pasted in the PR. After the merge, the "After deploy" GitHub
  Action smokes https://aimformat.com once the new version is active at 100%
  and rolls back at the first failure (README, Deployment): watch it go
  green, and on a red run read its log, check the dashboard and revert the
  merge on `main`. Smoking production by hand works too, but only once
  Deployments shows the new version active at 100%, plus a minute. Merge only
  while someone can also roll back by hand (dashboard access, or
  `npx wrangler whoami` working). `npm run preview` enforces no CPU limit and
  proves nothing about it.

## Conventions

> **Source of truth: [`tndmhq/aimformat` `AGENTS.md`](https://github.com/tndmhq/aimformat/blob/main/AGENTS.md)
> — vendored stub; read the full text there and re-sync periodically.**

- **Packages:** web-search the latest stable version first, then install/pin
  that exact version (`npm install <name>@<version>`). Never from memory.
- **Plan before implementing** anything non-trivial; before implementing, have
  the other vendor's strongest model review the plan (Codex for a Claude
  agent's plan, Claude for a Codex agent's); confirm when interactive.
- **Memory:** this repo has no `docs/` memory tiers (placeholder-scale);
  durable decisions about the site go in the workspace log, technical
  format decisions in `aimformat`; never an agent's private memory store (Claude Code's per-user memory, Codex
  memories): no other agent or human can see it.
- **Agent-friendliness:** suggest repo improvements for future agents
  proactively.
- **Review your own diff before a reviewer does:** same bar as the reviewer,
  no nits; for a fix, ask what it breaks. Fix everything a round raised, then
  request ONE re-review for the batch, and never on a commit whose checks are
  not green.
- **The pre-commit hook is mandatory:** `git config core.hooksPath .githooks`
  once per clone; never `--no-verify`, `-n` or a hooksPath override; fix what
  it reports and commit again.
- **Report the decisions you made without the maintainer:** unattended work
  keeps a decision | why | where table as it goes and repeats it at the top of
  the final report, unasked.
- **Prefer the right design over a backward-compatible workaround.** When
  requirements expose a weak design, refactor or replace it rather than add
  shims, parallel paths, or hacks. How far that licence runs is a per-repo
  fact, so establish it before invoking this: **internal** structures and APIs
  are never a constraint, but anything already **published** — a released
  package, a frozen spec, a public endpoint, a persisted file format — is a
  compatibility requirement, and redesigning it is a deliberate, versioned
  step rather than a free hand.

## Type rules (maintainer, 2026-09-29)

- **No monospace font anywhere**, OG images included. The annotation voice is
  `.label-note` and code is `.code-text`, both Newsreader with lining tabular
  figures (`src/app/globals.css`, components layer so call-site `text-*`
  utilities can tune the size). Don't add a `font-mono`/`*-mono` class or a
  third family; Tailwind's own mono theme is switched off in `@theme`.
- **No separating dot** (middle dot, bullet and relatives) and **no section
  sign**, in copy or comments. Don't swap in a pipe, slash or dash between
  facts either: use label/value rows, commas, sentences, "Fig. 3." captions,
  or left/right position (`RunningHead`, `LeafCard` `runningHead`). Chapter
  numerals are bare (`n="4"`), nav links carry names only, tab titles read
  `.aim: <page>`.
- `scripts/check-type-rules.mjs` enforces both and runs before every
  `npm run build` (so Workers Builds refuses to deploy a violation). Its
  shared logic is kept identical with tndm-landing and tndm; only the
  per-repo block at the top differs. The editor's `document-content` pragma
  is not allowed here (`ALLOW_PRAGMA = false`): this site renders no user
  document, so the guard reports the pragma instead of honoring it.

<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->
