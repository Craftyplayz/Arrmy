# Run once while the image is built (Dockerfile). Never fails the build: a line that is not found is reported and left.
import json
import pathlib
import urllib.request

app = pathlib.Path('/app/lazylibrarian')


def swap(file, old, new):
    path = app / file
    text = path.read_text()
    if old not in text:
        print(f'NOT PATCHED: {file} has no line {old!r}')
        return
    path.write_text(text.replace(old, new))
    print(f'patched {file}: {old.strip()!r}')


swap('LazyLibrarian.py', 'starter.init_build_debug_header(online=True)', 'starter.init_build_debug_header(online=False)')
try:
    with urllib.request.urlopen('http://bootswatch.com/api/3.json', timeout=30) as answer:
        themes = [theme['name'].lower() for theme in json.load(answer)['themes']]
    url = "        url = 'http://bootswatch.com/api/3.json'\n"
    swap('lazylibrarian/startup.py', url, f'        return {themes!r}  # asked once, when this image was built\n' + url)
except Exception as error:  # the site is down today: LazyLibrarian keeps asking it itself
    print(f'NOT PATCHED: the theme list could not be read ({error})')
