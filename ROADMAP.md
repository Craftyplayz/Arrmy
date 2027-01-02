# Roadmap

The rebuild of Arrmy, stage by stage. The brief is `REBUILD_PROMPT.md`; the old build is under the tag `v1-final`. The rebuild became `main` as version 2.0.0 on 2027-01-01, and every commit since has a version of its own, `2.major.minor`. Each stage is deployed and seen working on the server with the Admin before the next begins.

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
| Wiring and quality rules | Radarr, Sonarr, Prowlarr, qBittorrent, Bazarr and SABnzbd (off) connected through their APIs; the resolution and language rules | Built. Unit. **Live (2026-12-31):** every step against the real apps, 13 indexers, the upload cap, a first grab scored as the rules intend. Usenet stays off by the Admin's decision (2027-01-01), with no provider. Not yet live: an upgrade of an existing file. |
| Requests | Search, request, live status, Request Log, dead and stuck releases, the Stuck list, and the Search, Requests, Request and Admin pages | Built. Unit, Local. **Live (2026-12-31):** search, a movie Request, live status, the Request Log, "Try another release", and the automatic swap of a release with no file list. Not yet live: a finished import into Plex, a TV Request, Remove, a Stuck Request. |
| The Doctarr | Its container, the Docker socket proxy, permissions and prompt, budget, and the Discord thread with replies, the numbered release list and Go ahead | Built, both security reviews' fixes in. Unit, Local. **Live (2026-12-31):** its confinement in the built image, and a real investigation that restarted a stopped Bazarr through `docker-control`. Not yet live: the Discord thread, replies and Go ahead, a VPN region change, a Request Problem. |
| The reset | Whole config folder backed up, the wipe list shown to the Admin, then every app reinstalled empty except Plex and Audiobookshelf | Done, Live (2026-12-31). Backup of the old config: `/home/crafty/backups/arrmy-config-2026-12-31-before-rebuild/`; the old app folders: `/home/crafty/backups/arrmy-old-2026-12-31/` |

Decided for the reset (2026-12-31): Tautulli's data is wiped; qBittorrent keeps its current torrents seeding, unless that ever stands in the way of renaming and organising, which comes first. Tautulli is back in the stack at the Admin's wish, empty, with the Admin's login. On the Admin's word, every movie and show, their downloads and torrents, and the unfinished book torrents were then deleted (716 GB); Plex's own settings were kept.

## Stage 2, built and on the server (2026-12-31)

| Piece | State |
|---|---|
| Prometheus, Loki, Grafana, the log shipper and the exporters | Unit (Arrmy's metrics, the dashboards' metric names). **Live:** all six scrape targets up, 24 services' logs named in Loki, six dashboards loaded, Grafana refuses visitors without a login. `grafana.<domain>` answers through the tunnel and asks for a login (2027-01-01). Not yet live: per-indexer and queue panels with real traffic. |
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
- Plex has a Music library on `media/music` (2027-01-01).
- Not yet: a music Request seen in Plex, a magnet or upload box for music, the Doctarr asking to delete a music torrent.

Stage 6 so far, seen on the server on 2026-12-31:

- Kapowarr and Mangarr (KiranTheRam/mangarr) are both maintained. The ComicVine key is set (2027-01-01): Kapowarr holds it and answers a search with 50 volumes. Not yet: a comic Request.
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

## Stages 9 to 12: planned (2027-01-01)

Twelve pieces, none started. Each names what it reuses, what is new, and what has to be seen on the server. Hours are a rough guess for the build, without the live check.

### Stage 9: what the Admin sees

| Piece | Reuses | New | Hours |
|---|---|---|---|
| Disk forecast | `disks()` in `src/lib/doctarr/run.ts`, read every minute by the stack check | Table `disk_samples (day, name, free)`, one row a day. Pure `daysLeft(samples)` in `src/lib/doctarr/rules.ts`: a straight line through the last 14 days. "Full in about N days" on the Admin page; under 14 days it is a notice in "Needs you", not a Problem, so it costs no Doctarr run. | 3 |
| Cleanup suggestions | `plays`, `lastWatched`, `unwatchedFirst`, `removeRequest` | Pure `couldGo(requests, plays, now)` in `src/lib/requests/rules.ts`: Movie and TV Requests Available for 90 days and not played for 180, largest first. A "Could go" list on the Admin page; each row's button is the existing Remove. Nothing is removed by itself. | 4 |
| Indexer results | `downloads.indexer`, `state`, `forced`, `reason` | Pure `indexerResults(rows)`: grabbed, finished and dead per indexer, without forced swaps and copies that lost to a better one. A table on the Admin page; a notice for an indexer with 10 grabs and under 1 in 5 finished. Then, between two releases the quality rules score the same, the one from the indexer that finishes more often. | 4 |
| What worked before | `doctarr_runs.solved`, `doctarr_steps`, `investigationPrompt` | Pure `lessons(kind, runs, steps)`: the `fix` commands of the last 3 solved runs for the same kind of Problem, added to the prompt. Commands only, never an answer or a result, so nothing a release name said can reach the prompt. Measured by how many runs need the second model. | 3 |

State (2027-01-01): all four built. Unit: the forecast's line, what could go, the indexers' counts, what worked before and that no result reaches the prompt, the daily reading. Not yet live. Left out: the choice between two equal releases by indexer. Arrmy does not read the score the quality rules give a release, and the counts are near empty since the reset, so it waits until the table shows a difference worth acting on.

Limits known beforehand: Remove deletes a Request's downloads, so an indexer's count forgets them (`shortcut:` in the code, a table of its own if the numbers prove useful). Tautulli was emptied on 2026-12-31, so "Could go" says little before July 2027.

### Stage 10: requesting

| Piece | Reuses | New | Hours |
|---|---|---|---|
| Movie collections | `details()` in `src/lib/tmdb.ts` already fetches `/movie/{id}`; `createRequest` | Read `belongs_to_collection`; `collection(id)` for its films. On the title page and the Request page: "Part of …", its films with their status, and "Request all N", one `createRequest` per film not yet requested. | 3 |
| Follow after finishing | `requests.follow`, `followShows()`, `plays` | Pure `finishedNewest(plays, seasons)`: someone finished the last episode of the newest requested season. `syncHistory` then sets `follow = 1`. The Admin gets a switch to stop following on the Request page; nothing turns it off today. | 3 |
| Upcoming | Sonarr and Radarr `/calendar`, which lists monitored titles only, and only requested titles are monitored | Page `/upcoming` in the nav: the next 30 days, by day. Then `/api/calendar/<token>.ics`, one token per account shown on the Account page, since a calendar app sends no cookie. | 6 |

State (2027-01-01): all three built. Unit: a collection's films and their order, what counts as a finished season, follow turned on by a play and left alone after the Admin's stop, the day a film or episode comes out, the feed's text with a hostile title, the token made, replaced, ended and refused. A security review found nothing in the feed. Not yet live, and no page of it was seen in a browser. Sonarr's calendar call was not checked against its documentation: if it leaves the show's name out, the Upcoming page shows no TV.

### Stage 11: the Request page, for the family

| Piece | Reuses | New | Hours |
|---|---|---|---|
| Open in Plex, Audiobookshelf, Kavita | `plexHas` finds the item and drops its key; `audiobooks()` and `kavitaHas` drop the ids; `publicUrl` | Keep the key or id when a Request becomes Available (`requests.shown_as`, `request_books.shown_as`); Plex's machine id read once from `/identity`. A button on an Available Request. Plex opens through `app.plex.tv`, the two others through `publicUrl`; no id, no button. `safeRequest` has to copy the new field. | 6 |
| Subtitles in another language | `bazarr.get` and `bazarr.post`; the wiring's English profile | On a Movie or TV Request: the subtitles it has, and "Ask for subtitles in …". Arrmy switches the language on in Bazarr, gives the title a profile with English and that language, and starts a search. Bazarr's calls are checked against its documentation first. | 8 |
| Report | `openProblem` with `request_id`; the Doctarr's `grab`, `search` and release list | On an Available Request, a Requester picks one of: the wrong film or episode, no sound or the wrong language, it stops or will not play. Fixed choices and an episode number, no free text, so a Requester's words never reach the Doctarr's prompt. Kind `reported:<choice>`. `scripts/doctarr/prompt.md` says what each choice calls for. A "Mark as resolved" button for the Admin on a Problem (`setProblemStatus` has the case, nothing calls it). | 10 |

The Report changes the glossary: a new term **Report**, and the Requester's entry, which says a Requester sees no errors and changes nothing. A security review covers the Report and the calendar token.

State (2027-01-01): all three built. Unit: the three links' addresses, the profile a title gets and the limit of three languages beside English, the calls made to a stand-in Bazarr, a Report refused for an unknown choice, a Request that is not Available or the fourth in a day, and that only fixed words, the title and numbers reach the Problem. Bazarr's calls were read in its source on GitHub, the newest there and not the release the server runs. Not yet live: no link was opened, no page seen in a browser, nothing asked of the real Bazarr, and no Doctarr run on a Report.

Limits: podcasts, manga and comics get no link. A link's id is read once; after a Media Server's library is rebuilt, `shown_as` is emptied by hand. On a Report the Doctarr replaces nothing itself: it proposes a release, and it is fetched after the Admin's "Go ahead" in Discord, since a new file takes the place of the old. It has no command to blocklist or delete a file, so a Report whose replacement Radarr or Sonarr refuses ends with the Admin. An account gets 10 subtitle asks a day, 3 of them for shows, counted when asked. Any language Bazarr knows can be asked for, which is meant. A fix by hand does not close a Report: the Admin marks it resolved. One open Report per fault and title.

### Stage 12: Audiobookshelf

| Piece | Reuses | New | Hours |
|---|---|---|---|
| Covers and chapters | `audiobooks()`, which must keep the item id | For an audiobook that came through a Request and has no cover or no chapters: Audiobookshelf's own match and chapter lookup, for those two fields alone. Never the title, author or narrator, which Arrmy sets for an Edition. First a list of what it would change on the Admin page, then one button a book. | 8 |
| The year | `plays`; `shared_accounts.app_user_id`, else the username | The Admin links an account to its name in Plex on the Accounts panel (`plays.who` is free text today). Audiobookshelf's listening statistics per user, read only. Page `/account/year`: hours watched, films, shows, hours listened, books finished. Each account sees its own. | 12 |

Covers and chapters is a new write to Audiobookshelf. When it was planned the code treated Audiobookshelf as protected, and the write was to be tried on a restored backup first. On 2027-01-01 the Admin said Audiobookshelf is no longer protected, now that its move is done, so no such trial is needed. Each write still waits for the Admin's click for that one book.

State (2027-01-01): both built. Unit: which chapters are taken (the same runtime within 15 seconds or 1 %, in order, none before the start), that only a cover or chapters are posted to a stand-in Audiobookshelf, a cover address not in a fresh search refused, the year's edges, that a username alone shows nobody's plays or listening, the Admin's choice of a Plex name. Live since 2027-01-01: the migrations ran, both pages answer, and Tautulli's rows carry `play_duration`. Not yet seen: the cover and chapter buttons on a real book, since no audiobook lacked either.

Limits: watching is counted only after the Admin chose the account's name in Plex on the Accounts panel, listening only for the Audiobookshelf user Arrmy made for the account (the Admin's own by its exact name). Hours watched come from Tautulli's `play_duration`, read for all stored plays on the first sync after the release; if Tautulli gives none, they stay 0. Chapters need an ASIN on the Audiobookshelf item and are asked of Audible's US store only. Setting chapters makes Audiobookshelf rewrite the item's metadata file. No list of most watched shows: `plays` holds no titles.

## Stage 13: planned (2027-01-01)

| Piece | Reuses | New | Hours |
|---|---|---|---|
| Time left on a download | The answer of qBittorrent's `torrents/info`, which the requests loop reads every 5 seconds and keeps `progress` from | Keep `eta` and `dlspeed` with each download. The Request page and the list say "about 25 minutes left" beside the percentage; qBittorrent's "no estimate" value reads as "no estimate yet". No new call to qBittorrent. | 3 |
| qBittorrent in the metrics | `/api/metrics`, which Prometheus reads already | Gauges: download speed, upload speed, torrents downloading, torrents stalled, bytes still to come, and the download limit that is set. Counts only, as the rest: never a release name. A Grafana panel for them. | 2 |

State (2027-01-01): both built. Unit: the time left as the longest of a Request's downloads and unknown when one has no estimate, its words, that qBittorrent's figure reaches the Request, what is still to fetch, and no limit claimed while qBittorrent is down. Not yet live, nothing seen in a browser or in Grafana.

What the plan got wrong: the stack already had a qBittorrent exporter and a "Downloads and speeds" dashboard with speed and torrents by state. So the second piece is two gauges of Arrmy's own, `arrmy_downloads_bytes_left` and `arrmy_download_limit_bytes`, the limit drawn on the speed graph and a "Still to download" figure. `dlspeed` is not kept with a download: `download_samples` has it already.

Limits: the time left shows for torrents only, not for usenet, books counted by the book, manga or comics. It is the figure from the last 5-second reading.

The download limit is 2 MB/s while the line is 40 Mbps. After the Admin's move the line is about 300 Mbps and the limit goes or rises a lot, so nothing here assumes a speed: the time left is qBittorrent's own, and the limit is a gauge to read the speed graph against. To check before the move: whether any wait before a download counts as stuck assumes the slow line.

## Stage 14: planned (2027-01-02)

Five pieces, none started. Hours are a rough guess for the build, without the live check.

| Piece | Reuses | New | Hours |
|---|---|---|---|
| Rest of a book series | `searchSeries` in `src/lib/books`, `createRequest`, the movie collection's list | On an audiobook or ebook that belongs to a series: "You have 3 of 7", its books with their status, and "Request the rest". | 4 |
| Follow an artist | `requests.follow`, Lidarr's own monitoring | A music Request can follow its artist: each new album is requested by itself, as Follow does for TV. | 3 |
| Broken-file check | `openProblem`, the Doctarr | Each newly filed film or episode is probed nightly with ffprobe; a corrupt one opens a Problem before anyone reports it. The idea is Checkrr's. To check first: ffprobe in the image. | 6 |
| Orphans list | qBittorrent's `torrents/info`, Radarr's and Sonarr's file lists | On the Admin page: files in `torrents/` that no torrent owns and files in `media/` that no app knows, with sizes. Nothing is deleted by itself. The idea is qbit_manage's. | 5 |
| Reading in the year | `src/lib/year.ts`, `shared_accounts` | Books and pages read in Kavita on `/account/year`, beside hours watched and listened. To check first: Kavita's statistics calls against its documentation. | 4 |

Looked at and left out (2027-01-02): cross-seed (pays off on private trackers only), Huntarr (nothing is monitored until requested), Unpackerr (archived releases are rare on public trackers; a small container to add if an import ever fails on one), Chaptarr, Bindery and Shelfmark (LazyLibrarian works; Bindery is usenet only).

## Stage 15: chosen by the Admin (2027-01-02)

Nine pieces. Only "Leaving soon" is built.

| Piece | What it is | State |
|---|---|---|
| Leaving soon | Page `/leaving`: the "Could go" titles with a Keep button. A Keep counts as a play, so the title stays another 180 days (`keeps` table, `listedSince` in `src/lib/requests/rules.ts`). Each title says how many of its 14 days are left. Nothing is removed by itself. | Built, hidden: the Admin alone sees it, through a link in "Could go". Unit. Not yet live, not seen in a browser. To show it to everyone: `src/app/leaving/viewer.ts` and a link in `Nav.tsx`. |
| Also get the audiobook | On an ebook Request, one click requests the audiobook too, and the reverse. | Planned |
| One-file audiobooks | A book of many MP3s merged into one M4B with chapters by Audiobookshelf's own encoder, on the Admin's click for that book. | Planned |
| Duplicates list | Two copies of the same film, episode or audiobook, with sizes, on the Admin page. | Planned |
| Reading orders for comics | A crossover event's order imported into Kavita as a reading list (CBL files). | Planned |
| Just added | A row on the home page with what newly became Available, from every Media Server. | Planned |
| Disk health | SMART readings of the disks in Prometheus (smartctl_exporter), with a notice before one fails. | Planned |
| TV channels from the library | Always-on channels made of the library's films and shows, Two ways, the Admin's choice open: (a) a new kind of Source, "Plex library", in the Admin's own Youtube TV app, which has the Channels, schedule, Guide, Groups and Rooms already and plays in a browser; (b) ErsatzTV or Tunarr, watched inside Plex's apps as live TV (the Admin has a Plex Pass). To check first for (b): which of the two apps is maintained. | (a) chosen and built in the Youtube TV repository on 2027-01-02, not in Arrmy: seen playing from the real Plex on the dev PC. Not committed, not on the server. (b) dropped: the family would not use it. |
| Game ROMs | A library of games with a player in the browser (RomM). | Planned |

Limits of Leaving soon: the 14 days are counted from the moment a title came onto the list, not stored, and nothing stops the Admin's Remove before they are over. The list is empty until Tautulli has six months of plays, so little shows before July 2027.

## Out of scope

Tdarr, Kometa, autobrr, colour themes, Discord slash commands, Requesters editing or removing Requests, request limits and approvals, and any notification to Requesters.
