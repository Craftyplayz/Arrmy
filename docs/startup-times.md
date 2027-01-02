# Startup times

How long the whole stack takes to come up, measured on the server (192.168.16.3) on 2027-01-02, and what each change did to it.

**How a run is measured.** The Portainer stack is stopped (every container removed) and started again. The clock starts when the start is asked for. A container counts as up when it is running, healthy if it has a health check, and answering on every port it publishes. Total is the last of those. Times are in seconds.

**Read the VPN column first.** gluetun picks a PIA server at random and some do not answer. Each one that fails adds a fixed wait, so two runs of the same version can differ by a minute. "Failed" is how many handshakes failed in that run.

| Run | UTC | Version | Total | Arrmy answers | VPN healthy (failed) | qBittorrent, Mangarr answer | LazyLibrarian | Stop |
|---|---|---|---|---|---|---|---|---|
| 1 | 01:09 | v2.3.0 `7ffae10` | 102 | 6 | 82 (2) | 82, 86 | 102 | 12 |
| 2 | 01:21 | v2.3.1 `02a4fb3` | 106 | 6 | 102 (4) | 102, 106 | 100 | 12 |
| 3 | 01:33 | v2.4.0 `bfb3f57` | 100 | 6 | 100 (4) | not timed, 12 | 98 | 12 |
| 4 | 01:45 | v2.4.1 `08fc231` | 229 | 8 | 10 (0) | 10, 8 | 229 | 12 |
| 5 | 01:56 | v2.4.2 `c8004c8` | 88 | 8 | 10 (0) | 10, 8 | 88, without Calibre | 14 |
| 6 | 02:10 | v2.4.3 `d4668f6` | 60 | 8 | 10 (0) | 6, 8 | 60 | 12 |
| 7 | 02:25 | v2.4.5 `acf64c7` | 61 | 8 | 10 (0) | 10, 10 | 61 | 7 |
| 8 | 03:00 | v2.6.3 | 47 | 8 | 10 (0) | 10, 10 | 47 | 11 |
| 9 | 03:34 | v2.7.1 | 32 | 8 | 10 (0) | 10, 10 | 32 | 11 |
| 10 | 03:39 | v2.7.2 | 30 | 8 | 10 (0) | 6, 8 | 30 | 8 |

## What each run measured

**Run 1, v2.3.0: the baseline.** Nothing changed. Most apps answer within 20 s. Two things are slow: everything behind the VPN waits for gluetun to be healthy (82 s, of which 70 s were two PIA servers that never answered, at 35 s each), and LazyLibrarian takes 102 s because it installs Calibre again each time its container is made.

**Run 2, v2.3.1: gluetun gives a PIA server 8 s to answer, not 20.** A server that answers does so within a second, so the long wait only cost time: a dead one now costs 23 s (8 s plus gluetun's fixed 15 s before the next try), not 35 s. The log confirms it, each failure comes 8 s after its attempt. The total is no better because this start met four dead servers where the baseline met two: at the old 35 s each it would have been about 150 s.

**Run 3, v2.4.0: the apps behind the VPN start once gluetun's firewall is shut, not once the VPN is up.** A new container, vpn-lock, sits in gluetun's network and turns healthy when the firewall drops everything that is not the VPN; qBittorrent, Mangarr, Suwayomi and FlareSolverr wait for that, which took 8 s. Mangarr was healthy at 12 s where it had been 86 s and 106 s, on a start whose VPN took 100 s. Until the VPN connects they run with no way out, so downloads still wait for it. The total still counts the VPN itself, which met four dead servers again. qBittorrent's own time is missing: the script only probed its port once gluetun was healthy, fixed for run 4.

**Why the PIA servers are dead (found between runs 3 and 4).** gluetun's built-in list of PIA servers is dated 2026-12-04. From the server, all 68 of its UK London addresses were silent and 40 of the 48 in Manchester and Southampton answered: PIA has moved London since. Two picks in three landed on a dead address.

**Run 4, v2.4.1: a fresh list of PIA servers, and gluetun fetches it again each day.** gluetun's own update command was run once on the server; after it all 87 UK addresses in the list answered. The VPN connected at the first try and was healthy at 10 s, where it had been 82 to 102 s, and qBittorrent and Mangarr answered at 10 s and 8 s. `UPDATER_PERIOD: 24h` keeps the list fresh, though it only runs once gluetun has been up a day. Everything except LazyLibrarian was up at 19 s. LazyLibrarian took 229 s this time: fetching its Calibre add-on from lscr.io is slow and varies from 53 s to minutes, and that is now all of the total.

**Run 5, v2.4.2: LazyLibrarian keeps its Calibre add-on in a volume.** Not a fair measurement, and it showed a flaw. The release before it made LazyLibrarian's container twice in a row; the first was stopped while fetching the add-on and left its lock file in the new volume. At this start LazyLibrarian waited 75 s for that lock, gave up and ran without Calibre, which is the 88 s. The lock was removed by hand and LazyLibrarian restarted, which fetched the add-on again (188 s: lscr.io was slow) and installed Calibre. The stop took 14 s.

**Run 6, v2.4.3: init clears a stale lock, and the add-on cache is warm.** The first fair measurement of the cache: the add-on came from the volume in 4 s, where fetching it took 53 to 188 s. LazyLibrarian answered at 60 s (98 to 229 s before) and everything else by 19 s as in run 4. What is left of its minute is the add-on's own packages: each new container fetches Ubuntu's package lists (11 s) and 56 MB of libraries (21 s), installs them and unpacks Calibre (17 s). Only an image with Calibre built in would remove that.

**Run 7, v2.4.5: the stop no longer waits for three containers to be killed.** The backup and the off-site copy ran `crond` as their first process, which ignores Docker's stop signal, so each stop waited the full 10 s to kill them; they now run under an init that passes the signal on. gluetun's command that hands qBittorrent its port also ran at a stop and kept trying a qBittorrent that was gone. The stop took 7 s where it had taken 12 to 14 s. The start is as run 6: everything but LazyLibrarian by 20 s. The backup a start used to take at once (230 MB, when the last is over 12 hours old) now waits a quarter of an hour, so it does not share the disk with every app starting.

**Run 8, v2.6.3: LazyLibrarian keeps the Ubuntu packages of its Calibre add-on.** The add-on installs 46 packages (56 MB) into every new container, and the image deletes each downloaded package once it is installed. Two volumes now keep the packages and the lists they are found by, and an empty file stands in for the image's setting that deletes them. apt said `Need to get 0 B/55.8 MB` and the step took 2 s where it had taken 27 s. LazyLibrarian answered at 47 s, not 61 s, and would have at about 37 s: this time the add-on's check of its own version at lscr.io took 17 s, where it took 7 s in run 7. That check is the add-on system's own and runs at every start. Calibre's `ebook-convert` is there. The stop took 11 s this time: it varies with what the apps are doing.

**Run 9, v2.7.1: nothing new for the start, and the stop looked at.** Everything was up at 32 s: LazyLibrarian's add-on took 2 s to check its version this time, where it took 17 s in run 8 and 7 s in run 7, and that check is what the total now swings on. The stop was recorded container by container. 34 of the 35 had stopped within 5.2 s (qBittorrent last, saving its torrents); alloy, which ships the logs to Loki, was killed after the full 10 s. Loki stops within 1.4 s, and alloy keeps trying to hand its last lines to it. v2.7.2 gives alloy 3 s: it remembers how far it read each log, so nothing is lost.

**Run 10, v2.7.2: alloy gets 3 s to stop.** The stop took 8 s, not 11 s, and every container had stopped 6.8 s after the first was asked. What sets it now is qBittorrent, which takes 5 to 7 s to save its torrents and should be left to. Everything was up at 30 s.

**From first to last.** The stack took 102 s to start and now takes 30 to 47 s, depending on how long LazyLibrarian's add-on waits for lscr.io. Everything but LazyLibrarian is up at 20 s, where the apps behind the VPN took 82 to 106 s. The stop went from 12 s to 8 s. And a release no longer restarts the stack at all.

The raw timeline of every run, container by container, is in [startup-times-raw.log](startup-times-raw.log).

## Releases no longer restart the stack

**v2.4.4: a release makes again only the containers that changed.** Until now every release told Portainer to redeploy, which makes every container again: Plex stopped mid-film, the VPN reconnected and LazyLibrarian spent its minute, for a change to Arrmy alone. The release script now calls the stack's webhook, which runs a plain `compose up`. Measured on v2.4.4 itself: only arrmy, init, filer, doctarr and docker-control were made again and the other 31 containers kept running. If the webhook fails or the stack needs new settings, the script falls back to the full redeploy.

**v2.5.2: the image build reuses the last image.** The build kept its cache in GitHub's cache, which is separate for every tag, so no release ever found the cache of the one before: each built everything and then spent 49 s writing a cache nobody read. The cache is now the last image itself. The build went from 104 s to 51 to 63 s, and the 6 lowest layers of the image, the Doctarr's tools among them, stay the same from release to release, so the server fetches only what changed.

| Release | From the tag to Deployed | Containers made again |
|---|---|---|
| v2.4.3 and before | about 290 s, then 60 to 230 s of the stack starting | all 36 |
| v2.4.4 | 294 s | 5 |
| v2.4.5 | 281 s | not counted (the backup, the off-site copy and gluetun changed too) |
| v2.6.0 | 100 s | 5 |
| v2.6.1 | 111 s | 5 |
| v2.6.2 | 96 s | 5 |

v2.6.1 made the script look every 3 s, not every 10, for the build and for Portainer to finish.

**v2.9.1: an app the nightly update moved to a new image is not restarted again by the next release.** The release of v2.8.0 made Sonarr again as a sixth container, though nothing of Sonarr had changed. Compose writes on each container which image it was made from and makes it again when that is not what the image's name means now; docker-control's nightly update copied the old note to the new container. It now writes the new image there. The cause was read from the code and from all other containers' notes matching their images, not seen happen: the check is the first release after a night in which an app was updated, which should make 5 containers again.

## Faster pages (not the start of the server)

Once the start was down to what LazyLibrarian needs, the night went to the app itself. Each of these is small; none was measured on the server, and only v2.5.0 and v2.6.0 change what a page looks like while it loads.

| Version | What changed | Why it is faster |
|---|---|---|
| v2.4.6 | The Requests poll answers an unchanged list with an empty 304; a Request's own page asks for that Request alone | Every open tab asked for the whole list every 5 s and drew every card again for the same answer |
| v2.4.6 | A search a moment after its suggestions reuses their answer (Movies & TV, 30 s) | Typing a title and pressing Enter asked Radarr and Sonarr twice for the same thing |
| v2.4.6 | TMDB's answers show from memory while they are fetched again; ids and genre names are kept a day | The first visitor after 15 minutes waited for TMDB for every shelf |
| v2.4.6 | Two indexes on plays; the Requests list reads two columns of its steps, not the whole log | The dashboard and the Account page searched every play by title or by person |
| v2.5.0 | A Loading screen the moment a link is pressed; the home page's shelves, a Request's Open in links, the Admin page's accounts and the Account page's skipped files arrive when they are ready | A page showed nothing until its slowest part had answered |
| v2.5.1 | A title's backdrop and poster are fetched first; lazy pictures decode off the main thread; the icons are kept a week; dashboard covers show from the browser's copy while it checks | Less waiting for the picture that matters, and fewer requests per visit |
| v2.5.2 | The image build reuses the last image's layers | Each release spent 49 s writing a cache no later release could read; the server also fetches less of each new image |
| v2.6.0 | A search changes the page in place and says Searching under the field; a title found by a search, or opened in the last 10 minutes, opens without asking Radarr or Sonarr | A search loaded the whole page again, and each title page waited about a second for a lookup |
| v2.6.0 | The Admin page reads itself again while an app is down; posters under 100 pixels are fetched at that size; the indexer test runs last in the wiring | After a restart the page said Down until it was reloaded; small posters were a fifth of the bytes away; Mangarr and Suwayomi waited minutes for the indexers |
| v2.6.2 | A query is compiled once and kept | Compiling was half the time of every small query (12 µs against 6 µs, measured), and one reading of the Requests list runs thousands |
| v2.6.4 | The progress of all torrents is one commit every 5 s; a Request's Problems and a download's newest speed sample are found by an index; old uploads are looked for hourly | Each was a write to disk or a scan of a whole table, on the one thread that also answers pages |
| v2.6.4 | A Requester's Request page reads two columns of the log; the Admin page and the Doctarr look up one Problem, not all; a search page asks for no suggestions until someone types; a stalled Request's page is not fetched again as its numbers change | Work whose result nobody saw |
| v2.6.5 | Each 30 s round reads an app's queue once and each Plex section once; Radarr's and Sonarr's sizes are kept 5 minutes | With several Requests on their way the same multi-megabyte answers were fetched once for each |
| v2.6.5 | 32 MB of small pictures stay in Arrmy's memory | A poster on everyone's home page was fetched from the art site again for each person and device |
| v2.7.0 | The Admin page shows at once; its figures, Needs you, Connected apps and Disk space each arrive when the apps have answered | The whole page waited for the slowest app: 5 to 12 s of Loading when one was down. Tried with every app unreachable: first content at 0.4 s, not 10 s |
| v2.8.0 | "Choose narrators" for a series searches for the series once, not once per book, and a book's two searches run together; a podcast search asks for results and the shelf together; the loop reads the podcast shelf once a round; a linked device's "last seen" is written once a minute, not at every part of a download; the Discord thread check reads only the Problems that have a thread; Recent Requests and Requests on their way load small posters; suggestions are kept by the browser for a minute | A third round of reading, of the pages and paths the first two had not covered. A 10-book series sent Prowlarr the same search 10 times (up to 90 s each). Not measured on the server |
| v2.9.0 | Cards load a 342 px poster where the screen cannot show 500 px of it (phones at 2x, plain monitors); a linked device's look for new files asks for ebooks, manga and comics at once; a series of books asks OpenLibrary for 3 books at a time | About 45% fewer poster bytes on those screens, by the sizes TMDB serves. A hung Mangarr and Kapowarr held a device's ebooks back for the two waits added together. A long series without a known author asked for up to 200 books one after the other. Not measured on the server |
| v2.9.3 | The sign-in page's wall of posters loads the 342 px size | Measured on the server before: 28 pictures, 2,692 KB, for tiles 110 to 240 px wide behind a dark layer. After: 21 of the 28 came from TMDB at about 50 KB each; 3 posters from TheTVDB were 1,400 KB of what was left, which is what v2.10.0 is for |
| v2.10.0 | Posters of shows from TheTVDB load its 340 px version on cards, small posters and the sign-in wall; one that has no small version falls back to the full one | TheTVDB's posters are 680 px wide. The three on the wall, measured: 499, 361 and 575 KB full, 186, 65 and 52 KB small. Every TV Request's poster comes from there. The sign-in page's 28 pictures, measured on the server after: 1,422 KB, where they were 2,692 KB |
| v2.10.1 | The Requests page's Available shelf loads the 342 px poster where the screen shows no more, and never TheTVDB's 680 px one | The shelf's posters are 132 to 205 px wide and there is one for every Available Request (81 now, 10 of them from TheTVDB at about 450 KB each). Not measured: the page needs a sign-in |
| v2.10.2 | A title's page loads the 342 px poster where its poster is shown 124 px wide (phones) or 260 px at normal density | The same choice the cards got. The backdrop stays at 1280 px: a phone shows it 658 px wide, cropped, so at 2x the smaller 780 px one would be soft |
| v2.10.3 | A Request, download or book that already has the values is not written again; plays nobody could identify are not rewritten every 10 minutes | The loop set the same values every 30 s for every waiting Request, and each write waits for the disk. Measured on the server: about 10 writes per 50 s before and after, because a download that is active is written every 5 s by design (when it was last seen) and that is what the count shows now. The saving only appears when nothing is downloading or seeding under Arrmy's watch |

## Decided on 2 January

You said yes to what was recommended. In v2.11.0:

- The database no longer waits for the disk at every write (`synchronous = NORMAL`). A power cut can lose the last few writes; a crash of Arrmy loses none.
- Cards far off screen on Discover, the search results and the Requests page's Available shelf are not drawn until they come near (`content-visibility`). Not seen on a phone yet: look for a cut-off focus ring or a jumping scroll bar.
- A search, a title's page and the Dashboard wait 20 s at most for a lookup in Radarr, Sonarr or Mangarr, a podcast search, and a page of Tautulli's or Audiobookshelf's history (they were 30 to 60 s).
- Shelf headers are as tall as their arrows on a laptop, so the shelves below no longer move. The sign-in wall loads the 185 px posters. The Requests page asks every 30 s while every Request is Available. Cards no longer fetch their page's Loading shell when they scroll into view.
- The settings log reads the apps every 30 minutes. Mangarr's and Kapowarr's lists are read every 10 minutes while every manga or comic Request is Available; a new Request or a finished download still asks at once. The Doctarr asks for a job every 20 s.

After that release 134 unused images were removed from the server, all of them old versions of images the server still runs (115 were old Arrmy releases): Docker's images went from 46.9 GB to 29.2 GB. Left alone, as nothing runs them and they may be wanted: Tdarr (3.1 GB), Kometa, autobrr and two unnamed images.

Said no to: an own image of LazyLibrarian, and reading waiting Requests less often (files added by hand must show soon).

In v2.12.0, with one restart of the whole stack:

- Every container's log file stops at 10 MB and three files (`max-size`, `max-file`). No container had a limit: the stack names its own log driver, so Docker's own settings did not apply.
- Prometheus asks the Radarr, Sonarr, Lidarr and Prowlarr exporters every 2 minutes, not every 30 s.
- Only the latest list of releases of each search is kept in a Request's log; the older searches keep their counts. Migration 029 cleared the older lists once.

## Still open

1. **Pages that need your eyes**: everything that changed how a page loads, and the off-screen cards above.
2. **gluetun's daily update of PIA's server list** only runs once gluetun has been up for a day. If the stack is restarted more often than that, the list ages again; run 4's one-off update is how to refresh it by hand.

## Review of the night's changes

A second agent read every commit of the night for bugs. It found no lost data, nothing shown to the wrong person and no crash, and six smaller faults, all fixed in v2.7.1:

1. A light release ran init, which rewrites the monitoring's settings and gluetun's firewall rules, but did not restart the containers that read them. A release that changes those files now takes the full redeploy.
2. docker-control moves the apps behind the VPN to a new gluetun, but did not know vpn-lock, which would have stayed on the old one. It moves it too.
3. Plex's library listing stayed in memory after its 20 s.
4. An old TMDB answer was shown once more however old it was. Now only when it is under a day old.
5. Cloudflare marks the Requests poll's tag as weak, so the empty 304 never happened for anyone outside the house.
6. A failed reading of an app's queue was kept for the whole round.

A third agent read v2.8.0 to v2.9.1 the same way and found no serious fault and three small ones, fixed in v2.9.2: an empty list of suggestions (which may be a source that was down for a moment) was kept by the browser for a minute; the pages of a narrator search stayed in memory until the next search; and a podcast search without results failed when the shelf could not be read, where it used to say nothing was found.

A fourth agent read v2.9.2 to v2.10.4 and found nothing that changed behaviour, and one thing it could not check that turned out wrong: TheTVDB answers 403, not 404, for a small poster it does not have, so the way back to the full poster would never have been taken. v2.10.5 takes it on both. All 10 posters of shows in the Requests now have a small version, so nothing was broken meanwhile; the way back itself was not seen working, as no poster needs it.

## Second round, 2 January afternoon: the slowest step, one at a time

The order of work: restart the whole stack, find the step that takes longest, work on that one until another is slowest. Every run is in the table; the paragraphs say what was changed for it and why.

| Run | UTC | Version | Everything up | Slowest step | Next slowest | Stop |
|---|---|---|---|---|---|---|
| 10 (last of the night) | 02:50 | v2.7.2 | 30 s | LazyLibrarian 30 s | Bazarr 18 s | 8 s |

**Before run 11, v2.12.1 to v2.13.1: LazyLibrarian gets its own image.** LazyLibrarian was the slowest step by 12 s or more: the Calibre add-on asked lscr.io for its version (7 to 17 s), installed 46 packages and unpacked Calibre in every new container. `lazylibrarian/Dockerfile` now builds linuxserver's image with Calibre already unpacked, as `ghcr.io/craftyplayz/arrmy:lazylibrarian`; a workflow rebuilds it every Monday from the newest LazyLibrarian and Calibre, and the nightly update of the apps takes it from there. The first build copied the add-on's start scripts too, and they installed packages again at every start (they look for libraries by symlink and found one "missing"), so v2.13.1 copies only Calibre. The add-on's three cache volumes (`arrmy_lazylibrarian-modcache`, `-apt`, `-apt-lists`) are no longer used and still on the server.
| 11 | 13:31 | v2.13.1 | 19 s | Bazarr 19 s | LazyLibrarian 17 s | 8 s |
| 12 | 13:57 | v2.15.0 | 11 s | LazyLibrarian 11 s | Kavita 10 s | 6 s |
| 12b | 13:59 | v2.15.0 | 16 s | LazyLibrarian 16 s | Kavita 10 s | 5 s |
| 13 | 14:03 | v2.16.0 | 10 s | LazyLibrarian 10 s | Kavita, Bazarr 9 s | 5 s |
| 13b | 14:04 | v2.16.0 | 12 s | LazyLibrarian 12 s (10.3 s by its log) | Kavita 8.7 s, Bazarr 8.5 s | 5 s |
| 14 | 14:11 | v2.17.0 | 9 s | Bazarr 8.7 s | Kavita 8.3 s, LazyLibrarian 8.2 s | 5 s |
| 14b | 14:12 | v2.17.0 | 10 s | Bazarr 8.8 s, Kavita 8.8 s | LazyLibrarian 8.0 s | 5 s |
| 15 | 14:16 | v2.17.1 | 11 s | Suwayomi 10.0 s | Kavita 9.3 s, Bazarr 8.9 s, LazyLibrarian 8.5 s | 6 s |
| 16 | 14:37 | v2.18.0 | 8 s | Suwayomi 10.3 s by its log | Bazarr 7.1 s, Kavita 6.9 s (LazyLibrarian 4.7 s) | 5 s |
| 16b | 14:39 | v2.18.0 | 10 s | Suwayomi 10.0 s | Bazarr 8.1 s, Kavita 7.9 s (LazyLibrarian 4.1 s) | 5 s |
| 17 | 14:43 | v2.19.0 | 9 s | Suwayomi 8.9 s | Bazarr 8.1 s, Kavita 7.7 s | 5 s |
| 17b | 14:45 | v2.19.0 | 9 s | Suwayomi 8.6 s | Kavita 7.9 s, Bazarr 7.6 s | 5 s |
| 17c | 14:46 | v2.19.0 | 9 s | Suwayomi 9.2 s | Bazarr 8.3 s, Kavita 7.5 s | 5 s |
| 18, 18b, 18c | 14:51 | v2.20.0 (trial) | 9, 10, 9 s | Suwayomi 8.9 to 9.6 s | Kavita 8.0 to 8.4 s, Bazarr 7.4 to 8.3 s | 5, 12, 12 s |
| 19, 19b | 14:57 | v2.20.0's stack file | 9, 9 s | Suwayomi 9.0 to 9.4 s | Kavita 8.2 s, Bazarr 7.6 to 7.8 s | 11, 12 s |
| 20, 20b, 21 | 15:03 | v2.20.2 | 10, 9, 9 s | Suwayomi 8.8 to 9.6 s | Bazarr 8.2 to 8.6 s, Kavita 8.5 s | 5, 11, 11 s |
| 22, 22b, 22c | 15:11 | v2.20.3 | 9, 9, 9 s | Suwayomi 8.9 to 9.4 s | Bazarr 8.3 to 8.5 s, Kavita 7.3 to 8.0 s | 5, 6, 6 s |
| 23, 23b, 23c, 24 | 15:44 | v2.21.0 | 10, 10, 9, 9 s | Suwayomi 8.9 to 9.8 s | Bazarr 7.5 to 9.4 s, Kavita 8.0 to 8.4 s | 8, 5, 5, 5 s |

**Run 11, v2.13.1: LazyLibrarian with its own image.** Everything is up at 19 s, where it was 30 to 47 s. LazyLibrarian answers at 17 s (30 s in run 10) and is no longer the slowest: Bazarr is, at 19 s. From this run on the measuring script asks every half second and asks Arrmy's health together with the ports; before, one silent port held the health question back, so "Arrmy healthy at 8 s" in the earlier runs was the script waiting. Arrmy answers at 5 s.

Four agents read the logs of one start, one group of apps each, to say where each app's seconds go. What they found, by size:

- **Bazarr, 14 s of its own start.** 5 s is a fixed sleep in Bazarr's code at every start (`app/config.py`, in a one-time move of its Plex connection from a key to a sign-in, which is off here). About 4.5 s is Python compiling Bazarr's 4,108 source files again at every start: the code belongs to root and Bazarr runs as another user, so nothing compiled could ever be kept.
- **LazyLibrarian, 13 s of its own start.** 5 s is the same compiling (447 files), 3 to 5 s is asking GitLab whether there is a newer LazyLibrarian.
- **Tautulli**, 2 s of the same compiling. SABnzbd, Kapowarr and Mangarr lose 0.2 to 0.3 s each to it: left alone.
- **Suwayomi** waited 3 s in its own check that gluetun's firewall locks it in (the check passes when a connection times out, and the timeout was 3 s).
- **"Healthy" arrived late** for gluetun, Mangarr and Kavita: Docker asks a starting container every 5 s unless told otherwise, so each was called healthy 2 to 4 s after it answered. Nothing waits for these three, so this moves only the figures in this log.
- **The VPN gate** (vpn-lock) was asked once a second; the four apps behind the VPN start at its first yes.
- **Nothing to gain** in Arrmy's own containers (0.6 s from process start to a healthy answer), the four *arr apps (3 to 4.5 s, all their own .NET start), Plex, Audiobookshelf, Prometheus, Loki, and init (0.23 s of work).
- **The stop** (8 s) is qBittorrent's 6.6 s; every linuxserver container spends a fixed 3 s in its shutdown after the app has gone. Not changed yet: it has to be proven on a throwaway container that the app is always waited for first.

**Run 12, v2.14.0 to v2.15.0: Bazarr, LazyLibrarian and the stop.** Everything is up at 11 s (19 s in run 11) and the stop takes 6 s (8 s). What went in:

- Bazarr starts without its 5 s sleep (one line of its code is taken out before the image's own start; a Bazarr that words the line differently starts as before) and keeps its compiled Python in `/config/pycache` (51 MB, left out of both backups). It answers at 9 s, not 19 s.
- Tautulli keeps its compiled Python the same way (22 MB). It answers at 5 s, not 8 s.
- LazyLibrarian's image compiles LazyLibrarian once when it is built, and LazyLibrarian no longer asks GitLab for a newer version at every start (`versioncheck_interval = 0`; in a container it cannot update itself, the weekly image does that). It answers at 11 s, not 17 s.
- Suwayomi's firewall check takes 1 s, not 3 (`--connect-timeout 1`: a locked-in connection times out either way, an open one still gets its 3 s to answer).
- gluetun, Mangarr and Kavita are asked for their health every second while starting, and the VPN gate four times a second: gluetun is reported healthy at 7 s (10 s), Mangarr at 9 s (12 s), Kavita at 11 s (14 s), and the four apps behind the VPN start at 4 s.
- The stop: every linuxserver container waited a fixed 3 s at the end of its shutdown for stray processes (`S6_KILL_GRACETIME`), now half a second; Plex keeps 3 s. Tried first on four throwaway containers with a service that takes 0, 2 and 6 s to save: it is always waited for in full before that timer starts, and the container's stop went from 7.7 s to 4.9 s.

One mistake on the way: v2.14.0's stack file gave Kavita and Mangarr a `start_interval` without a `start_period`, which Compose refuses. Portainer stopped half-way through that deploy and left Tautulli and docker-control stopped for 12 minutes, until v2.14.1 named the period. Nothing else was affected.

**What the start is made of now.** With the waits gone, the processor is the limit: in run 12 the containers used 145 s of processor time in their first 70 s, most of it in the first 8 s on 12 cores, and Linux counted 5.5 s of waiting for a core and 5.2 s of waiting for the disk. LazyLibrarian's imports take 1.8 s alone and 4.8 s in a full start. The biggest users: Suwayomi 24 s (Java), Radarr 15 s, gluetun 13 s, Sonarr 12 s, LazyLibrarian 11 s, Kavita 10 s, Prowlarr 9 s, FlareSolverr 9 s (a test start of Chromium).

**Runs 12b to 13b, v2.16.0: why LazyLibrarian took 11 s one time and 16 s the next.** Run 12b repeated run 12 with nothing changed and LazyLibrarian needed 5 s more. Its log showed why: at every start it asked two other sites, howsmyssl.com for its TLS version (only to print it, with a 30 s timeout) and bootswatch.com for a list of themes, and how long that took depended on the internet that minute. The image now answers both when it is built (`lazylibrarian/patch.py`, which leaves a LazyLibrarian alone whose lines it does not recognise). Suwayomi and FlareSolverr got an eighth of a processor share (`cpu_shares: 128`), which only counts while others want the processor. From run 13b on, each app's time is also read from its own log to the hundredth of a second, since the apps now finish within a second or two of each other.

**Runs 14 and 14b, v2.17.0: two more fixed waits.** LazyLibrarian slept 2 s at every start "to allow a bit of time for the old task to exit if restarting"; in a new container there is none, and on its own restart the old one has closed its port before it starts the new. Now 0.3 s: LazyLibrarian is ready 8.1 s after the start is asked for, where it was 10.3 s. Suwayomi's Java compiles only the quick way and collects memory on one thread (`-XX:TieredStopAtLevel=1 -XX:+UseSerialGC`): 7 s of processor time for its start where it used 10 to 24 s, and ready at 10 s, not 11. A trial of .NET without its start-time measuring (`DOTNET_TieredPGO=0`) for the four *arr apps and Kavita changed their times by less than one run differs from the next (Radarr 3.4 s to 3.2 s, Sonarr 2.4 s to 2.5 s), so it was taken out again.

Where the three slowest stand, in seconds after the start is asked for (run 14b): Bazarr 8.8, Kavita 8.8, LazyLibrarian 8.0. Each is 1.5 to 2 s of Docker making and starting the container, about 1 s of the image's own preparations, and 5 to 6 s of the app's own start, which alone on a quiet server takes about 3 s: during a start of the whole stack all 12 threads of the processor are busy (75 s of processor time in the first 9 s).

**Run 15, v2.17.1: measured by Docker's own events.** The .NET trial is out (no gain). From run 15 on, the per-app figures are seconds after the first container is made, read from each app's own log; the total is still what the measuring script sees from outside, in whole seconds, so the two can differ by a second. The stop, by events: qBittorrent and Plex are gone at 3.4 s (Plex keeps its 3 s; qBittorrent needs about 2.6 s to tell its trackers it stopped), then gluetun 1.3 s (OpenVPN signs off from the server), then the networks 0.5 s: 5.5 s in all.

**Runs 16 and 16b, v2.18.0: one avoidable cost in each of the three slowest apps**, found by profiling copies of them on the server.
- LazyLibrarian unpacked a language model at every start (1 s alone, about 2.5 s in a full start) that it only uses when it guesses a title's language. It is now unpacked at the first guess. LazyLibrarian is ready at 4.1 to 4.7 s, where it was 8.5 s: no longer among the slowest.
- Bazarr asked three outside sites before it served a page: its announcements twice (one of them because it tests for a file name it never writes) and GitHub's list of releases. Its own schedule fetches both every 3 and 6 hours anyway. Ready at 7.1 to 8.1 s, where it was 8.9 s, and a slow GitHub can no longer hold its start for 15 to 30 s.
- Kavita's .NET compiled everything on one thread. It now notes what it compiled (a 220 KB file in its config folder) and compiles that ahead on a second thread at the next start: 3.85 s to 2.9 s alone. Ready at 6.9 to 7.9 s, where it was 9.3 s.
- The VPN gate and the Cloudflare tunnel each asked a second time whether init had finished, which Compose only answers every half second. They no longer ask: the containers they wait for already waited for init.
- From a review of the day's changes: the LazyLibrarian build now fails if a patched file is no longer valid Python, and a patch that no longer fits shows as a warning on the build. A stack file that Compose would refuse (the mistake of v2.14.0) now fails the image build, so the release stops before anything is deployed; tried with the broken file of v2.14.0 and the good one, 1 s each.

**Runs 17 to 17c, v2.19.0: Suwayomi, the slowest.** Its Java now writes the classes it loaded to a file when it stops (cds.jsa, 77 MB, in its config folder, left out of both backups) and maps them in at the next start. Ready at 8.6 to 9.2 s, where it was 10 s. Three runs in a row gave 9 s.

Looked at and left alone:
- Suwayomi's firewall self-test costs 1 s of its start (it waits a second for no answer from gluetun's control server). A shorter wait could call an open firewall closed when the processor is busy, so it stays.
- More processor share for Bazarr and Kavita would also apply later, when Plex wants the processor.
- Letting the apps start without waiting for init saves half a second and can break a first install without anyone seeing it.
- Non-root linuxserver containers save 0.2 s each and lose PUID, PGID and UMASK.

**Runs 18 to 19b, v2.20.0: a trial that gave nothing.** Docker starts containers one at a time, about 55 ms apart, and with 26 asked for at once the slowest apps stood at the back of that queue. The trial started monitoring and the backups after the VPN gate, so the apps went first. The start stayed at 9 to 10 s, so it is out again (v2.20.2). One mistake on the way: the first attempt to take it out (v2.20.1) renamed the trial's commit and changed nothing, so runs 19 and 19b still ran the trial's stack file. The tag v2.20.1 is left on GitHub; it points at the same files as v2.20.0.

**Runs 20 to 22c, v2.20.3: the stop went from 5 s to 11 s, and why.** It was not the trial. Recorded with Docker's events in run 21: Loki was the last container, killed at Docker's 10 s limit. After every start Loki reads back its write-ahead log and writes those streams out one at a time, about 80 ms each; with restarts minutes apart that list had grown, and a stop inside the first minute or two had to wait for all of it. It would only show with two restarts close together, which is what these tests do. Loki now gets 3 s to stop, as Alloy does; what it has not written out stays in the write-ahead log and is read back at the next start (its log says "WAL recovery finished, errors=false" after three such stops). Stop: 5 to 6 s, three runs in a row.

**Where it stands after run 22c.** Start 9 s in ten runs of twelve, stop 5 to 6 s. On the morning of 2 January the start was 30 s and the stop 8 s; the night before that, 102 s and 12 s. Every app now starts within 2 s of the first container being made, none waits on a timer or an outside site, and the last three (Suwayomi 9 s, Bazarr 8.3 s, Kavita 7.5 to 8 s) are each about 3 s of work alone that takes 5 to 6 s because all 12 threads are busy. What is left changes how something behaves, so it waits for a decision:
- qBittorrent takes 2.6 s of every stop telling its trackers it stopped ("Stop tracker timeout"). At 1 s the stop is about 1 s shorter; trackers that answer slowly then list the client until their interval runs out.
- OpenVPN takes up to 1 s of the stop to sign off from PIA. Without it PIA keeps the session until it times out.
- Suwayomi's firewall self-test, more processor share for Bazarr and Kavita, and starting apps without waiting for init: see "Looked at and left alone" above.

**Runs 23 to 24, v2.21.0: apps that were not the slowest, and a last look at Suwayomi.** A second profile of the remaining apps, on copies.
- Grafana loaded 55 plugins, 13 of them data sources nothing here uses, each with a helper process of 25 to 40 MB. Those 13 are off: ready at 4.7 to 5.9 s, where it was 6.4 to 7.9 s.
- Radarr, Sonarr, Lidarr and Prowlarr compile ahead from a profile of their last start, as Kavita does: their own part of the start is 2.3 to 2.9 s, where it was 3.0 to 3.6 s.
- Suwayomi's Java starts with its memory (3 or 4 collections in a start, not 40) and the image's script no longer starts a virtual screen for the built-in browser that is switched off. Alone that is 0.25 s; in a full start it did not show. Suwayomi stays at about 9 s, of which 1 s is its firewall self-test, and the rest is Java at an eighth of a processor share while the other apps start, which is what v2.16.0 chose.
- The total did not move: 9 to 10 s. None of these was the last app.
- A second review found a test I had broken in v2.18.0 (a comment on the line the VPN-gate test reads); fixed in v2.20.5, 391 tests pass. The tests are not run by a release, which is how it got through.

Nothing more was found that does not change how an app behaves. Also open, beside the list above: one more Bazarr patch (it loads all 158 notifier plugins at each start to list their names, about 0.5 s; skipped, a notifier type added by a later Bazarr would not appear), and Plex's 3 s at the end of its stop, which only matters once qBittorrent's is shorter.
