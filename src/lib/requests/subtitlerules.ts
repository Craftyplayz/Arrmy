// Which Bazarr language profile a title needs, and the words about its subtitles. No I/O.

export const MAX_OTHERS = 3
const FIELDS = ['language', 'hi', 'forced', 'audio_exclude', 'audio_only_include'] as const
export type Item = { id?: number } & Record<(typeof FIELDS)[number], string>
export type Profile = {
  profileId: number; name: string; cutoff: unknown; items: Item[]; profileType?: string
  mustContain?: unknown[]; mustNotContain?: unknown[]; originalFormat?: unknown; tag?: unknown
}
export type Subtitle = { code2: string; forced?: boolean }

const plain = (language: string): Item => ({ language, hi: 'False', forced: 'False', audio_exclude: 'False', audio_only_include: 'False' })
const signature = (items: Item[]) => items.map((i) => FIELDS.map((f) => i[f] ?? 'False').join()).sort().join(';')

/**
 * The profile for a title that has `currentId` and is asked for `code` too: English, what it had, and that.
 * An existing profile of exactly these items is reused; `create` is one still to be saved.
 */
export function chooseProfile(profiles: Profile[], currentId: number | null, code: string, nameOf: (code: string) => string): { refusal: string } | { profileId: number; create?: Profile } {
  const current = profiles.find((p) => p.profileId === currentId)
  if (current?.profileType === 'enhanced') return { refusal: 'This title has a special language profile in Bazarr, which only the Admin can change there.' }
  const items: Item[] = [...(current?.items ?? [])]
  for (const wanted of ['en', code]) if (!items.some((i) => i.language === wanted && i.forced !== 'True')) items.push(plain(wanted))
  if (current && items.length === current.items.length) return { profileId: current.profileId }

  const codes = [...new Set(items.map((i) => i.language))]
  if (codes.filter((c) => c !== 'en').length > MAX_OTHERS) {
    return { refusal: `A title gets English and at most ${MAX_OTHERS} other languages, and this one has that many.` }
  }
  // shortcut: a new profile drops the old one's cutoff and release-name filters, carry them over if the Admin comes to use them
  const same = profiles.find((p) => (p.profileType ?? 'basic') === 'basic' && p.cutoff == null && !p.mustContain?.length
    && !p.mustNotContain?.length && !p.originalFormat && !p.tag && signature(p.items) === signature(items))
  if (same) return { profileId: same.profileId }

  const profileId = Math.max(0, ...profiles.map((p) => p.profileId)) + 1
  const name = codes.map(nameOf).join(' + ')
  return {
    profileId,
    create: {
      profileId,
      name: profiles.some((p) => p.name === name) ? `${name} (${profileId})` : name,
      cutoff: null,
      items: items.map((i, n) => ({ ...i, id: n + 1 })),
      mustContain: [],
      mustNotContain: [],
      originalFormat: 0,
      tag: null,
    },
  }
}

/** "English, German"; of a show, how many of its episodes have each: "German (3 of 10 episodes)". */
export function haveWords(files: Subtitle[][], nameOf: (code: string) => string, show = false): string {
  const count = new Map<string, number>()
  for (const file of files) {
    for (const name of new Set(file.map((s) => nameOf(s.code2) + (s.forced ? ' (forced)' : '')))) count.set(name, (count.get(name) ?? 0) + 1)
  }
  return [...count].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, n]) => (show ? `${name} (${n} of ${files.length} episodes)` : name)).join(', ')
}
