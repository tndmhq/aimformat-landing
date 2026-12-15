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
# versions newest first, at most two, and smokes each. If neither passes, the
# cause may be outside this deploy (a Cloudflare incident, the runner being
# blocked), or this commit's smoke test may expect something the earlier
# versions lack: it stops on the last version tried and says so. It never puts
# back a version that failed the smoke test, in this run or an earlier one: a
# deployment whose message starts "auto-rollback:" (written by this script)
# marks the version deployed just before it as failed.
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

wr() { timeout 90 npx --no-install wrangler "$@"; }
# retry <command...>: three tries, 5 s apart; Cloudflare's API sometimes fails
# one call. Prints only the successful try's output: wrangler writes to stdout
# when a call fails, which would corrupt the JSON that follows.
retry() {
  local i out
  for i in 1 2 3; do
    if out=$("$@"); then
      printf '%s\n' "$out"
      return 0
    fi
    [ "$i" -lt 3 ] && sleep 5
  done
  return 1
}
# The active deployment's versions as compact JSON, [{"id":..,"pct":..}].
active() { retry wr deployments status --json | jq -c '[.versions[] | {id: .version_id, pct: .percentage}]'; }
only() { printf '[{"id":"%s","pct":100}]' "$1"; }
# wait_active <version> <seconds>: succeeds once <version> serves 100% of requests.
wait_active() {
  local now deadline=$((SECONDS + $2))
  while [ "$SECONDS" -lt "$deadline" ]; do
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
  timeout 30 gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/check-runs?check_name=$query&filter=all" \
    --jq '[.check_runs[]] | sort_by(.started_at) | last // {} | {status, conclusion, started_at, summary: .output.summary}'
}
version="" live=0 misses=0
deadline=$((SECONDS + 1200)) # 20 minutes
while [ "$SECONDS" -lt "$deadline" ]; do
  run=$(latest_check) || run="{}"
  if [ "$(jq -r '.status // ""' <<<"$run")" != completed ]; then
    sleep 10
    continue
  fi
  conclusion=$(jq -r '.conclusion // ""' <<<"$run")
  if [ "$conclusion" != success ]; then
    # In the first two minutes this may still be an earlier branch build of the
    # same commit; this push's own build has registered by then.
    if [ "$SECONDS" -lt 120 ]; then
      sleep 10
      continue
    fi
    # wrangler deploy makes the version live before its last steps, so a failed
    # build can still have deployed: smoke whatever went live after it started.
    started=$(jq -r '.started_at // ""' <<<"$run")
    if ! dep=$(retry wr deployments status --json); then
      echo "::error::the build of $sha7 ended \"$conclusion\" and the deployments could not be read: check the dashboard"
      exit 1
    fi
    created=$(jq -r '.created_on // ""' <<<"$dep") || created=""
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
    # Nothing deployed. Production may still run an unsmoked version (an
    # earlier push's guard cancelled while it waited its turn), so smoke it.
    if smoke; then
      echo "::notice::the build of $sha7 ended \"$conclusion\" and deployed nothing; production passes the smoke test"
      exit 0
    fi
    echo "::error::the build of $sha7 ended \"$conclusion\" and deployed nothing, but production fails the smoke test: not rolling back, check the dashboard now"
    exit 1
  fi
  v=$(jq -r '.summary // ""' <<<"$run" | grep -o 'Version ID: [0-9a-f-]*' | head -1 | cut -d' ' -f3 || true)
  if [ -z "$v" ]; then
    echo "::error::the \"$check\" check on $sha7 names no Version ID: check the dashboard"
    exit 1
  fi
  if ! list=$(retry wr deployments list --json); then
    misses=$((misses + 1))
    if [ "$misses" -ge 5 ]; then
      echo "::error::the deployments could not be read five times in a row (is CLOUDFLARE_API_TOKEN still valid?); production was not smoked"
      exit 1
    fi
    sleep 10
    continue
  fi
  misses=0
  if jq -e --arg v "$v" 'any(.[]; any(.versions[]; .version_id == $v))' <<<"$list" >/dev/null; then
    version=$v
    if jq -e --arg v "$v" '(map(any(.versions[]; .version_id == $v)) | rindex(true)) as $i | $i != null and $i < (length - 1)' <<<"$list" >/dev/null; then
      if jq -e '(.[-1].annotations["workers/message"] // "") | startswith("auto-rollback:")' <<<"$list" >/dev/null; then
        echo "::error::$version ($sha7) was replaced by an auto-rollback since it deployed: production is not on this commit, see that run and the dashboard"
        exit 1
      fi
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
  echo "::error::$sha7 is not serving 100% of production after 20 minutes (version: ${version:-unknown}); not smoking, not rolling back"
  exit 1
fi
echo "$sha7 is live as $version"
sleep 60

# 2. Smoke production.
if smoke; then
  echo "::notice::production smoke passed on $version ($sha7)"
  exit 0
fi

# 3. Roll back to the earlier versions, newest first, checking before each
#    step that production is still where this run left it.
if ! list=$(retry wr deployments list --json); then
  echo "::error::smoke failed on $version and the deployments list could not be read: NO ROLLBACK happened, check the dashboard now"
  exit 1
fi
# Candidates: earlier versions that were alone at 100%, newest first, at most
# two, leaving out any version an earlier auto-rollback took out (the one
# deployed just before an "auto-rollback:" deployment).
if ! candidates=$(jq -r --arg v "$version" '
  . as $d
  | [range(1; length) as $i
     | select(($d[$i].annotations["workers/message"] // "") | startswith("auto-rollback:"))
     | $d[$i - 1].versions[].version_id
     | select(. != $d[$i].versions[0].version_id)] as $bad
  | [.[] | select((.versions | length) == 1 and .versions[0].percentage == 100)
         | .versions[0].version_id | select(. != $v and (IN($bad[]) | not))]
  | reverse | reduce .[] as $x ([]; if any(.[]; . == $x) then . else . + [$x] end)
  | .[:2] | .[]' <<<"$list"); then
  echo "::error::smoke failed on $version and the deployments list could not be parsed: NO ROLLBACK happened, check the dashboard now"
  exit 1
fi
if [ -z "$candidates" ]; then
  echo "::error::smoke failed on $version and there is no earlier version to roll back to: check the dashboard now"
  exit 1
fi
on=$version tried=""
for c in $candidates; do
  now=$(active) || now=""
  if [ "$now" != "$(only "$on")" ]; then
    if [ "$on" = "$version" ]; then
      echo "::error::smoke failed on $version, but production is not (or no longer known to be) on it alone (${now:-unreadable}): NO ROLLBACK happened, check the dashboard now"
    else
      echo "::error::smoke failed on $version and on $on after rolling back to it, and production has changed since (${now:-unreadable}): nothing further done, check the dashboard now"
    fi
    exit 1
  fi
  echo "Rolling back to $c"
  if ! retry wr rollback "$c" --message "auto-rollback: smoke failed on $sha7" --yes; then
    echo "::error::smoke failed on $version and the rollback to $c failed${tried:+ (after trying$tried)}; production should still be on $on: check the dashboard now"
    exit 1
  fi
  on=$c
  if ! wait_active "$c" 300; then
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
echo "::error::the production smoke failed on $version and on the earlier versions tried ($tried ); production stays on $on. The cause may be outside this deploy (a Cloudflare incident, the runner being blocked), or this commit's smoke test may expect something the earlier versions lack. Check the site and the dashboard now, and deploy the right version from the dashboard."
exit 1
