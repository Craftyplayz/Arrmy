// What LazyLibrarian must be told, shared by init.mjs (the first config.ini) and the Wiring (which keeps it so).
// Names and sections are those of lazylibrarian/configdefs.py. Yes and no are 1 and 0.
import { createHmac } from 'node:crypto'

/** Arrmy's relay (src/lib/abb) to AudioBook Bay and LibGen through the VPN, reachable only inside the stack. */
export const ABB_RELAY_PORT = 3001
const relayToken = (sessionSecret, site) => createHmac('sha256', sessionSecret).update(site).digest('base64url')
export const abbToken = (sessionSecret) => relayToken(sessionSecret, 'audiobookbay')
export const libgenToken = (sessionSecret) => relayToken(sessionSecret, 'libgen')

/** LibGen, LazyLibrarian's first direct source, searched and downloaded through the relay: the home connection cannot reach it. */
export const libgenProvider = (sessionSecret) => ({
  NAME: 'GEN_0', DISPNAME: 'LibGen', ENABLED: 'True', HOST: `http://arrmy:${ABB_RELAY_PORT}/libgen/${libgenToken(sessionSecret)}`, SEARCH: 'index.php',
})

export const llSettings = (qbitPassword, sessionSecret) => ({
  General: {
    ebook_dir: '/data/media/books',
    audio_dir: '/data/media/audiobooks', // the folder Audiobookshelf watches
    download_dir: '/data/torrents/books',
    destination_copy: '1', // the download is never moved or removed: torrents keep seeding
    // copied, not hard-linked: a hard link shares its content with the torrent's file, and a later torrent with the same
    // folder and file names would make qBittorrent rewrite it, changing the copy in Audiobookshelf's library
    audio_hardlink: '0',
    // nothing already in the library folders is renamed, and no .opf files are written beside books
    imp_rename: '0',
    imp_ebookopf: '0',
    imp_autoadd: '',
    imp_autoadd_bookonly: '1', // despite its name, this is what stops an .opf being written beside every book
    blocklist_timer: '60', // seconds a source is skipped after an error; the default is an hour
    // Kavita reads no mobi or azw3, so Preprocess turns them into epub before filing. epub comes first: one_format keeps it.
    // No pdf: a device is only sent an epub, and a refused pdf leaves the search open for an epub or a free site's.
    ebook_type: 'epub, azw3, mobi',
    // an ebook search with nothing in its category falls back to a search in every category, where an audio release
    // can match the title (a Pirate Bay "Tape Play"). A single word matches a whole word of the title, a phrase anywhere.
    reject_words: 'audiobook, audiobooks, audio, mp3, m4b, m4a, flac, aac, unabridged, abridged, narrated, read by, tape play, cassette, radio play, radio drama, audio drama, full cast, dramatised, dramatized',
  },
  // Calibre's ebook-convert, built into the image (lazylibrarian/Dockerfile), makes an epub of a mobi or azw3 in
  // LazyLibrarian's copy of the download (destination_copy) and deletes the other formats there; the torrent is untouched.
  // shortcut: a failed conversion files the azw3 anyway, and the book shows as a not-shown Problem; fix by hand if it happens.
  Preprocess: { ebook_wanted_formats: 'epub', delete_other_formats: '1' },
  API: { book_api: 'OpenLibrary', ol_api: '1' },
  LibraryScan: { del_secondary: '0' },
  // 0: no check for a newer LazyLibrarian, which held every start up for 3 to 5 s asking GitLab. It cannot update itself in a
  // container anyway: the image is built weekly from the newest one.
  SearchScan: { versioncheck_interval: '0' },
  PostProcess: {
    // one file per ebook: <Author>/<Title>.epub
    // shortcut: LazyLibrarian overwrites a file of the same author and title; Book Requests must skip books already there
    ebook_dest_folder: '$Author',
    ebook_dest_file: '$Title',
    // braces drop the series folder for a book without a series
    audiobook_dest_folder: '$Author/{$SerName/}$Title',
    audiobook_dest_file: '', // any value makes it rename the audio files in the book's folder after an import
    del_completed: '0',
    one_format: '1', // of a download with epub and mobi files of one book: only the first kind in ebook_type (epub) is kept
  },
  Postprocess: { del_downloadfailed: '0' }, // LazyLibrarian spells this section with a small p
  TORRENT: { tor_downloader_qbittorrent: '1', keep_seeding: '1' },
  QBITTORRENT: { qbittorrent_host: 'gluetun', qbittorrent_port: '8080', qbittorrent_user: 'admin', qbittorrent_pass: qbitPassword, qbittorrent_label: 'books' },
  Magazines: { reject_minaudio: '50' }, // MB: smaller "audiobooks" are ebooks posted as audiobooks
  ABB: { abb: '1', abb_host: `http://arrmy:${ABB_RELAY_PORT}/abb/${abbToken(sessionSecret)}` },
})
