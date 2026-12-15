#!/usr/bin/env bash
# after-deploy.sh: the production guard, run by .github/workflows/after-deploy.yml
# on every push to main (Workers Builds deploys main on its own).
#
#   bash scripts/after-deploy.sh guard   wait for this commit's deploy, smoke
#                                        production, roll back at the first failure
#   bash scripts/after-deploy.sh check   only read the Worker's deployments, to
#                                        prove the Cloudflare token works
#
# Why: the Worker runs on Workers Free (10 ms of CPU per request). On 2026-12-15
# a change that passed every local check took the site down, because only
# Cloudflare enforces that limit. scripts/smoke.mjs catches it; this script
# runs it against production after every deploy, without anyone watching, and
# rolls back to the previous version when it fails.
#
# Order matters (knowledge from the 2026-12-15 deploys): a deploy does not
# switch every request at once, so the smoke waits until this commit's version
# is the active deployment at 100% and then a further minute; smoking earlier
# can hit the previous version and fail for no fault of the new one.
#
# Needs: WORKER (the Worker's name), SITE (the production origin),
# CLOUDFLARE_API_TOKEN (Workers Scripts: Edit), CLOUDFLARE_ACCOUNT_ID,
# GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, and node_modules (wrangler).
# Kept identical in aimformat-landing and tndm-landing; the workflow sets the
# per-repo values.
set -euo pipefail
: "${WORKER:?}" "${SITE:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}"
mode=${1:-guard}
sha7=${GITHUB_SHA:0:7}

wr() { npx --no-install wrangler "$@"; }
# The active deployment's versions, as compact JSON: [{"id":..,"pct":..}].
active() { wr deployments status --json | jq -c '[.versions[] | {id: .version_id, pct: .percentage}]'; }

if [ "$mode" = check ]; then
  echo "Reading $WORKER's deployments with the Cloudflare token:"
  wr deployments status --json | jq '{created_on, versions}'
  echo "Deployments on record: $(wr deployments list --json | jq length)"
  exit 0
fi
[ "$mode" = guard ] || { echo "::error::unknown mode $mode (guard or check)"; exit 2; }

# 1. The Workers Builds check on this commit: its outcome and the version it deployed.
check="Workers Builds: $WORKER"
query=$(jq -rn --arg c "$check" '$c | @uri')
status="" run=""
for _ in $(seq 1 90); do
  run=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/check-runs?check_name=$query" \
    --jq '.check_runs[0] // {} | {status, conclusion, summary: .output.summary}') || run="{}"
  status=$(jq -r '.status // ""' <<<"$run")
  [ "$status" = completed ] && break
  sleep 10
done
if [ "$status" != completed ]; then
  echo "::error::no completed \"$check\" check on $sha7 after 15 minutes: check the dashboard"
  exit 1
fi
conclusion=$(jq -r '.conclusion' <<<"$run")
if [ "$conclusion" != success ]; then
  echo "::notice::the build of $sha7 ended \"$conclusion\": nothing was deployed, production is unchanged"
  exit 0
fi
version=$(jq -r '.summary' <<<"$run" | grep -o 'Version ID: [0-9a-f-]*' | head -1 | cut -d' ' -f3)
if [ -z "$version" ]; then
  echo "::error::the \"$check\" check names no Version ID"
  exit 1
fi
ours="[{\"id\":\"$version\",\"pct\":100}]"
echo "$sha7 deployed as version $version"

# 2. Wait until it is the active deployment at 100%, then let the rollout settle.
now=""
for _ in $(seq 1 60); do
  now=$(active)
  [ "$now" = "$ours" ] && break
  sleep 10
done
if [ "$now" != "$ours" ]; then
  echo "::error::version $version is not the active deployment at 100% after 10 minutes (active: $now); not smoking, not rolling back"
  exit 1
fi
sleep 60

# 3. Smoke production.
if node scripts/smoke.mjs "$SITE"; then
  echo "::notice::production smoke passed on $version ($sha7)"
  exit 0
fi

# 4. Roll back, unless something else has changed production meanwhile.
now=$(active)
if [ "$now" != "$ours" ]; then
  echo "::error::smoke failed on $version, but the active deployment changed meanwhile ($now): not rolling back, check the dashboard now"
  exit 1
fi
prev=$(wr deployments list --json | jq -r --arg v "$version" '
  [.[] | select((.versions | length) == 1 and .versions[0].percentage == 100 and .versions[0].version_id != $v)]
  | last | .versions[0].version_id // empty')
if [ -z "$prev" ]; then
  echo "::error::smoke failed on $version and there is no earlier version to roll back to: check the dashboard now"
  exit 1
fi
wr rollback "$prev" --message "auto-rollback: smoke failed on $sha7" --yes
sleep 60
if node scripts/smoke.mjs "$SITE"; then
  after="production smoke passes again on $prev"
else
  after="the smoke test STILL FAILS on $prev: check the dashboard now"
fi
echo "::error::rolled $WORKER back from $version to $prev, because the production smoke failed on $sha7; $after. Revert the merge on main, or the next push deploys it again."
exit 1
