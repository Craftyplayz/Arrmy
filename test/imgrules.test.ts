import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowed, fullSize, isPicture, pictureStore, sized } from '../src/lib/imgrules.ts'

test('only https addresses on the known art sites are fetched', () => {
  for (const ok of ['https://image.tmdb.org/t/p/w500/a.jpg', 'https://artworks.thetvdb.com/banners/x.jpg', 'https://ia800100.us.archive.org/1/items/x.jpg', 'https://archive.org/download/x/a.jpg', 'https://comicvine.gamespot.com/a/uploads/scale_medium/1/a.jpg', 'https://is1-ssl.mzstatic.com/image/a.jpg'])
    assert.ok(allowed(ok), ok)
  for (const bad of [
    '', null, 'nonsense', 'http://image.tmdb.org/a.jpg', 'https://image.tmdb.org:8443/a.jpg', 'https://user@image.tmdb.org/a.jpg',
    'https://image.tmdb.org.evil.example/a.jpg', 'https://evilarchive.org/a.jpg', 'https://web.archive.org/web/2020/http://x/a.jpg', 'https://a.b.us.archive.org/a.jpg', 'https://192.168.16.3/a.jpg', 'https://localhost/a.jpg',
    'https://radarr:7878/a.jpg', 'file:///etc/passwd', `https://image.tmdb.org/${'a'.repeat(2000)}`,
  ]) assert.equal(allowed(bad), null, String(bad))
})

test('a TMDB original is asked for at the width the page needs; other addresses are left alone', () => {
  assert.equal(sized('https://image.tmdb.org/t/p/original/a.jpg', 'poster'), 'https://image.tmdb.org/t/p/w500/a.jpg')
  assert.equal(sized('https://image.tmdb.org/t/p/original/a.jpg', 'backdrop'), 'https://image.tmdb.org/t/p/w1280/a.jpg')
  assert.equal(sized('https://image.tmdb.org/t/p/w185/a.jpg', 'face'), 'https://image.tmdb.org/t/p/w185/a.jpg')
  assert.equal(sized('https://artworks.thetvdb.com/original/a.jpg', 'poster'), 'https://artworks.thetvdb.com/original/a.jpg')
  for (const from of ['original', 'w500']) assert.equal(sized(`https://image.tmdb.org/t/p/${from}/a.jpg`, 'thumb'), 'https://image.tmdb.org/t/p/w185/a.jpg')
  assert.equal(sized('https://artworks.thetvdb.com/w500/a.jpg', 'thumb'), 'https://artworks.thetvdb.com/w500/a.jpg')
  assert.equal(sized('https://image.tmdb.org/t/p/w500/a.jpg', 'card'), 'https://image.tmdb.org/t/p/w342/a.jpg')
  // TheTVDB's small posters, and the way back for one that has none
  for (const path of ['posters/262131-1', 'v4/series/433637/posters/6ae35ebfc7ce8']) {
    const full = `https://artworks.thetvdb.com/banners/${path}.jpg`, small = `https://artworks.thetvdb.com/banners/${path}_t.jpg`
    assert.deepEqual([sized(full, 'card'), sized(full, 'thumb'), sized(small, 'card'), sized(full, 'poster'), fullSize(small), fullSize(full)], [small, small, small, full, full, null])
  }
  assert.equal(sized('https://artworks.thetvdb.com/banners/fanart/original/1.jpg', 'card'), 'https://artworks.thetvdb.com/banners/fanart/original/1.jpg')
  assert.equal(fullSize('https://image.tmdb.org/t/p/w342/a_t.jpg'), null)
})

test('only real picture types are passed on, never SVG or a web page', () => {
  for (const ok of ['image/jpeg', 'image/png', 'image/webp; charset=binary', 'IMAGE/AVIF']) assert.equal(isPicture(ok), true, ok)
  for (const bad of ['image/svg+xml', 'text/html', 'image/jpegx', '', null]) assert.equal(isPicture(bad), false, String(bad))
})

test('kept pictures: the least recently asked for goes first, and a large one is not kept', () => {
  const store = pictureStore(10, 6), of = (n: number) => new Uint8Array(n)
  store.set('a', 'image/png', of(4))
  store.set('b', 'image/png', of(4))
  store.set('big', 'image/png', of(7))
  assert.deepEqual([store.get('a')?.bytes.length, store.get('big')], [4, undefined])
  store.set('c', 'image/png', of(4)) // 12 bytes: b, which was not asked for again, goes
  assert.deepEqual(['a', 'b', 'c'].map((url) => Boolean(store.get(url))), [true, false, true])
})
