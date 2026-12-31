import { kavita as app } from '../apps/kavita.ts'

const BOOKS = '/data/media/books'

/** The Admin account, and one book library. Kavita's mount is read-only. */
export async function kavita(): Promise<void> {
  await app.setUp()
  const exists = (libraries: Awaited<ReturnType<typeof app.libraries>>) => libraries.find((l) => l.name === 'Books' || l.folders.includes(BOOKS))
  if (exists(await app.libraries())) return
  await app.createLibrary({
    id: 0,
    name: 'Books',
    type: 2, // Book
    folders: [BOOKS],
    folderWatchMode: 1, // automatic
    fileGroupTypes: [2, 3], // EPUB, PDF
    excludePatterns: [],
    includeInDashboard: true,
    includeInSearch: true,
    manageCollections: true,
    manageReadingLists: true,
    allowScrobbling: false,
    allowMetadataMatching: false,
    enableMetadata: true,
    removePrefixForSortName: false,
    inheritWebLinksFromFirstChapter: false,
    metadataProvider: 2, // Hardcover: required, and unused with matching off
  })
  const created = exists(await app.libraries())
  if (!created) throw new Error('Kavita did not keep the Books library')
  await app.scan(created.id)
}
