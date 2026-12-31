# Roadmap

The rebuild of Arrmy, stage by stage. The brief is `REBUILD_PROMPT.md`; the old build is under the tag `v1-final`. Each stage is deployed and seen working on the server with the Admin before the next begins.

**Tested** means:

- **Unit**: automated tests in `test/` (`npm test`).
- **Local**: run on the dev PC.
- **Live**: seen working on the real server.

## Before stage 1

| Step | State |
|---|---|
| Audiobookshelf backed up to `/home/crafty/backups/audiobookshelf-2026-12-31/`, restore steps in the README | Done, Live (2026-12-31) |
| Audiobookshelf's baseline recorded: 7 users, 188 library items, 1,683 listening sessions, 97 progress rows, 1 bookmark | Done, Live (2026-12-31) |
| Old code removed on `rebuild` | Done |

## Stage 1: the stack, the reset, accounts, Movies and TV, the Doctarr

| Piece | What it is | State |
|---|---|---|
| Foundation | Empty Next.js, TypeScript and SQLite project, compose file, `init` container, image workflow, release script | Built. Unit. The image builds. **Not yet live.** |
| Sign-in and accounts | Admin from environment variables, Requester accounts made by the Admin, memory-hard password hashing, rate-limited sign-in, signed http-only cookies | Built, security review's fixes in. Unit, Local (the built server, with curl). **Not yet live:** behind the real Cloudflare Tunnel. |
| Wiring and quality rules | Radarr, Sonarr, Prowlarr, qBittorrent, Bazarr and SABnzbd (off) connected through their APIs; the resolution and language rules | Built. Unit (the quality rules; Radarr and qBittorrent against fakes). **Not yet live:** every API shape against the real apps. |
| Requests | Search, request, live status, Request Log, dead and stuck releases, the Stuck list, and the Search, Requests, Request and Admin pages | Built. Unit, Local (flows against fake Radarr, Sonarr, qBittorrent and Plex; the pages with the apps down). **Not yet live.** |
| The Doctarr | Its container, the Docker socket proxy, permissions and prompt, budget, and the Discord thread with replies, the numbered release list and Go ahead | Built, security review running. Unit, Local (the real Claude Code binary against a fake model; fake Discord). **Not yet live:** Docker, Discord, the VPN, a real model. |
| The reset | Whole config folder backed up, the wipe list shown to the Admin, then every app reinstalled empty except Plex and Audiobookshelf | Waiting for the Admin's yes on the wipe list |

Decided for the reset (2026-12-31): Tautulli's data is wiped; qBittorrent keeps its current torrents seeding, unless that ever stands in the way of renaming and organising, which comes first.

## Later stages

2. Grafana, Prometheus, Loki, the logs, backups and nightly updates.
3. Reorganising the existing media.
4. Audiobooks (with Editions), ebooks and podcasts, with Kavita and the shared accounts.
5. Music.
6. Comics and manga. Before it: check Kapowarr and Mangarr are still maintained.
7. The Kindle plugin and Arrmy's device API.
8. Discover, watch history, watchlists, install to phone.

## Out of scope

Tdarr, Kometa, autobrr, colour themes, Discord slash commands, Requesters editing or removing Requests, request limits and approvals, and any notification to Requesters.
