<div align="center">

# Arrmy

<i>One website to request them all, one website to find them,<br>
One website to fetch them all, and in the server bind them.</i>

**The family asks for something to watch, read or listen to, and it simply turns up.**

Search a title, press Request, and Arrmy finds it, downloads it behind a VPN, files it, and puts it in Plex, Audiobookshelf or Kavita.
When something breaks on the way, the Doctarr fixes it by itself.

![Self-hosted](https://img.shields.io/badge/self--hosted-Docker%20Compose-0a0a0b?style=for-the-badge&labelColor=26262a)
![Next.js](https://img.shields.io/badge/Next.js-16-0a0a0b?style=for-the-badge&logo=nextdotjs&labelColor=26262a)
![SQLite](https://img.shields.io/badge/SQLite-built%20in-0a0a0b?style=for-the-badge&logo=sqlite&labelColor=26262a)
![Dark only](https://img.shields.io/badge/theme-dark%20only-f5b82e?style=for-the-badge&labelColor=26262a)

<br>

<img src="docs/screenshots/search-desktop.png" alt="The Search page: the search field, Media Type chips, and rows of Popular and Upcoming posters" width="100%">

</div>

<br>

## What it feels like

Arrmy is built for people who use Netflix and nothing more. The pictures carry the page, there is one button to press, and a Request's status is the first thing you see.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/title-desktop.png" alt="A title page with backdrop, poster, overview and the Request button">
      <p align="center"><b>Find it</b><br>Every title has its backdrop, overview, trailer and one amber Request button.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/request-desktop.png" alt="A Request page showing Downloading at 36 percent with a four-step tracker">
      <p align="center"><b>Watch it arrive</b><br>Requested, Found, Downloading, Available: live, with the percentage.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/requests-desktop.png" alt="The Requests list with posters, who asked, and each status">
      <p align="center"><b>See everyone's Requests</b><br>Who asked for what, and where each one is.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/results-desktop.png" alt="A search for harry potter returning the movie, the TV show, the audiobook, the ebook and a podcast">
      <p align="center"><b>Every Media Type in one search</b><br>Movies, TV, audiobooks, ebooks, music, comics, manga and podcasts.</p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/screenshots/discover-desktop.png" alt="The Discover page: shows on the air soon, and movies and shows by genre">
      <p align="center"><b>Not sure what to watch?</b><br>Discover shows what is trending, what is coming soon, and every genre.</p>
    </td>
  </tr>
</table>

### Made for phones first

One layout from 320px to 2560px. On a phone the links move to a bottom tab bar.

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/search-phone.png" alt="Search on a phone" width="180"><br><sub>Search</sub></td>
    <td align="center"><img src="docs/screenshots/title-phone.png" alt="A title on a phone" width="180"><br><sub>A title</sub></td>
    <td align="center"><img src="docs/screenshots/request-phone.png" alt="A Request on a phone" width="180"><br><sub>A Request</sub></td>
    <td align="center"><img src="docs/screenshots/requests-phone.png" alt="The Requests list on a phone" width="180"><br><sub>Requests</sub></td>
  </tr>
</table>

<br>

## For the Admin

Requesters never see the machinery. The Admin sees all of it, in a quieter grey zone with no amber.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/admin-desktop.png" alt="The Admin page: two Stuck Requests under Needs you, and all 15 connected apps up">
      <p align="center"><b>The Admin page</b><br>What needs you, every connected app and its version, the Doctarr's runs, accounts and the audit log.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/request-admin-desktop.png" alt="A Request with the Admin area: magnet and file upload, Manage buttons and the Request Log">
      <p align="center"><b>The Request Log</b><br>Every step of a Request with its release. Paste a magnet, upload a file, search again or try another release in one click.</p>
    </td>
  </tr>
</table>

### The Doctarr

When a download stalls, an app goes down or no release passes the quality rules, the Doctarr investigates and fixes it. It can restart a container through a narrow socket proxy, swap a dead release, or change the VPN region. Only when it cannot fix something does it open a thread in Discord, where the Admin replies or presses **Go ahead**.

<br>

## How it all connects

```mermaid
flowchart TB
    people(["Family and Admin"])
    people --> tunnel["Cloudflare Tunnel"] --> arrmy

    subgraph core["Arrmy"]
        direction LR
        arrmy["<b>Arrmy</b><br>website, Wiring, Requests"]
        doctarr["<b>The Doctarr</b><br>fixes what breaks"]
        dctl["docker-control"]
        arrmy <--> doctarr --> dctl
    end

    arrmy <-- "Problems and replies" --> discord["Discord"]
    arrmy -- "a Request" --> find

    subgraph find["Finding: one app per Media Type"]
        direction LR
        radarr["Radarr<br>movies"] ~~~ sonarr["Sonarr<br>TV"] ~~~ lidarr["Lidarr<br>music"]
        ll["LazyLibrarian<br>books"] ~~~ kapowarr["Kapowarr<br>comics"] ~~~ mangarr["Mangarr<br>manga"]
        prowlarr["Prowlarr<br>searches the indexers"] ~~~ bazarr["Bazarr<br>subtitles"]
    end

    find -. "webhooks" .-> arrmy
    find -- "a release" --> vpn

    subgraph vpn["Behind the VPN: gluetun"]
        direction LR
        qbit["qBittorrent"] ~~~ flare["FlareSolverr"]
    end

    vpn -- "renamed and filed" --> data[("Media folders")]
    data --> play

    subgraph play["Watching, reading, listening"]
        direction LR
        plex["Plex<br>movies, TV, music"] ~~~ abs["Audiobookshelf<br>audiobooks, podcasts"] ~~~ kavita["Kavita<br>ebooks, comics, manga"] ~~~ kindle["Kindle with KOReader<br>ebooks, comics, manga"]
    end

    subgraph watch["Keeping an eye on all of it"]
        direction LR
        grafana["Prometheus, Loki, Grafana"] ~~~ backup["Nightly backup<br>and updates"]
    end

    play ~~~ watch
```

Every download leaves through the VPN or not at all: qBittorrent, Mangarr and FlareSolverr share gluetun's network, and Prowlarr and Kapowarr use its proxy. The Doctarr can touch Docker only through `docker-control`, which allows a short list of actions.

<br>

## What it handles

| Media Type | Found by | Played in | A Request is |
|---|---|---|---|
| Movie | Radarr | Plex | one movie |
| TV | Sonarr | Plex | chosen seasons |
| Audiobook | LazyLibrarian | Audiobookshelf | a book, a series or an author, optionally one narrator |
| Ebook | LazyLibrarian | Kavita | a book, a series or an author |
| Music | Lidarr | Plex (Plexamp) | chosen albums |
| Comic | Kapowarr | Kavita | a series |
| Manga | Mangarr | Kavita | a whole series |
| Podcast | Audiobookshelf | Audiobookshelf | a subscription |

Every download goes through qBittorrent inside gluetun's VPN.

## What is in the box

- **The Wiring.** Arrmy connects Radarr, Sonarr, Lidarr, Prowlarr, qBittorrent, Bazarr, SABnzbd, LazyLibrarian and the rest through their APIs, and every 10 minutes puts back any setting that drifted.
- **Its own accounts.** The Admin comes from the environment; the Admin makes each Requester, who also gets an Audiobookshelf and a Kavita account.
- **Discord.** Problems, replies and the numbered release list, with links only to public addresses.
- **Monitoring.** Prometheus, Loki and Grafana with six dashboards, and a log of every settings change.
- **Nightly backup and updates.** A backup at 04:00, updates at 04:30, and a rollback when a new image will not start.
- **Uploads and magnets.** The Admin can upload a file or paste a magnet straight into a Request.

> Every screenshot is of the live site. The design rules behind it are in [DESIGN.md](DESIGN.md).

<br>

---

## Install

Arrmy runs as one Docker Compose stack: Arrmy itself plus every app it drives. You need a Linux box with Docker, a [Private Internet Access](https://www.privateinternetaccess.com/) login for the VPN, and a Cloudflare Tunnel for the public address.

1. **Get the files.** Copy [`docker-compose.yml`](docker-compose.yml) and [`.env.example`](.env.example) onto the box, and save `.env.example` as `.env`. In Portainer, make a stack from this repository instead and use its Environment variables.
2. **Fill in the secrets.** Give each key a different random value: `openssl rand -hex 16`. `LAZYLIBRARIAN_API_KEY` must be exactly 32 characters.
3. **Fill in the Admin.** Set `ADMIN_USERNAME` and `ADMIN_PASSWORD`; the account is made on first start.
4. **Fill in the box.** `PUID` and `PGID` from `id`, your `TZ`, and absolute paths for `DATA_DIR` (media and downloads), `CONFIG_DIR` (app settings) and `BACKUP_DIR`.
5. **Fill in the outside services.** `OPENVPN_USER` and `OPENVPN_PASSWORD`, `CLOUDFLARE_TUNNEL_TOKEN`, and `PLEX_CLAIM` from [plex.tv/claim](https://plex.tv/claim) for a new Plex server.
6. **Start it.**
   ```sh
   docker compose up -d
   ```
   The `init` container makes the folders and each app's first settings, then the Wiring connects the apps. It only ever adds: nothing that exists is rewritten or deleted.
7. **Point the tunnel at Arrmy.** In Cloudflare, give the tunnel a public hostname that points at `http://arrmy:3000`.
8. **Finish the links.** Once Plex and Audiobookshelf are up, add `PLEX_TOKEN` and `ABS_API_KEY` (Audiobookshelf: Settings → API Keys) to `.env` and run `docker compose up -d` again. Without them Arrmy cannot see when a Request is Available.
9. **Sign in.** Open the public address, sign in as the Admin, and make an account for each family member on the Admin page.

Optional: `HARDCOVER_TOKEN` for requesting a whole book series, `COMICVINE_API_KEY` for comics, `UPLOAD_MAX_GB` for the upload limit (100 GB by default).

### Ports

Only change one if its default is taken on the box.

| App | Port | | App | Port |
|---|---|---|---|---|
| Arrmy | 7654 | | Lidarr | 7662 |
| qBittorrent | 7655 | | SABnzbd | 7663 |
| Prowlarr | 7656 | | Bazarr | 7664 |
| Radarr | 7657 | | Grafana | 7665 |
| Sonarr | 7658 | | Mangarr | 7666 |
| LazyLibrarian | 7659 | | Kapowarr | 7667 |
| Tautulli | 7660 | | Plex | 32400 |
| Kavita | 7661 | | Audiobookshelf | 13378 |

### For developers

```sh
npm install
npm run dev        # http://localhost:3000
npm test           # node --test
npx tsc --noEmit   # type-check
```

`bash scripts/release.sh` gives the newest commit on `main` the next version `2.major.minor` (with `major` for a major update), waits for the image and redeploys the Portainer stack. Every commit is released this way. The plan is [ROADMAP.md](ROADMAP.md), the words are in [GLOSSARY.md](GLOSSARY.md), and the decisions are in [docs/adr/](docs/adr/).

---

## Backups, and how to restore

### Audiobookshelf's backup

Audiobookshelf holds years of listening history. This is the only backup that matters: never delete it.

| | |
|---|---|
| Backup | `/home/crafty/backups/audiobookshelf-2026-12-31/` on the server (`config/` and `metadata/`, 1.1 GB) |
| Taken | 2026-12-31, with Audiobookshelf stopped, on version 3.0.1 |
| Holds | 7 users, 188 library items (106 audiobooks, 8 podcasts, 74 books), 1,683 listening sessions, 97 progress rows |
| Checked | The database copy is byte-for-byte the original and passes SQLite's integrity check |
| Live folders | `/home/crafty/arrmy/audiobookshelf/config` and `/metadata` |

A fresh backup is taken the same way, into a new dated folder, before every update of Audiobookshelf.

To restore, over SSH (`ssh crafty@192.168.16.3`):

1. Stop Audiobookshelf: Portainer → Containers → `arrmy-audiobookshelf-1` → Stop.
2. Move the broken folders aside (nothing is deleted):
   `sudo mv /home/crafty/arrmy/audiobookshelf /home/crafty/arrmy/audiobookshelf.broken-$(date +%F)`
3. Copy the backup into place:
   `sudo mkdir /home/crafty/arrmy/audiobookshelf && sudo cp -a /home/crafty/backups/audiobookshelf-2026-12-31/config /home/crafty/backups/audiobookshelf-2026-12-31/metadata /home/crafty/arrmy/audiobookshelf/`
4. Start `arrmy-audiobookshelf-1`. It must run version 3.0.1 or newer (it cannot open a database from a newer version than itself), with the same paths inside the container: `/config`, `/metadata`, `/audiobooks`, `/podcasts`, `/books`.
5. Open http://192.168.16.3:13378 and check the numbers in the table above (Settings → Users, each library's item count, Settings → Listening Sessions).

Anything listened to after the backup was taken is not in it.

### The nightly backup, and how to restore one app from it

The `backup` container writes `arrmy-YYYY-MM-DD-HHMM.tar.gz` into `BACKUP_DIR` at 04:00 server time, and when the stack starts if the newest one is over 12 hours old, and keeps a week of them. Each archive holds every app's config folder, without caches and logs. The archives hold every app's keys, so only root can read them.

To put one app back, for example Radarr:

1. Stop that app's container in Portainer.
2. Move its current folder aside: `sudo mv $CONFIG_DIR/radarr $CONFIG_DIR/radarr.broken`.
3. Unpack only that app from the archive: `sudo tar -xzf $BACKUP_DIR/arrmy-<date>.tar.gz -C $CONFIG_DIR ./radarr`.
4. Start the container. Within 10 minutes Arrmy's Wiring sets back any setting that differs from what it expects.
5. When the app works, delete `radarr.broken`.

Audiobookshelf has its own, stricter steps above. Use those for Audiobookshelf.

### A second copy on another machine

Set `OFFSITE_REPO`, `OFFSITE_PASSWORD` and `OFFSITE_KEY_FILE` and the `offsite` container sends the same settings to another machine over SFTP at 04:10 server time, with [restic](https://restic.net). They are encrypted before they leave, only what changed is sent, and 7 nights and 4 weeks are kept. Keep `OFFSITE_PASSWORD` somewhere that is not this server: without it the copies cannot be read.

To get files back: `docker exec -it arrmy-offsite-1 sh`, then `restic -o sftp.args="-i /root/key -o UserKnownHostsFile=/state/known_hosts" restore latest --target /tmp/restore --include /config/radarr`, and copy them out with `docker cp`.

This was tried on 2026-12-31: the archive unpacked, every database in it passed SQLite's integrity check, and a scratch Radarr started on the restored folder with its login, root folder, quality profile, custom formats, download clients and webhook in place.
