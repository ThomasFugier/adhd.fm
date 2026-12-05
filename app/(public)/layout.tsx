import { readContent } from '../../lib/database'
import { Station } from '../../components/station'
import { PageTransition } from '../../components/page-transition'

export const dynamic = 'force-dynamic'

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  // Capture the server's live clock once per request for hydration.
  // eslint-disable-next-line react-hooks/purity
  const initialTime = Date.now()
  const content = readContent()
  return <PageTransition>
    <Station content={content} initialTime={initialTime}>{children}</Station>
  </PageTransition>
}
