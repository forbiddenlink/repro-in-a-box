#!/usr/bin/env bash
# Fail when this scan has errors that the last passing scan on the default branch did not have.
# Needs: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_WORKFLOW_REF, DEFAULT_BRANCH, ARTIFACT_NAME,
# RESULTS_DIR, ACCEPT
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

newest_result() {
  local file
  file="$(find "$1" -name 'scan-results*.json' -type f | sort | tail -n 1)"
  if [ -z "$file" ]; then
    echo "::error::No scan-results JSON in $1" >&2
    return 1
  fi
  echo "$file"
}

current="$(newest_result "$RESULTS_DIR")"

if [ "$ACCEPT" = true ]; then
  echo "::notice::Accepted. This scan becomes the baseline, including any errors in it."
  exit 0
fi

# GITHUB_WORKFLOW_REF looks like owner/repo/.github/workflows/scan.yml@refs/heads/main
workflow="${GITHUB_WORKFLOW_REF%@*}"
workflow="${workflow##*/}"

# Compare with the last scan of this URL that passed. A failed scan never becomes the
# baseline, so an error keeps failing the run until it is fixed or accepted.
# A fork can have a branch with the same name, so check the repository too.
passed_runs="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/$workflow/runs?branch=$DEFAULT_BRANCH&status=success&per_page=20" |
  jq -r '.workflow_runs[] | select(.head_repository.id == .repository.id) | .id')"

if [ -z "$passed_runs" ]; then
  echo "::notice::No earlier scan to compare with. This scan becomes the baseline."
  exit 0
fi

url="$(jq -r .url "$current")"
previous=""
for previous_run in $passed_runs; do
  # Passing here would hide an error that has been failing for longer than results are kept.
  if ! gh run download "$previous_run" -R "$GITHUB_REPOSITORY" -n "$ARTIFACT_NAME" -D "$work/$previous_run"; then
    echo "::error::Could not get the results of passing run $previous_run. If they expired, review this scan, then run the workflow with accept to start a new baseline."
    exit 1
  fi
  candidate="$(newest_result "$work/$previous_run")"
  if [ "$(jq -r .url "$candidate")" = "$url" ]; then
    previous="$candidate"
    break
  fi
done

if [ -z "$previous" ]; then
  echo "::notice::No recent passing scan covered this URL, so there is nothing to compare."
  exit 0
fi

new="$(jq -rn --slurpfile old "$previous" --slurpfile new "$current" -f "$here/new-errors.jq")"
if [ -z "$new" ]; then
  echo "No new errors since run $previous_run."
  exit 0
fi

count="$(printf '%s\n' "$new" | wc -l | tr -d ' ')"
echo "::error::$count new error(s) since run $previous_run"
printf '%s\n' "$new"
exit 1
