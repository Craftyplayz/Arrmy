# Startup times

How long the whole stack takes to come up, measured on the server (192.168.16.3) on 2027-01-02, and what each change did to it.

**How a run is measured.** The Portainer stack is stopped (every container removed) and started again. The clock starts when the start is asked for. A container counts as up when it is running, healthy if it has a health check, and answering on every port it publishes. Total is the last of those. Times are in seconds.

**Read the VPN column first.** gluetun picks a PIA server at random and some do not answer. Each one that fails adds a fixed wait, so two runs of the same version can differ by a minute. "Failed" is how many handshakes failed in that run.

| Run | UTC | Version | Total | Arrmy answers | VPN healthy (failed) | qBittorrent, Mangarr | LazyLibrarian | Stop |
|---|---|---|---|---|---|---|---|---|
| 1 | 01:09 | v2.3.0 `7ffae10` | 102 | 6 | 82 (2) | 82, 86 | 102 | 12 |
| 2 | 01:21 | v2.3.1 `02a4fb3` | 106 | 6 | 102 (4) | 102, 106 | 100 | 12 |

## What each run measured

**Run 1, v2.3.0: the baseline.** Nothing changed. Most apps answer within 20 s. Two things are slow: everything behind the VPN waits for gluetun to be healthy (82 s, of which 70 s were two PIA servers that never answered, at 35 s each), and LazyLibrarian takes 102 s because it installs Calibre again each time its container is made.

**Run 2, v2.3.1: gluetun gives a PIA server 8 s to answer, not 20.** A server that answers does so within a second, so the long wait only cost time: a dead one now costs 23 s (8 s plus gluetun's fixed 15 s before the next try), not 35 s. The log confirms it, each failure comes 8 s after its attempt. The total is no better because this start met four dead servers where the baseline met two: at the old 35 s each it would have been about 150 s.
