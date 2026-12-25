#!/usr/bin/env bash
set -euo pipefail
: "${RUNNER_TEMP:?Use an isolated CI runner}"
candidate=${1:?Provide a locally built image}
baseline=${2:-$candidate}
data=$(mktemp -d "$RUNNER_TEMP/stack-ci.XXXXXXXX")
export STACK_DB_DIR="$data/db" STACK_PHOTO_DIR="$data/photos"
export STACK_IMAGE="$baseline" STACK_PORT=13210
export STACK_UID STACK_GID STACK_PASSWORD
STACK_UID=$(id -u)
STACK_GID=$(id -g)
STACK_PASSWORD=$(openssl rand -hex 24)
install -d -m 700 "$STACK_DB_DIR" "$STACK_PHOTO_DIR"
compose=(docker compose --project-name "stack-smoke-$$" --env-file /dev/null -f deploy/compose.yaml)
"${compose[@]}" config -q
trap '"${compose[@]}" down --timeout 10' EXIT
"${compose[@]}" run --no-deps --rm -T -e STACK_USER=ci-owner -e STACK_PASSWORD -e STACK_PIN=0428 stack node dist/server/setup.js

check_stack() {
  "${compose[@]}" up -d --force-recreate --no-build --wait --wait-timeout 90 stack
  node scripts/smoke.mjs "$1"
}

check_stack create
"${compose[@]}" stop stack
cp -a "$data" "$data.restore"
export STACK_IMAGE="$candidate"
check_stack verify
"${compose[@]}" stop stack
export STACK_IMAGE="$baseline" STACK_DB_DIR="$data.restore/db" STACK_PHOTO_DIR="$data.restore/photos"
check_stack verify
