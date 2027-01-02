# LazyLibrarian with Calibre already in it, for ebook-convert (the mobi and azw3 books it turns into epub).
# The linuxserver add-on (DOCKER_MODS: linuxserver/mods:universal-calibre) did this in every new container: it asked lscr.io
# for its version, installed its packages and unpacked Calibre, 30 to 100 s of each start of the stack.
# Built weekly from the newest LazyLibrarian and the newest add-on by .github/workflows/lazylibrarian.yml.
FROM lscr.io/linuxserver/lazylibrarian:latest
# Calibre as the add-on carries it. Not the add-on's start scripts: they test for libraries by symlink, find one "missing"
# and install packages again at every start
COPY --from=linuxserver/mods:universal-calibre /calibre.txz /CALIBRE_RELEASE /
# the packages and steps of the add-on's scripts; the last command fails the build if a library is missing
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends xz-utils libgl1 libglx-mesa0 libxdamage1 libegl1 libxkbcommon0 libnss3 libopengl0 libxcomposite1 libxkbfile1 libxrandr2 libxtst6 \
  && mkdir -p /app/calibre && tar xf /calibre.txz -C /app/calibre && /app/calibre/calibre_postinstall && rm /calibre.txz \
  && apt-get clean && rm -rf /var/lib/apt/lists/* \
  && ebook-convert --version
# Two things LazyLibrarian asks other sites at every start, which took 1 to 6 s of it (and up to 30 s when a site hangs):
# its TLS version from howsmyssl.com, only to print it, and the list of themes from bootswatch.com, asked here once
# instead. A LazyLibrarian that words either line differently is left as it is and says so in the build's log.
COPY patch.py /tmp/patch.py
# the last command fails the build if a patched file is no longer Python
RUN python3 /tmp/patch.py && rm /tmp/patch.py \
  && python3 -m py_compile /app/lazylibrarian/LazyLibrarian.py /app/lazylibrarian/lazylibrarian/startup.py /app/lazylibrarian/lazylibrarian/bookwork.py
# LazyLibrarian's own code compiled once here: it belongs to root, so the app compiled it again at every start, about 5 s.
# A layer of its own: the one above is 450 MB and stays the same one while LazyLibrarian's image does.
RUN python3 -m compileall -q /app/lazylibrarian || true
