#!/usr/bin/env bash
# Tags the newest commit of main with the next version, pushes both, waits for the image, and redeploys the Portainer stack.
# bash scripts/release.sh        2.3.4 -> 2.3.5, a minor update
# bash scripts/release.sh major  2.3.4 -> 2.4.0, a major update
# Needs PORTAINER_URL and PORTAINER_TOKEN in .env.
set -euo pipefail
cd "$(dirname "$0")/.."

die() { echo "$1" >&2; exit 1; }
BRANCH="$(git branch --show-current)"
[ "$BRANCH" = main ] || die "Releases are cut from main."
REF=refs/heads/main

# Every commit gets a version. A second run for the same commit keeps the one it has.
git fetch -q --tags origin
TAG="$(git tag -l --points-at HEAD 'v2.*' | head -n1)"
if [ -z "$TAG" ]; then
  LAST="$(git tag -l 'v2.*' --sort=-v:refname | head -n1)"
  IFS=. read -r _ MAJOR MINOR <<<"${LAST:-v2.0.-1}"
  if [ "${1:-}" = major ]; then TAG="v2.$((MAJOR + 1)).0"; else TAG="v2.$MAJOR.$((MINOR + 1))"; fi
  git tag -a "$TAG" -m "Arrmy ${TAG#v}"
fi
echo "Releasing $TAG"

envval() { grep -E "^$1=" .env | head -n1 | cut -d= -f2- | sed -E 's/\r$//; s/^"(.*)"$/\1/'; }
PORTAINER_URL="${PORTAINER_URL:-$(envval PORTAINER_URL || true)}"
PORTAINER_TOKEN="${PORTAINER_TOKEN:-$(envval PORTAINER_TOKEN || true)}"
[ -n "$PORTAINER_URL" ] && [ -n "$PORTAINER_TOKEN" ] || die "PORTAINER_URL and PORTAINER_TOKEN must be set in .env"
PORTAINER_URL="${PORTAINER_URL%/}"
ENDPOINT=2
STACK=24

git push -u origin main "$TAG"
SHA="$(git rev-parse HEAD)"
echo "Waiting for the image of ${SHA:0:7}..."
RUN=""
for _ in $(seq 1 30); do
  RUN="$(gh run list --workflow image.yml --commit "$SHA" --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
  [ -n "$RUN" ] && break
  sleep 10
done
[ -n "$RUN" ] || die "No image build started for $SHA (only v* tags build)."
gh run watch "$RUN" --exit-status >/dev/null || die "The image build failed: gh run view $RUN --log-failed"

# PORTAINER_CURL=-k with PORTAINER_URL=https://<LAN IP>:9443 skips Cloudflare, whose 100 s limit cuts a slow pull short (524)
api() { curl -fsS ${PORTAINER_CURL:-} -H "X-API-Key: $PORTAINER_TOKEN" -H 'Content-Type: application/json' "$@"; }

# Pull only Arrmy's image, first: the redeploy then starts Arrmy's containers on it without pulling the rest.
PULL="$(api -X POST "$PORTAINER_URL/api/endpoints/$ENDPOINT/docker/images/create?fromImage=ghcr.io/craftyplayz/arrmy&tag=latest")"
if grep -q '"error' <<<"$PULL"; then die "Pulling arrmy:latest failed: $PULL"; fi

# Portainer's own 5-minute check may be redeploying the new commit on the old image right now, and would refuse this one
for _ in $(seq 1 60); do
  [ "$(api "$PORTAINER_URL/api/stacks/$STACK" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).Status)')" = 1 ] && break
  sleep 10
done

# keep the stack's variables: a redeploy without them would clear them
BODY="$(api "$PORTAINER_URL/api/stacks/$STACK" | node -e '
  const stack = JSON.parse(require("fs").readFileSync(0, "utf8"))
  // STACK_ENV_ADD="NAME=value", one a line, adds or replaces stack variables: the redeploy call is the only way that keeps them all
  for (const line of (process.env.STACK_ENV_ADD ?? "").split("\n")) {
    const [name, ...value] = line.split("=")
    if (name) stack.Env = [...(stack.Env ?? []).filter((e) => e.name !== name), { name, value: value.join("=") }]
  }
  console.log(JSON.stringify({ env: stack.Env ?? [], prune: false, pullImage: false, repositoryReferenceName: process.argv[1], repositoryAuthentication: false }))
' "$REF")"
# shortcut: Portainer's git redeploy force-recreates every container (seconds of downtime each, nothing pulled);
# recreate only Arrmy's through the Docker API if that starts to hurt, or if the compose file didn't change.
status() { api "$PORTAINER_URL/api/stacks/$STACK" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).Status)'; }
redeploy() {
  api -X PUT "$PORTAINER_URL/api/stacks/$STACK/git/redeploy?endpointId=$ENDPOINT" -d "$BODY" >/dev/null
  echo "Redeploy of $REF started."
  sleep 20
  for _ in $(seq 1 60); do [ "$(status)" = 3 ] || break; sleep 10; done # 3 is deploying
}
redeploy
# 4 is failed. Seen when gluetun was not healthy in time, which leaves qBittorrent and the rest of its network stopped: once more.
if [ "$(status)" = 4 ]; then
  echo "The redeploy failed; trying once more." >&2
  sleep 30
  redeploy
  [ "$(status)" = 1 ] || die "The redeploy failed twice: look at the stack in Portainer."
fi
