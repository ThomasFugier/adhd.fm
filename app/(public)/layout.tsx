import { readContent } from '../../lib/database'
import { fallbackAlbum, readRadioQueue } from '../../lib/radio-queue-files'
import { Station } from '../../components/station'
import { PageTransition } from '../../components/page-transition'

export const dynamic = 'force-dynamic'

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  // Capture the server's live clock once per request for hydration.
  // eslint-disable-next-line react-hooks/purity
  const initialTime = Date.now()
  const content = readContent()
  const { entries } = readRadioQueue(content)
  return <PageTransition>
    <Station content={content} entries={entries} fallback={fallbackAlbum()} initialTime={initialTime} sharedRadioEnabled={process.env.SPOTIFY_SHARED_RADIO === 'true'}>{children}</Station>
  </PageTransition>
}
