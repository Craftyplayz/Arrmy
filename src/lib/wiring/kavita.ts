import { kavita as app, kavitaUsers } from '../apps/kavita.ts'
import { db } from '../db.ts'

// Kavita's library types and file groups (1 archive, 2 EPUB, 3 PDF). The metadata provider has to suit the type; it is
// required, and unused with matching off.
const LIBRARIES = [
  { name: 'Books', folder: '/data/media/books', type: 2, fileGroupTypes: [2, 3], metadataProvider: 2 },
  { name: 'Manga', folder: '/data/media/comics/manga', type: 0, fileGroupTypes: [1, 3], metadataProvider: 3 },
  { name: 'Comics', folder: '/data/media/comics/comics', type: 1, fileGroupTypes: [1, 3], metadataProvider: 4 },
]

/** Kavita gives a new library to admins only: the accounts Arrmy made there get it too. */
async function share(libraryId: number): Promise<void> {
  const made = db().prepare("SELECT app_user_id FROM shared_accounts WHERE app = 'kavita' AND state = 'made'").all().map((r) => String(r.app_user_id))
  if (made.length) await kavitaUsers.grant(made, libraryId)
}

/** The Admin account, and the libraries. Kavita's mounts are read-only. */
export async function kavita(): Promise<void> {
  await app.setUp()
  for (const { name, folder, ...kind } of LIBRARIES) {
    const exists = (libraries: Awaited<ReturnType<typeof app.libraries>>) => libraries.find((l) => l.name === name || l.folders.includes(folder))
    if (exists(await app.libraries())) continue
    await app.createLibrary({
      ...kind,
      id: 0,
      name,
      folders: [folder],
      folderWatchMode: 1, // automatic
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
    })
    const created = exists(await app.libraries())
    if (!created) throw new Error(`Kavita did not keep the ${name} library`)
    await app.scan(created.id)
    // shortcut: tried once. After a failure here the Admin ticks the library for them in Kavita.
    await share(created.id)
  }
}
