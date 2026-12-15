#!/usr/bin/env bash
# after-deploy.sh: the production guard, run by .github/workflows/after-deploy.yml
# on every push to main (Workers Builds deploys main on its own).
#
#   bash scripts/after-deploy.sh guard   wait for this commit's deploy, smoke
#                                        production, roll back at the first failure
#   bash scripts/after-deploy.sh check   only read the Worker's deployments: proves
#                                        the Cloudflare token can read them (its Edit
#                                        permission is first used by a real rollback)
#
# Why: the Worker runs on Workers Free (10 ms of CPU per request). On 2026-12-15
# a change that passed every local check took the site down, because only
# Cloudflare enforces that limit. scripts/smoke.mjs catches it; this script
# runs it against production after every deploy, without anyone watching, and
# rolls back when it fails.
#
# Order matters (learned from the 2026-12-15 deploys): a deploy does not switch
# every request at once, so the smoke waits until this commit's version serves
# 100% of requests and then a further minute; smoking earlier can hit the
# previous version and fail for no fault of the new one.
#
# A rollback must land on something that works, so it tries the earlier
# versions newest first, at most two, and smokes each. If none passes, the
# failure is probably not this deploy's (a Cloudflare incident, or the runner
# being blocked), so it puts this commit's version back and says so.
#
# Needs: WORKER (the Worker's name), SITE (the production origin),
# CLOUDFLARE_API_TOKEN (Workers Scripts: Edit), CLOUDFLARE_ACCOUNT_ID,
# GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA, and node_modules (wrangler). Bash,
# jq and gh come with GitHub's ubuntu runners. Kept identical in
# aimformat-landing and tndm-landing; the workflow sets the per-repo values.
set -euo pipefail
: "${WORKER:?}" "${SITE:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}"
mode=${1:-guard}
sha7=${GITHUB_SHA:0:7}

wr() { npx --no-install wrangler "$@"; }
# retry <command...>: three tries, 5 s apart; Cloudflare's API sometimes fails one call.
retry() {
  local i
  for i in 1 2 3; do
    "$@" && return 0
    [ "$i" -lt 3 ] && sleep 5
  done
  return 1
}
# The active deployment's versions as compact JSON, [{"id":..,"pct":..}].
active() { retry wr deployments status --json | jq -c '[.versions[] | {id: .version_id, pct: .percentage}]'; }
only() { printf '[{"id":"%s","pct":100}]' "$1"; }
# wait_active <version> <tries>: succeeds once <version> serves 100% of requests.
wait_active() {
  local now _
  for _ in $(seq 1 "$2"); do
    now=$(active) || now=""
    [ "$now" = "$(only "$1")" ] && return 0
    sleep 10
  done
  return 1
}
smoke() { node scripts/smoke.mjs "$SITE"; }

if [ "$mode" = check ]; then
  echo "Reading $WORKER's deployments with the Cloudflare token:"
  retry wr deployments status --json | jq '{created_on, versions}'
  echo "Deployments on record: $(retry wr deployments list --json | jq length)"
  exit 0
fi
[ "$mode" = guard ] || { echo "::error::unknown mode $mode (guard or check)"; exit 2; }

# 1. Find the version this push deployed and wait until it serves 100%.
#    The newest "Workers Builds" check run on the commit names it. A commit that
#    was also built on a branch has an older preview check too, whose version is
#    never deployed, so a version counts only once it is on the deployments list.
check="Workers Builds: $WORKER"
query=$(jq -rn --arg c "$check" '$c | @uri')
latest_check() {
  gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/check-runs?check_name=$query&filter=all" \
    --jq '[.check_runs[]] | sort_by(.started_at) | last // {} | {status, conclusion, started_at, summary: .output.summary}'
}
version="" live=0
for _ in $(seq 1 150); do # 25 minutes
  run=$(latest_check) || run="{}"
  if [ "$(jq -r '.status // ""' <<<"$run")" != completed ]; then
    sleep 10
    continue
  fi
  conclusion=$(jq -r '.conclusion' <<<"$run")
  if [ "$conclusion" != success ]; then
    # wrangler deploy makes the version live before its last steps, so a failed
    # build can still have deployed: smoke whatever went live after it started.
    started=$(jq -r '.started_at // ""' <<<"$run")
    dep=$(retry wr deployments status --json) || dep="{}"
    created=$(jq -r '.created_on // ""' <<<"$dep")
    if [[ -n "$started" && -n "$created" && "$created" > "$started" ]]; then
      version=$(jq -r 'if (.versions | length) == 1 then .versions[0].version_id else "" end' <<<"$dep")
      if [ -z "$version" ]; then
        echo "::error::the build of $sha7 ended \"$conclusion\" and a split deployment went live after it started: check the dashboard now"
        exit 1
      fi
      echo "::warning::the build of $sha7 ended \"$conclusion\", but $version went live after it started: smoking it"
      live=1
      break
    fi
    echo "::notice::the build of $sha7 ended \"$conclusion\" and deployed nothing: production is unchanged"
    exit 0
  fi
  v=$(jq -r '.summary // ""' <<<"$run" | grep -o 'Version ID: [0-9a-f-]*' | head -1 | cut -d' ' -f3 || true)
  if [ -z "$v" ]; then
    echo "::error::the \"$check\" check on $sha7 names no Version ID: check the dashboard"
    exit 1
  fi
  list=$(retry wr deployments list --json) || list="[]"
  if jq -e --arg v "$v" 'any(.[]; any(.versions[]; .version_id == $v))' <<<"$list" >/dev/null; then
    version=$v
    if jq -e --arg v "$v" '(map(any(.versions[]; .version_id == $v)) | rindex(true)) as $i | $i != null and $i < (length - 1)' <<<"$list" >/dev/null; then
      echo "::notice::$version ($sha7) was already replaced by a newer deployment, whose own run smokes it"
      exit 0
    fi
    now=$(active) || now=""
    if [ "$now" = "$(only "$version")" ]; then
      live=1
      break
    fi
  fi
  sleep 10
done
if [ "$live" != 1 ]; then
  echo "::error::$sha7 is not serving 100% of production after 25 minutes (version: ${version:-unknown}); not smoking, not rolling back"
  exit 1
fi
echo "$sha7 is live as $version"
sleep 60

# 2. Smoke production.
if smoke; then
  echo "::notice::production smoke passed on $version ($sha7)"
  exit 0
fi

# 3. Roll back, unless something else has changed production meanwhile.
now=$(active) || now=""
if [ "$now" != "$(only "$version")" ]; then
  echo "::error::smoke failed on $version, but production is not (or no longer known to be) on it alone (${now:-unreadable}): NO ROLLBACK happened, check the dashboard now"
  exit 1
fi
if ! list=$(retry wr deployments list --json); then
  echo "::error::smoke failed on $version and the deployments list could not be read: NO ROLLBACK happened, check the dashboard now"
  exit 1
fi
candidates=$(jq -r --arg v "$version" '
  [.[] | select((.versions | length) == 1 and .versions[0].percentage == 100)
       | .versions[0].version_id | select(. != $v)]
  | reverse | reduce .[] as $x ([]; if any(.[]; . == $x) then . else . + [$x] end)
  | .[:2] | .[]' <<<"$list")
if [ -z "$candidates" ]; then
  echo "::error::smoke failed on $version and there is no earlier version to roll back to: check the dashboard now"
  exit 1
fi
tried=""
for c in $candidates; do
  echo "Rolling back to $c"
  if ! retry wr rollback "$c" --message "auto-rollback: smoke failed on $sha7" --yes; then
    echo "::error::smoke failed on $version and the rollback to $c failed${tried:+ (after trying $tried)}: check the dashboard now"
    exit 1
  fi
  if ! wait_active "$c" 30; then
    echo "::error::rolled back to $c, but it is not serving 100% after 5 minutes: check the dashboard now"
    exit 1
  fi
  sleep 60
  if smoke; then
    echo "::error::rolled $WORKER back from $version to $c, because the production smoke failed on $sha7; it passes on $c. Revert the merge on main, or the next push deploys it again."
    exit 1
  fi
  tried="$tried $c"
done

# 4. The earlier versions fail too: probably not this deploy's fault. Put it back.
if retry wr rollback "$version" --message "auto-rollback: earlier versions fail too, restoring $sha7" --yes; then
  restored="restored $version"
else
  restored="restoring $version FAILED, production is on the last version tried"
fi
echo "::error::the production smoke failed on $version and on the earlier versions tried ($tried ); the cause is probably outside this deploy (a Cloudflare incident, or the runner being blocked); $restored. Check the site and the dashboard now."
exit 1
