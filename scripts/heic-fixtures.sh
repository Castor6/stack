#!/usr/bin/env bash
set -euo pipefail
: "${RUNNER_TEMP:?Run on a disposable CI runner}"
source_url='https://raw.githubusercontent.com/thorsted/digicam_corpus/5a2e75001373095357bad33c5eac1086d0880d51/Apple/iPhone%2013%20Pro'
fixture() {
  local path="$RUNNER_TEMP/$1.HEIC"
  curl -fsSL --retry 3 --max-time 90 "$source_url/$1.HEIC" -o "$path"
  test "$(git hash-object --no-filters "$path")" = "$2"
  echo "$3=$path" >> "$GITHUB_ENV"
}
fixture IMG_8563 cef89a2f2d24da3797a2dd01f645818d549ad163 STACK_TEST_PORTRAIT
fixture IMG_8569 d2d8ea7c320de4c7ea0a608b31959122f47baeee STACK_TEST_LANDSCAPE
echo 'STACK_CROSS=1' >> "$GITHUB_ENV"
