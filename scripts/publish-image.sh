#!/usr/bin/env bash
set -euo pipefail
: "${IMAGE:?}" "${SHA:?}" "${VERSION:?}" "${GH_TOKEN:?}" "${GITHUB_REPOSITORY:?}"
test "$IMAGE" = ghcr.io/castor6/stack
test "$GITHUB_REPOSITORY" = Castor6/stack
test "$(git rev-parse HEAD)" = "$SHA"
tag="v$VERSION"
source_url="https://github.com/$GITHUB_REPOSITORY"
tip() { test "$(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha)" = "$SHA"; }
check_labels() {
  local labels
  labels=$(docker inspect --type image "$1" --format '{{json .Config.Labels}}')
  jq -e --arg s "$source_url" --arg c "$SHA" --arg v "$VERSION" '
    .["org.opencontainers.image.source"] == $s and
    .["org.opencontainers.image.revision"] == $c and
    .["org.opencontainers.image.version"] == $v' <<< "$labels" >/dev/null
}
tip
case "${1:?}" in
prepare)
  echo "$GH_TOKEN" | docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin
  previous=$(gh api "repos/$GITHUB_REPOSITORY/releases" --jq "[.[] | select(.draft == false and .prerelease == false and .tag_name != \"$tag\")][0].tag_name // empty")
  baseline=stack:candidate
  if [[ -n "$previous" ]]; then
    [[ $previous =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
    test "$(printf '%s\n' "$previous" "$tag" | sort -V | tail -1)" = "$tag"
    gh release download "$previous" -p image-digest.txt -D "$RUNNER_TEMP"
    digest=$(cat "$RUNNER_TEMP/image-digest.txt")
    [[ $digest =~ ^sha256:[a-f0-9]{64}$ ]]
    baseline="$IMAGE@$digest"
    docker pull "$baseline"
  fi
  if docker pull "$IMAGE:sha-$SHA" 2>"$RUNNER_TEMP/pull-error"; then
    check_labels "$IMAGE:sha-$SHA"
    docker tag "$IMAGE:sha-$SHA" stack:candidate
  elif grep -Eiq 'manifest unknown|not found|name unknown' "$RUNNER_TEMP/pull-error"; then
    docker build --pull --label "org.opencontainers.image.source=$source_url" \
      --label "org.opencontainers.image.revision=$SHA" --label "org.opencontainers.image.version=$VERSION" \
      -t stack:candidate .
  else
    cat "$RUNNER_TEMP/pull-error" >&2
    exit 1
  fi
  bash scripts/smoke.sh stack:candidate
  if [[ "$baseline" != stack:candidate ]]; then bash scripts/smoke.sh stack:candidate "$baseline"; fi
  ;;
publish)
  check_labels stack:candidate
  for label in "sha-$SHA" "$tag"; do
    if docker pull "$IMAGE:$label" 2>"$RUNNER_TEMP/pull-error"; then
      test "$(docker image inspect --format '{{.Id}}' "$IMAGE:$label")" = "$(docker image inspect --format '{{.Id}}' stack:candidate)"
    elif grep -Eiq 'manifest unknown|not found|name unknown' "$RUNNER_TEMP/pull-error"; then
      docker tag stack:candidate "$IMAGE:$label"
      docker push "$IMAGE:$label"
    else
      cat "$RUNNER_TEMP/pull-error" >&2
      exit 1
    fi
  done
  digest=$(docker buildx imagetools inspect "$IMAGE:$tag" --format '{{.Manifest.Digest}}')
  [[ $digest =~ ^sha256:[a-f0-9]{64}$ ]]
  echo "$digest" > "$RUNNER_TEMP/image-digest.txt"
  if gh release view "$tag" >/dev/null 2>&1; then
    gh release download "$tag" -p image-digest.txt -O - | cmp - "$RUNNER_TEMP/image-digest.txt"
    test "$(gh api "repos/$GITHUB_REPOSITORY/commits/$tag" --jq .sha)" = "$SHA"
  else
    gh release create "$tag" "$RUNNER_TEMP/image-digest.txt" --target "$SHA" --title "$tag" --generate-notes
  fi
  tip
  docker tag stack:candidate "$IMAGE:stable"
  docker push "$IMAGE:stable"
  test "$(docker buildx imagetools inspect "$IMAGE:stable" --format '{{.Manifest.Digest}}')" = "$digest"
  ;;
*) exit 2 ;;
esac
