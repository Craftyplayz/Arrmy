# Arrmy

One website where the Admin's family signs in, requests media of every Media Type, and sees every Request and its status. The Stack behind it fills each Request and fixes itself.

## Language

### People

**Admin**:
The one account that runs the Stack and can do everything in Arrmy, including Remove. Created from environment variables on first start.
_Avoid_: owner, superuser

**Requester**:
A family member whose account the Admin created. Can search, request, add seasons to a requested show, file a Report, ask for subtitles in another language, and see every Request with its status and who asked. Cannot edit, remove or cancel anything, and sees no release names, logs or errors.
_Avoid_: friend, user, guest

### Media

**Media Type**:
A kind of media Arrmy can request: Movie, TV, Audiobook, Ebook, Music, Comic, Manga or Podcast.
_Avoid_: category, library

**Request**:
An ask for a known title to be added to the library: one movie, chosen seasons of a show, a book (or a whole series, or everything by an author), chosen albums, a comic or manga series, or a podcast subscription. No approval step, quotas or limits.
_Avoid_: order, ticket

**Remove**:
The Admin taking a Request away, with its files. For books only the Request goes: files, downloads and torrents stay. Requesters cannot.
_Avoid_: unrequest, delete request

**Available**:
A Request whose media is fully imported and can be watched, heard or read in a Media Server. A Request for a series or author is Available when every book of it that is out is. A show is Available without the specials (season 0) that a search did not find.
_Avoid_: done, complete, ready

**Edition**:
An audiobook read by a named narrator, chosen from those there are releases of. The same book can be requested once for each narrator. Found, downloaded and filed by Arrmy itself, beside any other Edition, since LazyLibrarian knows no narrators and keeps one audiobook per book.
_Avoid_: version, recording

**Request Log**:
Every step of a Request with its start, end and duration, from the search to the moment it shows in a Media Server. The Admin sees all of it; a Requester sees the status and steps only.
_Avoid_: history, timeline

**Magnet**:
A magnet link the Admin gives a Request himself. Its download fills that Request whatever the release is called, and Arrmy never swaps or deletes it.
_Avoid_: manual torrent, custom release

**Upload**:
A file the Admin sends to a Request, filed like a finished download.
_Avoid_: attachment, manual import

**Anime**:
A Movie or TV Show that is Japanese animation. Not a Media Type of its own: it is requested as a Movie or TV Show and filled by anime-specific Services.
_Avoid_: Anime as a Media Type

**Report**:
A Requester's notice that an Available title is faulty, made from fixed choices and an episode number. It opens a Problem.
_Avoid_: complaint, ticket, feedback

**Keep**:
A click on the Leaving soon page that makes an Available Movie or TV Show count as played now, so the Admin is not asked to remove it for another 180 days.
_Avoid_: pin, save, protect

### Stack

**Stack**:
Everything Arrmy runs on the Admin's server: Services, Supporting Services, the download client and Media Servers.
_Avoid_: setup, server, homelab

**Wiring**:
Connecting the parts of the Stack to each other (API keys, download client, indexers, root folders) so Requests can flow without manual setup.
_Avoid_: configuring, linking

**Supporting Service**:
An app in the Stack that nobody requests from but that helps Services work, such as Prowlarr, Recyclarr, Bazarr or FlareSolverr.
_Avoid_: helper, sidecar

**Service**:
A self-hosted app that fills Requests for one or more Media Types, such as Radarr, LazyLibrarian or TubeArchivist.
_Avoid_: app, instance, backend, integration

**Media Server**:
A self-hosted app where Requesters watch, read or listen to what was requested, such as Plex, Kavita or Audiobookshelf.
_Avoid_: player, reader, library app

### Problems

**Problem**:
Something Arrmy could not fix by itself: a Request that ran out of releases or retries, or a part of the Stack that is down. Every Problem goes to the Doctarr; the Admin hears of it only when the Doctarr gives up.
_Avoid_: issue, error, alert

**Missing**:
A title a Service is looking for that no indexer has a release for.
_Avoid_: not found, wanted

**Failed Download**:
A release the download client could not finish because it is dead, stalled or errored.
_Avoid_: stuck download

**Failed Import**:
A finished download that the Service could not add to the library.
_Avoid_: import error

**Stuck**:
A Request that is not moving, listed for the Admin with the reason in plain words. Arrmy is still retrying it; it is not yet a Problem.
_Avoid_: stalled, pending

**Doctarr**:
The agent, in its own container, that investigates and fixes each Problem by itself and reports to the Admin in one Discord thread only when it could not.
_Avoid_: doctor, bot, assistant
