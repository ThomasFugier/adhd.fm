import 'server-only'
import { revalidateTag, unstable_cache } from 'next/cache'
import { initialRadioLibrary, readRadioLibrary, tracksForLivePlaylist, type RadioLibrary } from './radio-rotation'
import { readPrivateBlob, writePrivateBlob } from './server-blob'

const filename = 'radio/playlists.json'
const tag = 'adhd-fm-live-playlist'

export async function readRadioCatalog() {
  const saved = await readPrivateBlob(filename)
  return saved
    ? { library: readRadioLibrary(JSON.parse(new TextDecoder().decode(saved.body))), revision: saved.revision }
    : { library: initialRadioLibrary, revision: null }
}

export const readLivePlaylist = unstable_cache(async () => tracksForLivePlaylist((await readRadioCatalog()).library),
  [tag], { tags: [tag], revalidate: 600 })

export async function saveRadioCatalog(revision: string | null, library: RadioLibrary) {
  const updated = await writePrivateBlob(filename, JSON.stringify(library, null, 2) + '\n', revision ?? undefined)
  revalidateTag(tag, { expire: 0 })
  return { revision: updated, library }
}
