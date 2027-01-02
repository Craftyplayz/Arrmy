# LazyLibrarian with Calibre already in it, for ebook-convert (the mobi and azw3 books it turns into epub).
# The linuxserver add-on (DOCKER_MODS: linuxserver/mods:universal-calibre) did this in every new container: it asked lscr.io
# for its version, installed its packages and unpacked Calibre, 30 to 100 s of each start of the stack.
# Built weekly from the newest LazyLibrarian and the newest add-on by .github/workflows/lazylibrarian.yml.
FROM lscr.io/linuxserver/lazylibrarian:latest
# the add-on's own files: /calibre.txz, /CALIBRE_RELEASE and two start scripts, which find their work done and do nothing
COPY --from=linuxserver/mods:universal-calibre / /
# the packages and steps of the add-on's scripts; the last command fails the build if a library is missing
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends xz-utils libgl1 libglx-mesa0 libxdamage1 libegl1 libxkbcommon0 libnss3 libopengl0 libxcomposite1 libxkbfile1 libxrandr2 libxtst6 \
  && mkdir -p /app/calibre && tar xf /calibre.txz -C /app/calibre && /app/calibre/calibre_postinstall && rm /calibre.txz \
  && apt-get clean && rm -rf /var/lib/apt/lists/* \
  && ebook-convert --version
