# Run once while the image is built (Dockerfile). Never fails the build: a line that is not found is reported and left.
import json
import pathlib
import urllib.request

app = pathlib.Path('/app/lazylibrarian')


def swap(file, old, new):
    path = app / file
    text = path.read_text()
    if old not in text:
        print(f'::warning::NOT PATCHED: {file} has no line {old!r}')  # in the build's log only
        return
    path.write_text(text.replace(old, new))
    print(f'patched {file}: {old.strip()!r}')


swap('LazyLibrarian.py', 'starter.init_build_debug_header(online=True)', 'starter.init_build_debug_header(online=False)')
# "allow a bit of time for old task to exit if restarting": 2 s at every start. In Docker it starts no new task itself: s6 starts it
# again after the old one has gone, and in a new container there is no old task.
swap('lazylibrarian/startup.py', "restarting. Needs to free logfile and server port.\n            time.sleep(2)\n",
     "restarting. Needs to free logfile and server port.\n            time.sleep(0.3)\n")
# The language model takes 1 s to unpack at import, and is only used when a title's language is guessed: unpacked at the
# first guess instead. If only the second line matched, LANGID would have no languages set, so both or neither.
bookwork = (app / 'lazylibrarian/bookwork.py').read_text()
eager = "    LANGID = LanguageIdentifier.from_modelstring(_langid_model, norm_probs=True)\n"
setting = "    LANGID.set_languages(DEFAULT_LANGID_LANGUAGES)\n"
if eager in bookwork and setting in bookwork:
    swap('lazylibrarian/bookwork.py', eager, '''    import threading

    class _LazyLangid:
        _real = None
        _lock = threading.Lock()  # two first guesses at once would each make a model, and one would lose its languages

        def __getattr__(self, name):
            with _LazyLangid._lock:
                if _LazyLangid._real is None:
                    real = LanguageIdentifier.from_modelstring(_langid_model, norm_probs=True)
                    real.set_languages(DEFAULT_LANGID_LANGUAGES)
                    _LazyLangid._real = real
            return getattr(_LazyLangid._real, name)

    LANGID = _LazyLangid()
''')
    swap('lazylibrarian/bookwork.py', setting, '')
else:
    print('::warning::NOT PATCHED: bookwork.py loads its language model differently')
try:
    with urllib.request.urlopen('http://bootswatch.com/api/3.json', timeout=30) as answer:
        themes = [theme['name'].lower() for theme in json.load(answer)['themes']]
    if not themes:
        raise ValueError('an empty list')
    url = "        url = 'http://bootswatch.com/api/3.json'\n"
    swap('lazylibrarian/startup.py', url, f'        return {themes!r}  # asked once, when this image was built\n' + url)
except Exception as error:  # the site is down today: LazyLibrarian keeps asking it itself
    print(f'::warning::NOT PATCHED: the theme list could not be read ({error})')
