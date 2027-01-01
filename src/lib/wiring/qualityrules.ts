// The quality rules as Radarr and Sonarr custom formats and a quality profile, plus a model of how they rank.
//
// The trick: every wanted quality sits in ONE quality group. Both apps sort and upgrade by quality position
// before custom format score, so with one group only the score counts:
//   English audio 1000 > resolution 100..500 > x265 10
export type Media = 'movie' | 'tv'

export const PROFILE_NAME = 'Arrmy'
const GROUP_ID = 1000
const ENGLISH = 1 // Radarr's and Sonarr's language id
const ENGLISH_SCORE = 1000
const X265_SCORE = 10
/** A file at or above this is final: English at 1080p (or 1440p). */
export const CUTOFF_SCORE = ENGLISH_SCORE + 400
/** More than x265 is worth, so a codec alone never replaces a file. */
export const MIN_UPGRADE_SCORE = X265_SCORE + 1

// no cinema recordings, no disc images, no unknown
const UNWANTED = ['Unknown', 'WORKPRINT', 'CAM', 'TELESYNC', 'TELECINE', 'REGIONAL', 'DVDSCR', 'BR-DISK', 'Raw-HD']

type Spec = 'ResolutionSpecification' | 'ReleaseTitleSpecification' | 'LanguageSpecification'
export type Condition = { name: string; implementation: Spec; value: number | string; negate: boolean; required: boolean }
export type Format = { name: string; score: number; inFileName: boolean; conditions: Condition[] }

const condition = (name: string, implementation: Spec, value: number | string, required = false, negate = false): Condition =>
  ({ name, implementation, value, negate, required })
const format = (name: string, score: number, conditions: Condition[], inFileName = false): Format =>
  ({ name, score, conditions, inFileName })
const resolution = (...values: number[]) => values.map((v) => condition(`${v}p`, 'ResolutionSpecification', v))

const IS_1440P = '\\b1440p\\b'
/** Far below the profile's minimum of 0, so the app turns the release down whatever else it scores. */
const REFUSED_SCORE = -10000
// Bonus material on its own ("S03 BluRay Extras"), whose "Recon s03e02" shorts get imported as episodes. "S04 + Extras" and
// "with Extras" bring the episodes too. Never the first word: the show Extras.
const ONLY_EXTRAS = '(?<=.)(?<!(\\+|&|\\band|\\bwith|\\bplus|\\bincl(uding|\\.)?)[ ._-]*)\\b(extras|bonus[ ._-]features?|special[ ._-]features?|featurettes?)\\b(?![ ._-]*incl)'

// Cinema recordings that Radarr reads as something better, by the words their uploaders use and the betting sites stamped on them.
const CINEMA_RECORDING = '\\b(HQ[ ._-]?(HD)?[ ._-]?(Rip|Clean|Line|TC|TS|CAM)|(Clean|Line|Mic|Cam)[ ._-]?Aud(io)?|Pre[ ._-]?DVD(Rip)?|PDVD(Rip)?|New[ ._-]?Source|1XBET|4RABET|PariMatch|MelBet)\\b'

export function customFormats(media: Media): Format[] {
  const movie = media === 'movie'
  return [
    format('English', ENGLISH_SCORE, [condition('English', 'LanguageSpecification', ENGLISH, true)]),
    format('x265', X265_SCORE, [condition('x265', 'ReleaseTitleSpecification', '[xh][ ._-]?265|\\bHEVC(\\b|\\d)')]),
    // Neither app has a 1440p quality (both call it 1080p), so movies match the name. It is kept in the
    // file's name, so the file still scores as 1440p later.
    ...(movie ? [format('1440p', 500, [condition('1440p', 'ReleaseTitleSpecification', IS_1440P, true)], true)] : []),
    format('1080p', 400, [
      condition('1080p', 'ResolutionSpecification', 1080, true),
      ...(movie ? [condition('Not 1440p', 'ReleaseTitleSpecification', IS_1440P, true, true)] : []),
    ]),
    format('720p', movie ? 200 : 300, resolution(720)),
    format('480p', movie ? 100 : 200, resolution(360, 480, 540, 576)),
    format('2160p', movie ? 300 : 100, resolution(2160)),
    format('Only extras', REFUSED_SCORE, [condition('Only extras', 'ReleaseTitleSpecification', ONLY_EXTRAS)]),
    ...(movie ? [format('Cinema recording', REFUSED_SCORE, [condition('Cinema recording', 'ReleaseTitleSpecification', CINEMA_RECORDING)])] : []),
  ]
}

// ---- the model of the ranking

/** resolution is what the app's parser says (1440p is 1080); languages are the app's ids (1 = English). */
export type Release = { title: string; resolution: number; languages: number[] }

function satisfied(c: Condition, release: Release): boolean {
  const hit =
    c.implementation === 'ResolutionSpecification' ? release.resolution === c.value
    : c.implementation === 'LanguageSpecification' ? release.languages.includes(c.value as number)
    : new RegExp(c.value as string, 'i').test(release.title)
  return hit !== c.negate
}

// as in the apps: within each kind of condition, every required one holds and at least one holds
function matches(f: Format, release: Release): boolean {
  return [...new Set(f.conditions.map((c) => c.implementation))].every((kind) => {
    const results = f.conditions.filter((c) => c.implementation === kind).map((c) => ({ c, ok: satisfied(c, release) }))
    return results.some((r) => r.ok) && results.every((r) => r.ok || !r.c.required)
  })
}

export const score = (media: Media, release: Release): number =>
  customFormats(media).reduce((sum, f) => sum + (matches(f, release) ? f.score : 0), 0)

/** Whether candidate replaces the file already there. */
export function isUpgrade(media: Media, file: Release, candidate: Release): boolean {
  const current = score(media, file)
  return current < CUTOFF_SCORE && score(media, candidate) >= current + MIN_UPGRADE_SCORE
}

/** The release grabbed when there is no file yet. */
export const best = (media: Media, releases: Release[]): Release | undefined =>
  [...releases].sort((a, b) => score(media, b) - score(media, a))[0]

// ---- what is sent to the apps

export const formatBody = (f: Format) => ({
  name: f.name,
  includeCustomFormatWhenRenaming: f.inFileName,
  specifications: f.conditions.map(({ value, ...c }) => ({
    ...c,
    fields: [
      { name: 'value', value },
      ...(c.implementation === 'LanguageSpecification' ? [{ name: 'exceptLanguage', value: false }] : []),
    ],
  })),
})

export function formatKey(f: any): string {
  const specs = f.specifications.map((s: any) =>
    [s.name, s.implementation, s.negate, s.required, s.fields.find((x: any) => x.name === 'value')?.value])
  return JSON.stringify([f.includeCustomFormatWhenRenaming, specs.sort()])
}

const qualitiesOf = (items: any[]): any[] => items.flatMap((i) => (i.quality ? [i.quality] : qualitiesOf(i.items)))

/** schema is the app's /qualityprofile/schema; formats are all its custom formats (the app insists on all). */
export function profileBody(media: Media, schema: any, formats: { id: number; name: string }[]) {
  const all = qualitiesOf(schema.items)
  const item = (quality: any, allowed: boolean) => ({ quality, items: [], allowed })
  const scores = new Map(customFormats(media).map((f) => [f.name, f.score]))
  return {
    name: PROFILE_NAME,
    upgradeAllowed: true,
    cutoff: GROUP_ID,
    items: [
      ...all.filter((q) => UNWANTED.includes(q.name)).map((q) => item(q, false)),
      { id: GROUP_ID, name: PROFILE_NAME, allowed: true, items: all.filter((q) => !UNWANTED.includes(q.name)).map((q) => item(q, true)) },
    ],
    minFormatScore: 0,
    cutoffFormatScore: CUTOFF_SCORE,
    minUpgradeFormatScore: MIN_UPGRADE_SCORE,
    formatItems: formats.map((f) => ({ format: f.id, name: f.name, score: scores.get(f.name) ?? 0 })),
    // Radarr rejects releases not in the profile's language before any scoring: Any leaves it to the formats
    ...(media === 'movie' ? { language: { id: -1, name: 'Any' } } : {}),
  }
}

export function profileKey(p: any): string {
  return JSON.stringify([
    p.upgradeAllowed, p.cutoff, p.minFormatScore, p.cutoffFormatScore, p.minUpgradeFormatScore, p.language?.id ?? null,
    p.items.filter((i: any) => i.allowed).map((i: any) => [i.id ?? 0, qualitiesOf([i]).map((q) => q.id).sort(), [i, ...i.items].some((x: any) => x.minSize || x.maxSize)]),
    p.formatItems.filter((f: any) => f.score).map((f: any) => [f.format, f.score]).sort(),
  ])
}
