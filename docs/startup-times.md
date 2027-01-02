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

## What each run measured

**Run 1, v2.3.0: the baseline.** Nothing changed. Most apps answer within 20 s. Two things are slow: everything behind the VPN waits for gluetun to be healthy (82 s, of which 70 s were two PIA servers that never answered, at 35 s each), and LazyLibrarian takes 102 s because it installs Calibre again each time its container is made.

**Run 2, v2.3.1: gluetun gives a PIA server 8 s to answer, not 20.** A server that answers does so within a second, so the long wait only cost time: a dead one now costs 23 s (8 s plus gluetun's fixed 15 s before the next try), not 35 s. The log confirms it, each failure comes 8 s after its attempt. The total is no better because this start met four dead servers where the baseline met two: at the old 35 s each it would have been about 150 s.

**Run 3, v2.4.0: the apps behind the VPN start once gluetun's firewall is shut, not once the VPN is up.** A new container, vpn-lock, sits in gluetun's network and turns healthy when the firewall drops everything that is not the VPN; qBittorrent, Mangarr, Suwayomi and FlareSolverr wait for that, which took 8 s. Mangarr was healthy at 12 s where it had been 86 s and 106 s, on a start whose VPN took 100 s. Until the VPN connects they run with no way out, so downloads still wait for it. The total still counts the VPN itself, which met four dead servers again. qBittorrent's own time is missing: the script only probed its port once gluetun was healthy, fixed for run 4.

**Why the PIA servers are dead (found between runs 3 and 4).** gluetun's built-in list of PIA servers is dated 2026-12-04. From the server, all 68 of its UK London addresses were silent and 40 of the 48 in Manchester and Southampton answered: PIA has moved London since. Two picks in three landed on a dead address.

**Run 4, v2.4.1: a fresh list of PIA servers, and gluetun fetches it again each day.** gluetun's own update command was run once on the server; after it all 87 UK addresses in the list answered. The VPN connected at the first try and was healthy at 10 s, where it had been 82 to 102 s, and qBittorrent and Mangarr answered at 10 s and 8 s. `UPDATER_PERIOD: 24h` keeps the list fresh, though it only runs once gluetun has been up a day. Everything except LazyLibrarian was up at 19 s. LazyLibrarian took 229 s this time: fetching its Calibre add-on from lscr.io is slow and varies from 53 s to minutes, and that is now all of the total.

**Run 5, v2.4.2: LazyLibrarian keeps its Calibre add-on in a volume.** Not a fair measurement, and it showed a flaw. The release before it made LazyLibrarian's container twice in a row; the first was stopped while fetching the add-on and left its lock file in the new volume. At this start LazyLibrarian waited 75 s for that lock, gave up and ran without Calibre, which is the 88 s. The lock was removed by hand and LazyLibrarian restarted, which fetched the add-on again (188 s: lscr.io was slow) and installed Calibre. The stop took 14 s.

**Run 6, v2.4.3: init clears a stale lock, and the add-on cache is warm.** The first fair measurement of the cache: the add-on came from the volume in 4 s, where fetching it took 53 to 188 s. LazyLibrarian answered at 60 s (98 to 229 s before) and everything else by 19 s as in run 4. What is left of its minute is the add-on's own packages: each new container fetches Ubuntu's package lists (11 s) and 56 MB of libraries (21 s), installs them and unpacks Calibre (17 s). Only an image with Calibre built in would remove that.

**Run 7, v2.4.5: the stop no longer waits for three containers to be killed.** The backup and the off-site copy ran `crond` as their first process, which ignores Docker's stop signal, so each stop waited the full 10 s to kill them; they now run under an init that passes the signal on. gluetun's command that hands qBittorrent its port also ran at a stop and kept trying a qBittorrent that was gone. The stop took 7 s where it had taken 12 to 14 s. The start is as run 6: everything but LazyLibrarian by 20 s. The backup a start used to take at once (230 MB, when the last is over 12 hours old) now waits a quarter of an hour, so it does not share the disk with every app starting.

## Releases no longer restart the stack

**v2.4.4: a release makes again only the containers that changed.** Until now every release told Portainer to redeploy, which makes every container again: Plex stopped mid-film, the VPN reconnected and LazyLibrarian spent its minute, for a change to Arrmy alone. The release script now calls the stack's webhook, which runs a plain `compose up`. Measured on v2.4.4 itself: only arrmy, init, filer, doctarr and docker-control were made again and the other 31 containers kept running. If the webhook fails or the stack needs new settings, the script falls back to the full redeploy.
