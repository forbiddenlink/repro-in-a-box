#!/usr/bin/env bash
# Fail when this scan has errors that the last saved scan on the default branch did not have.
# Needs: GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, DEFAULT_BRANCH, ARTIFACT_NAME, RESULTS_DIR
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

previous_run="$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$ARTIFACT_NAME&per_page=100" |
  jq -r --arg branch "$DEFAULT_BRANCH" --arg run "$GITHUB_RUN_ID" '
    [.artifacts[]
      | select(.expired | not)
      | .workflow_run as $r
      # A fork can have a branch with the same name, so check the repository too.
      | select($r.head_repository_id == $r.repository_id)
      | select($r.head_branch == $branch and ($r.id | tostring) != $run)]
    | sort_by(.created_at) | last | .workflow_run.id // empty')"

if [ -z "$previous_run" ]; then
  echo "::notice::No earlier scan to compare with. This scan becomes the baseline."
  exit 0
fi

gh run download "$previous_run" -R "$GITHUB_REPOSITORY" -n "$ARTIFACT_NAME" -D "$work"
previous="$(newest_result "$work")"

if [ "$(jq -r .url "$previous")" != "$(jq -r .url "$current")" ]; then
  echo "::notice::The last scan covered a different URL, so there is nothing to compare."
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
