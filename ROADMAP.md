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
| Foundation | Empty Next.js, TypeScript and SQLite project, compose file, `init` container, image workflow, release script | Built. Unit. **Live (2026-12-31):** the reset, the compose file and `init` under real Docker, the image workflow and the release script. |
| Sign-in and accounts | Admin from environment variables, Requester accounts made by the Admin, memory-hard password hashing, rate-limited sign-in, signed http-only cookies | Built, security review's fixes in. Unit, Local. **Live (2026-12-31):** sign-in through the Cloudflare Tunnel, the session across a redeploy, and every published address refusing a signed-out visitor. Not yet live: a Requester account, the lockout. |
| Wiring and quality rules | Radarr, Sonarr, Prowlarr, qBittorrent, Bazarr and SABnzbd (off) connected through their APIs; the resolution and language rules | Built. Unit. **Live (2026-12-31):** every step against the real apps, 13 indexers, the upload cap, a first grab scored as the rules intend. Not yet live: Usenet (no provider), an upgrade of an existing file. |
| Requests | Search, request, live status, Request Log, dead and stuck releases, the Stuck list, and the Search, Requests, Request and Admin pages | Built. Unit, Local. **Live (2026-12-31):** search, a movie Request, live status, the Request Log, "Try another release", and the automatic swap of a release with no file list. Not yet live: a finished import into Plex, a TV Request, Remove, a Stuck Request. |
| The Doctarr | Its container, the Docker socket proxy, permissions and prompt, budget, and the Discord thread with replies, the numbered release list and Go ahead | Built, both security reviews' fixes in. Unit, Local. **Live (2026-12-31):** its confinement in the built image, and a real investigation that restarted a stopped Bazarr through `docker-control`. Not yet live: the Discord thread, replies and Go ahead, a VPN region change, a Request Problem. |
| The reset | Whole config folder backed up, the wipe list shown to the Admin, then every app reinstalled empty except Plex and Audiobookshelf | Done, Live (2026-12-31). Backup of the old config: `/home/crafty/backups/arrmy-config-2026-12-31-before-rebuild/`; the old app folders: `/home/crafty/backups/arrmy-old-2026-12-31/` |

Decided for the reset (2026-12-31): Tautulli's data is wiped; qBittorrent keeps its current torrents seeding, unless that ever stands in the way of renaming and organising, which comes first. Tautulli is back in the stack at the Admin's wish, empty, with the Admin's login. On the Admin's word, every movie and show, their downloads and torrents, and the unfinished book torrents were then deleted (716 GB); Plex's own settings were kept.

## Stage 2, built and on the server (2026-12-31)

| Piece | State |
|---|---|
| Prometheus, Loki, Grafana, the log shipper and the exporters | Unit (Arrmy's metrics, the dashboards' metric names). **Live:** all six scrape targets up, 24 services' logs named in Loki, six dashboards loaded, Grafana refuses visitors without a login. Not yet live: `grafana.<domain>` in the tunnel; per-indexer and queue panels with real traffic. |
| The settings-change log | Unit. On the Admin page. Live check running. |
| Nightly backup | **Live:** archives written; a restore tried (README). |
| Nightly updates with rollback | Unit. **Live on Tautulli:** update, rollback, the skip of a known bad image, and the refusals for Audiobookshelf and Arrmy's own containers. Not yet live: a whole night's run, a failed start put back by itself, its report in Discord. |

Defaults chosen: Prometheus keeps 30 days, Loki 14; updates at 04:30 server time, after the 04:00 backup.

## Later stages

3. Reorganising the existing media: nothing left to do for movies and TV, which were deleted. Audiobooks, ebooks and podcasts are reorganised in stage 4, by the Admin's decision.
4. Audiobooks (with Editions), ebooks and podcasts, with Kavita and the shared accounts.
5. Music.
6. Comics and manga. Before it: check Kapowarr and Mangarr are still maintained.
7. The Kindle plugin and Arrmy's device API.
8. Discover, watch history, watchlists, install to phone.

Stage 4 so far, seen on the server on 2026-12-31:

- LazyLibrarian and Kavita run, wired, and refuse visitors without a login. Neither has a public address yet.
- One ebook went the whole way: added by its OpenLibrary id, found through Prowlarr, downloaded by qBittorrent, filed as `media/books/Jane Austen/Pride and Prejudice.epub`, shown in Kavita by itself. The torrent keeps seeding.
- The AudioBook Bay relay answers LazyLibrarian with a real search page through the VPN, and refuses a wrong token.
- The settings-change log recorded real changes (a Radarr setting changed and changed back, and the new Prowlarr application), secrets shown as `(hidden)`.
- Shared accounts: a test Requester got an Audiobookshelf and a Kavita account (ordinary user in both), signed in to both, and a password reset reached both.
- Book Requests: an ebook Request (Frankenstein) was found and downloaded in two minutes. LazyLibrarian could not match the torrent's folder name, so Arrmy now files such a download itself; that fix is deployed, not yet seen on a real mismatch.
- The upload box: a 263 MB film uploaded through the public address was named, filed and Available in 4 minutes. The magnet box: a pasted magnet was downloaded, filed and Available in 9 minutes.
- Audiobooks reorganised into `Author/Title` and `Author/Series/Title`: 89 of 104 moved, each the same Audiobookshelf item afterwards, every user's progress, bookmarks and sessions unchanged. Left alone: Dune and its five sequels (Audiobookshelf made a second Dune entry when its folder was renamed away and back; the first is now marked missing and keeps its progress row), two copies each of the three Hunger Games books, three His Dark Materials files. The old-path to new-path list is kept outside the repository.
- Podcast Requests: Audiobookshelf is subscribed to the podcast, fetches the newest 3 episodes and every new one after; seen on the server with one test podcast (one new podcast in Audiobookshelf, nothing else changed).
- Editions: built and deployed, not yet seen end to end (AudioBook Bay was down).
- Later the same day: the last 15 audiobooks were moved too (104 of 104; the stale Dune entry removed, two Hunger Games recordings kept apart as `Title` and `Title {Tatiana Maslany}`), an audiobook arrived in Audiobookshelf through a Request, and the Admin had the "Books" library taken out of Audiobookshelf (ebooks are read in Kavita).
- Not yet: Editions end to end (AudioBook Bay's own search answers "Not Found" to every query), a quick swap of a dead book download (LazyLibrarian takes about two hours), reorganising the existing ebooks.

Stage 5, seen on the server on 2026-12-31:

- Lidarr runs, wired like Radarr and Sonarr: lossless first, albums and EPs, nothing monitored until requested, files as `media/music/Artist/Album (Year)/`.
- A music Request (one chosen album) was found, downloaded and filed as 10 FLAC tracks, Available 3 min 29 s after the click. Remove deleted its tracks, its torrent and the artist's entry in Lidarr, and nothing else.
- Not yet: music in Plex (the Admin makes a Music library on `media/music`), a magnet or upload box for music, the Doctarr asking to delete a music torrent.

Stage 6 so far, seen on the server on 2026-12-31:

- Kapowarr and Mangarr (KiranTheRam/mangarr) are both maintained. Comics wait for a ComicVine API key from the Admin.
- Mangarr runs inside the VPN's network, because it ignores proxy settings. Other containers have no names in there, so it reaches qBittorrent at its own address and searches Nyaa itself, without Prowlarr.
- A manga Request added the series, its first chapters were filed as `media/comics/manga/Series/Series - Ch. 0154.cbz`, and Kavita's Manga library showed the series by itself. Remove leaves the files.
- Weak point: through the VPN several manga sites answer 403 and Nyaa answers 429, so only 4 of 244 chapters of the test series arrived. Ways on: give Mangarr Prowlarr's address by IP, or add Suwayomi as a source.
- Suwayomi is built as that source, locked in because its site extensions are other people's code (compose file, `scripts/init.mjs`): Unit only, not yet on the server.

Where each kind of media is kept, decided by the Admin on 2026-12-31:

| Kind | Folder | Shown in |
|---|---|---|
| Movies | `media/movies` | Plex |
| TV | `media/tv` | Plex |
| Audiobooks | `media/audiobooks/Author/Title` (a series: `Author/Series/Title`) | Audiobookshelf |
| Ebooks | `media/books/Author/Book name.epub` | Kavita only |
| Comics and manga, together | `media/comics` | Kavita |

Every other kind gets its own folder. Ebooks, comics and manga the Admin requests also go to the Admin's Kindle (stage 7).

Open: Audiobookshelf has a "Books" library that reads `media/books` (74 ebooks). Arrmy never asks it to scan, and never removes it; whether it stays is the Admin's decision.

## Out of scope

Tdarr, Kometa, autobrr, colour themes, Discord slash commands, Requesters editing or removing Requests, request limits and approvals, and any notification to Requesters.
