import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  best, CUTOFF_SCORE, customFormats, formatBody, formatKey, isUpgrade, MIN_UPGRADE_SCORE, profileBody, profileKey, score,
  type Media, type Release,
} from '../src/lib/wiring/qualityrules.ts'

const EN = 1
const FR = 2
// resolution as Radarr and Sonarr parse it: a 1440p name is 1080
const rel = (title: string, languages = [EN]): Release => ({
  title,
  languages,
  resolution: Number(/(2160|1080|720|576|480)p/.exec(title)?.[1] ?? (title.includes('1440p') ? 1080 : 0)),
})
const [p2160, p1440, p1080, p720, p480] = ['2160p', '1440p', '1080p', '720p', '480p'].map((r) => rel(`Film 2020 ${r} WEB-DL x264`))
const x265 = (r: Release) => ({ ...r, title: r.title.replace('x264', 'x265') })
const french = (r: Release) => ({ ...r, languages: [FR] })
const upgrade = (media: Media, file: Release, next: Release, expected: boolean) =>
  assert.equal(isUpgrade(media, file, next), expected, `${media}: has ${file.title} [${file.languages}], ${next.title} [${next.languages}] appears`)

function inOrder(media: Media, releases: Release[]) {
  for (let i = 1; i < releases.length; i++) assert.ok(score(media, releases[i - 1]!) > score(media, releases[i]!), releases[i]!.title)
}

test('movies: 1440p, 1080p, 4K, 720p, 480p', () => {
  inOrder('movie', [p1440!, p1080!, p2160!, p720!, p480!])
  assert.equal(best('movie', [p480!, p2160!, p1080!, p720!, p1440!]), p1440)
  assert.equal(best('movie', [p720!, p2160!]), p2160)
})

test('movies: what settled for less is replaced by 1440p or 1080p', () => {
  for (const settled of [p2160!, p720!, p480!]) for (const good of [p1080!, p1440!]) upgrade('movie', settled, good, true)
  upgrade('movie', p480!, p720!, true)
  upgrade('movie', p720!, p2160!, true)
  upgrade('movie', p2160!, p720!, false)
})

test('movies: 1080p and 1440p are final', () => {
  for (const file of [p1080!, p1440!]) {
    for (const next of [p2160!, p1440!, p1080!, x265(p1080!), x265(p1440!)]) upgrade('movie', file, next, false)
  }
})

test('TV: 1080p, 720p, 480p, 4K last; 1080p is final', () => {
  inOrder('tv', [p1080!, p720!, p480!, p2160!])
  for (const settled of [p720!, p480!, p2160!]) upgrade('tv', settled, p1080!, true)
  upgrade('tv', p2160!, p480!, true)
  upgrade('tv', p1080!, p2160!, false)
  upgrade('tv', p1080!, x265(p1080!), false)
  // a 1440p episode is a 1080p one to Sonarr
  upgrade('tv', p1440!, p1080!, false)
})

test('English beats any resolution; another language is taken only when there is nothing else', () => {
  for (const media of ['movie', 'tv'] as const) {
    assert.equal(best(media, [french(x265(p1080!))])?.title, x265(p1080!).title, 'only a French release: accepted')
    assert.ok(score(media, french(rel('Film 2020 DVDRip'))) >= 0, 'nothing matched still passes the minimum of 0')
    for (const english of [p480!, p720!, p2160!, p1080!, rel('Film 2020 DVDRip')]) {
      assert.equal(best(media, [french(x265(p1080!)), english]), english)
      upgrade(media, french(p1080!), english, true)
      upgrade(media, french(x265(p1080!)), english, true)
      upgrade(media, english, french(p1080!), false)
    }
  }
  upgrade('movie', french(x265(p1440!)), p720!, true)
  upgrade('movie', french(p720!), french(p1080!), true)
})

test('x265 wins at the same resolution only, and never causes a download by itself', () => {
  for (const media of ['movie', 'tv'] as const) {
    for (const r of [p2160!, p1080!, p720!, p480!]) {
      assert.equal(best(media, [r, x265(r)])?.title, x265(r).title)
      upgrade(media, r, x265(r), false)
    }
    inOrder(media, [p1080!, x265(p720!)])
    for (const name of ['x265', 'h265', 'H.265', 'HEVC']) assert.equal(score(media, rel(`Film 1080p ${name}`)), CUTOFF_SCORE + 10)
  }
  assert.ok(MIN_UPGRADE_SCORE > 10)
})

// the shape of /qualityprofile/schema: single qualities and groups
const q = (id: number, name: string) => ({ quality: { id, name }, items: [], allowed: false })
const schema = { items: [q(0, 'Unknown'), q(25, 'CAM'), q(2, 'DVD'), { id: 1000, name: 'WEB 1080p', items: [q(3, 'WEBDL-1080p'), q(15, 'WEBRip-1080p')] }, q(19, 'Bluray-2160p')] }

test('the profile: one group of every wanted quality, and Any language for Radarr only', () => {
  const formats = [{ id: 1, name: 'English' }, { id: 2, name: 'Theirs' }]
  const movie = profileBody('movie', schema, formats)
  const group = movie.items.at(-1) as any
  assert.deepEqual(group.items.map((i: any) => i.quality.id), [2, 3, 15, 19])
  assert.equal(movie.cutoff, group.id)
  assert.deepEqual(movie.items.slice(0, -1).map((i: any) => [i.quality.id, i.allowed]), [[0, false], [25, false]])
  assert.deepEqual(movie.formatItems.map((f) => f.score), [1000, 0])
  assert.equal(movie.language?.id, -1)
  assert.equal('language' in profileBody('tv', schema, formats), false)
  assert.equal(profileKey(movie), profileKey(structuredClone({ ...movie, id: 7 })))
  assert.notEqual(profileKey(movie), profileKey({ ...movie, cutoffFormatScore: 0 }))
})

test('format bodies compare equal to what the app sends back', () => {
  for (const f of customFormats('movie')) {
    const sent = formatBody(f)
    const back = { ...sent, id: 1, specifications: [...sent.specifications].reverse().map((s) => ({ ...s, implementationName: 'x' })) }
    assert.equal(formatKey(back), formatKey(sent))
  }
})

test('bonus material on its own scores below the minimum of 0; packs that bring the episodes too do not', () => {
  for (const title of [
    'Star Wars Rebels S03 1080p BluRay Extras x265 HEVC v2', 'Star.Wars.Rebels.S02.1080p.BluRay.Extras.x265.HEVC.v2',
    'Film 2020 Bonus Features 1080p BluRay x264', 'Film.2020.1080p.Featurettes.WEB-DL',
  ]) assert.ok(score('tv', rel(title)) < 0, title)
  for (const title of [
    'Star Wars Rebels (2014) Season 4 S04 + Extras (1080p BluRay x265 HEVC 10bit AC3 5.1 English) [QxR]',
    'Film 2020 1080p BluRay with Extras x264', 'Show S01 1080p BluRay & Extras', 'Show S01 1080p BluRay Extras Included',
    'Extras S01 1080p BluRay x264', 'Extras.S02E03.720p.HDTV.x264',
  ]) assert.ok(score('tv', rel(title)) > 0, title)
})

test('cinema recordings under a better name score below 0 for movies; ordinary names do not', () => {
  for (const title of [
    'Avengers Doomsday (2026) HQ HDRip  720p  x264  [Tam   Tel   Hin   Eng]  HQ Clean  1 8GB', 'Film 2026 1080p HDRip Line Audio x264',
    'Film.2026.1080p.WEBRip.1XBET', 'Film 2026 720p PreDVDRip x264', 'Film 2026 1080p HDRip New Source',
  ]) assert.ok(score('movie', rel(title)) < 0, title)
  for (const title of [
    'Avengers Doomsday 2026 1080p DCPRIP x264-DKS', 'Avengers Doomsday 2026 iNTERNAL 1080p 10bit HDRip 2CH x265 HEVC-ASP',
    'Avengers.Endgame.2019.1080p.BluRay.DDP5.1.x265.10bit-GalaxyRG265', 'Cam 2018 1080p NF WEB-DL DDP5.1 x264', 'The Thin Red Line 1998 1080p BluRay DTS x264',
  ]) assert.ok(score('movie', rel(title)) > 0, title)
})
