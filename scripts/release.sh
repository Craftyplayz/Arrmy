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

# Only the tag for now: the image is built from it. main follows once the image is on the server, because Portainer deploys
# a new commit of main within 5 minutes by itself, and would do so on the old image.
git push origin "$TAG"
SHA="$(git rev-parse HEAD)"
echo "Waiting for the image of ${SHA:0:7}..."
RUN=""
for _ in $(seq 1 100); do
  RUN="$(gh run list --workflow image.yml --commit "$SHA" --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
  [ -n "$RUN" ] && break
  sleep 3
done
[ -n "$RUN" ] || die "No image build started for $SHA (only v* tags build)."
gh run watch "$RUN" --exit-status >/dev/null || die "The image build failed: gh run view $RUN --log-failed"

# PORTAINER_CURL=-k with PORTAINER_URL=https://<LAN IP>:9443 skips Cloudflare, whose 100 s limit cuts a slow pull short (524)
api() { curl -fsS ${PORTAINER_CURL:-} -H "X-API-Key: $PORTAINER_TOKEN" -H 'Content-Type: application/json' "$@"; }

# Pull only Arrmy's image, first: the redeploy then starts Arrmy's containers on it without pulling the rest.
PULL="$(api -X POST "$PORTAINER_URL/api/endpoints/$ENDPOINT/docker/images/create?fromImage=ghcr.io/craftyplayz/arrmy&tag=latest")"
if grep -q '"error' <<<"$PULL"; then die "Pulling arrmy:latest failed: $PULL"; fi
git push -u origin main

field() { api "$PORTAINER_URL/api/stacks/$STACK" | node -e 'console.log(process.argv[1].split(".").reduce((o, k) => o?.[k], JSON.parse(require("fs").readFileSync(0, "utf8"))) ?? "")' "$1"; }
status() { field Status; }

# The stack's webhook makes Portainer run a plain "compose up" on what main holds: only containers whose image or definition
# changed are made again, which on most releases is Arrmy's own. Everything else keeps running. It cannot change stack variables.
light() {
  [ -z "${STACK_ENV_ADD:-}" ] || return 1
  # init writes the monitoring's settings and gluetun's firewall rules again, but the containers that read them at their start
  # are not made again by this: a release that changes those files takes the full redeploy
  git diff --quiet "$(git describe --tags --abbrev=0 HEAD^)" HEAD -- monitoring scripts/init.mjs || return 1
  local hook; hook="$(field AutoUpdate.Webhook)"
  [ -n "$hook" ] || return 1
  api -X POST "$PORTAINER_URL/api/stacks/webhooks/$hook" >/dev/null || return 1
  echo "Portainer is deploying $REF: only what changed."
  for i in $(seq 1 200); do
    sleep 3
    case "$(status)" in
      4) return 1 ;;
      1) if [ "$(field GitConfig.ConfigHash)" = "$SHA" ]; then return 0; fi
         [ "$i" -lt 40 ] || return 1 ;; # two minutes and it never started
    esac
  done
  return 1
}
if light; then echo "Deployed $TAG."; exit 0; fi
echo "Falling back to a full redeploy, which makes every container again." >&2

# Portainer may be deploying right now, and would refuse this one
for _ in $(seq 1 60); do
  [ "$(status)" = 1 ] && break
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
# Portainer's git redeploy makes every container again, whatever changed: the whole stack is down for a minute or two.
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
