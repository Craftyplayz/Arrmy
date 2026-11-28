---
name: release
description: Cut an Arrmy release candidate (tag + docker-compose image bump) without touching the working tree.
disable-model-invocation: true
---

Release `$ARGUMENTS` (or the next free rc number).

1. `npm test` and `npx tsc --noEmit` must pass. Stop if not.
2. `git tag -l` and pick the next unused rc number (another session may have taken it).
3. `git diff --stat`: confirm the commit you release contains only finished work; other sessions have uncommitted edits in the tree.
4. Build the release commit off the chosen commit with a temporary index so the working tree is untouched:
   - `GIT_INDEX_FILE=<tmp> git read-tree <commit>`
   - swap the image tag in `docker-compose.yml`
   - `git write-tree`, then `git commit-tree -p <commit>`
5. Tag it. Ask the user before pushing: the push triggers the CI image build (`.github/workflows/image.yml`), and the server at 192.168.16.3 pulls it via Portainer.
