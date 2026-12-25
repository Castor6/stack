#!/usr/bin/env bash
set -euo pipefail
base=${1:?Base commit required}
head=${2:?Head commit required}
base=$(git rev-parse --verify "$base^{commit}")
head=$(git rev-parse --verify "$head^{commit}")
git diff --check "$base" "$head"
if [[ ${VERSION_PR:-false} == true ]]; then
  # Reproduce the entire version tree, including changeset removals and the npm lock.
  scratch=$(mktemp -d)
  git worktree add --detach "$scratch" "$base"
  trap 'git worktree remove --force "$scratch"' EXIT
  (
    cd "$scratch"
    npm ci --ignore-scripts --no-fund --no-audit
    npm run version-packages
    git add -A
    if git diff --cached --quiet -- package.json; then
      echo 'Version PR did not bump the version' >&2
      exit 1
    fi
    git diff --cached --exit-code "$head" --stat
  )
else
  node --input-type=module - "$base" "$head" <<'NODE'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
const [, , base, head] = process.argv
const read = (ref, name) => JSON.parse(execFileSync('git', ['show', ref + ':' + name], {encoding:'utf8'}))
const version = read(base, 'package.json').version
const lock = read(head, 'package-lock.json')
for (const actual of [read(head, 'package.json').version, lock.version, lock.packages[''].version]) {
  assert.equal(actual, version, 'Only Version Packages may change the version')
}
NODE
  git diff --exit-code "$base" "$head" -- CHANGELOG.md
  git diff --exit-code --diff-filter=D "$base" "$head" -- '.changeset/*.md'
  if ! git diff --quiet "$base" "$head" -- server client shared deploy Dockerfile compose.yaml package.json package-lock.json; then
    if ! git diff --name-only --diff-filter=A "$base" "$head" -- '.changeset/*.md' | grep -qv '^.changeset/README.md$'; then
      echo 'Add a changeset with npm run changeset' >&2
      exit 1
    fi
  fi
fi
