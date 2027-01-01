---
name: release
description: Release the newest commit on main as the next Arrmy version (tag, image, redeploy).
disable-model-invocation: true
---

Every commit on `main` gets a version `v2.major.minor`: a minor update raises the last number, a major update the middle one.

1. `npm test` and `npx tsc --noEmit` must pass. Stop if not.
2. `git diff --stat`: commit only finished work of your own; other sessions may have uncommitted edits in the tree.
3. `bash scripts/release.sh` (or `bash scripts/release.sh major` when `$ARGUMENTS` says major). It tags the commit, pushes, waits for the image (`.github/workflows/image.yml`) and redeploys the stack on the server at 192.168.16.3.
