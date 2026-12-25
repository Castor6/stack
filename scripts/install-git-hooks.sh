#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Git runs this shared hook from the root of the active worktree.
hook=$(git rev-parse --git-path hooks/pre-commit)
launcher='#!/bin/sh
if [ -f .githooks/pre-commit ]; then
  exec ./.githooks/pre-commit
fi'

if [[ -x "$hook" ]] && { [[ "$hook" -ef .githooks/pre-commit ]] || cmp -s "$hook" - <<< "$launcher"; }; then
  exit 0
fi
if git config --get core.hooksPath >/dev/null || [[ -e "$hook" || -L "$hook" ]]; then
  echo '已保留自定义 Git Hooks。请确认现有 pre-commit 会调用 .githooks/pre-commit 并传递失败状态。' >&2
  exit 1
fi

mkdir -p "$(dirname "$hook")"
set -o noclobber
printf '%s\n' "$launcher" > "$hook"
chmod +x "$hook"
