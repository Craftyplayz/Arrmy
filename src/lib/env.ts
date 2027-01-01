// The one place that reads environment variables. Getters, so `next build` works with nothing set.
// Compose passes unset variables as empty strings, so empty means unset.
const opt = (name: string) => process.env[name] || undefined
const or = (name: string, fallback: string) => process.env[name] || fallback

export const env = {
  // in the container the config folder is always /config; the dev PC (Windows) keeps it in ./config
  get ARRMY_DB() { return or('ARRMY_DB', process.platform === 'win32' ? './config/arrmy.db' : '/config/arrmy.db') },
  get ARRMY_VERSION() { return or('ARRMY_VERSION', 'dev') },
  /** The one folder on the media drive Arrmy writes to. The other apps must see it under the same path. */
  get UPLOADS_DIR() { return or('UPLOADS_DIR', '/data/uploads') },
  /** For one uploaded file. */
  get UPLOAD_MAX_GB() { return Number(or('UPLOAD_MAX_GB', '100')) || 100 },
  get SESSION_SECRET() { return opt('SESSION_SECRET') },
  get ADMIN_USERNAME() { return opt('ADMIN_USERNAME') },
  get ADMIN_PASSWORD() { return opt('ADMIN_PASSWORD') },
  get PUBLIC_DOMAIN() { return opt('PUBLIC_DOMAIN') },
  get RADARR_API_KEY() { return opt('RADARR_API_KEY') },
  get SONARR_API_KEY() { return opt('SONARR_API_KEY') },
  get LIDARR_API_KEY() { return opt('LIDARR_API_KEY') },
  get PROWLARR_API_KEY() { return opt('PROWLARR_API_KEY') },
  get BAZARR_API_KEY() { return opt('BAZARR_API_KEY') },
  get SABNZBD_API_KEY() { return opt('SABNZBD_API_KEY') },
  get GLUETUN_API_KEY() { return opt('GLUETUN_API_KEY') },
  get QBIT_PASSWORD() { return opt('QBIT_PASSWORD') },
  get OPENSUBTITLES_USERNAME() { return opt('OPENSUBTITLES_USERNAME') },
  get OPENSUBTITLES_PASSWORD() { return opt('OPENSUBTITLES_PASSWORD') },
  get TMDB_API_KEY() { return opt('TMDB_API_KEY') },
  get DISCORD_BOT_TOKEN() { return opt('DISCORD_BOT_TOKEN') },
  get DISCORD_PUBLIC_KEY() { return opt('DISCORD_PUBLIC_KEY') },
  get DISCORD_GUILD_ID() { return opt('DISCORD_GUILD_ID') },
  get DISCORD_ADMIN_ID() { return opt('DISCORD_ADMIN_ID') },
  get DISCORD_API() { return or('DISCORD_API', 'https://discord.com/api/v10') },
  get DOCTARR_TOKEN() { return opt('DOCTARR_TOKEN') },
  get RADARR_URL() { return or('RADARR_URL', 'http://radarr:7878') },
  get SONARR_URL() { return or('SONARR_URL', 'http://sonarr:8989') },
  get LIDARR_URL() { return or('LIDARR_URL', 'http://lidarr:8686') },
  get PROWLARR_URL() { return or('PROWLARR_URL', 'http://prowlarr:9696') },
  get BAZARR_URL() { return or('BAZARR_URL', 'http://bazarr:6767') },
  get SABNZBD_URL() { return or('SABNZBD_URL', 'http://sabnzbd:8080') },
  get LAZYLIBRARIAN_URL() { return or('LAZYLIBRARIAN_URL', 'http://lazylibrarian:5299') },
  get LAZYLIBRARIAN_API_KEY() { return opt('LAZYLIBRARIAN_API_KEY') },
  /** Mangarr lives in gluetun's network. */
  get MANGARR_URL() { return or('MANGARR_URL', 'http://gluetun:6996') },
  get MANGARR_API_KEY() { return opt('MANGARR_API_KEY') },
  get SUWAYOMI_PASSWORD() { return opt('SUWAYOMI_PASSWORD') },
  get KAPOWARR_URL() { return or('KAPOWARR_URL', 'http://kapowarr:5656') },
  get KAPOWARR_API_KEY() { return opt('KAPOWARR_API_KEY') },
  get COMICVINE_API_KEY() { return opt('COMICVINE_API_KEY') },
  get KAVITA_URL() { return or('KAVITA_URL', 'http://kavita:5000') },
  get ABB_HOST() { return or('ABB_HOST', 'audiobookbay.lu') },
  get LIBGEN_HOST() { return or('LIBGEN_HOST', 'libgen.la') },
  /** gluetun's HTTP proxy: the AudioBook Bay relay goes out through the VPN. */
  get ABB_PROXY() { return or('ABB_PROXY', 'http://gluetun:8888') },
  get QBIT_URL() { return or('QBIT_URL', 'http://gluetun:8080') },
  get GLUETUN_URL() { return or('GLUETUN_URL', 'http://gluetun:8000') },
  /** The container that files Editions into the audiobook library, which Arrmy cannot write to. */
  get FILER_URL() { return or('FILER_URL', 'http://filer:7999') },
  get PLEX_URL() { return or('PLEX_URL', 'http://plex:32400') },
  /** The Plex server owner's token. Without it Arrmy cannot see what Plex shows. */
  get PLEX_TOKEN() { return opt('PLEX_TOKEN')?.trim() || undefined },
  get PLEXTV_URL() { return or('PLEXTV_URL', 'https://plex.tv') },
  /** A Trakt API app's client id. Without it no Trakt watchlist can be linked. */
  get TRAKT_CLIENT_ID() { return opt('TRAKT_CLIENT_ID')?.trim() || undefined },
  get TRAKT_URL() { return or('TRAKT_URL', 'https://api.trakt.tv') },
  /** Both are sent secrets or name one: never passed in docker-compose, so they cannot be repointed. */
  get PLEX_DISCOVER_URL() { return or('PLEX_DISCOVER_URL', 'https://discover.provider.plex.tv') },
  get PLEX_RSS_URL() { return or('PLEX_RSS_URL', 'https://rss.plex.tv') },
  get TAUTULLI_URL() { return or('TAUTULLI_URL', 'http://tautulli:8181') },
  /** Without it no watch history is read. */
  get TAUTULLI_API_KEY() { return opt('TAUTULLI_API_KEY') },
  /** Keeps the download speeds of the last hours. Without an answer the Dashboard shows no speed graph. */
  get PROMETHEUS_URL() { return or('PROMETHEUS_URL', 'http://prometheus:9090') },
  /** The Reading Nook's public, read-only port: what a Kindle has read. Without it the Dashboard has no Kindle. */
  get READING_NOOK_URL() { return opt('READING_NOOK_URL')?.replace(/\/+$/, '') },
  get ABS_URL() { return or('ABS_URL', 'http://audiobookshelf:80') },
  /** An admin's API key. Without it Arrmy cannot tell which audiobooks exist, so none is downloaded. */
  get ABS_API_KEY() { return opt('ABS_API_KEY') },
  get OPENLIBRARY_URL() { return or('OPENLIBRARY_URL', 'https://openlibrary.org') },
  get FADEDPAGE_URL() { return or('FADEDPAGE_URL', 'https://www.fadedpage.com') },
  get GUTENBERG_URL() { return or('GUTENBERG_URL', 'https://www.gutenberg.org') },
  get MUSICBRAINZ_URL() { return or('MUSICBRAINZ_URL', 'https://musicbrainz.org') },
  /** Without it a whole series cannot be requested. */
  get HARDCOVER_TOKEN() { return opt('HARDCOVER_TOKEN') },
  get HARDCOVER_URL() { return or('HARDCOVER_URL', 'https://api.hardcover.app/v1/graphql') },
}
