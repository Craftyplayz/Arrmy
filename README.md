# Arrmy

A self-hosted media request site for one Admin and their family. It is being rebuilt from nothing on the `rebuild` branch; the old build is under the tag `v1-final`. The brief is `REBUILD_PROMPT.md`, the plan is `ROADMAP.md`.

## Audiobookshelf's backup, and how to restore it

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

## The nightly backup, and how to restore one app from it

The `backup` container writes `arrmy-YYYY-MM-DD-HHMM.tar.gz` into `BACKUP_DIR` at 04:00 server time and whenever the stack starts, and keeps a week of them. Each archive holds every app's config folder, without caches and logs. The archives hold every app's keys, so only root can read them.

To put one app back, for example Radarr:

1. Stop that app's container in Portainer.
2. Move its current folder aside: `sudo mv $CONFIG_DIR/radarr $CONFIG_DIR/radarr.broken`.
3. Unpack only that app from the archive: `sudo tar -xzf $BACKUP_DIR/arrmy-<date>.tar.gz -C $CONFIG_DIR ./radarr`.
4. Start the container. Within 10 minutes Arrmy's Wiring sets back any setting that differs from what it expects.
5. When the app works, delete `radarr.broken`.

Audiobookshelf has its own, stricter steps above. Use those for Audiobookshelf.

This was tried on 2026-12-31: the archive unpacked, every database in it passed SQLite's integrity check, and a scratch Radarr started on the restored folder with its login, root folder, quality profile, custom formats, download clients and webhook in place.
