import { unstable_cache } from 'next/cache'
import { cache } from 'react'
import { readContent, readStudioContent, withStudioDatabase } from './database'
import { blobStorageEnabled } from './server-blob'

export const publicContentTag = 'adhd-fm-public-content'

const readStoredContent = unstable_cache(
  () => withStudioDatabase(readStudioContent),
  [publicContentTag],
  { tags: [publicContentTag], revalidate: 600 },
)

export const readPublishedContent = cache(async () => {
  if (!blobStorageEnabled()) return readContent()
  const content = await readStoredContent().catch(() => {
    console.error('Could not load published editorial content from storage.')
    return readStudioContent()
  })
  const now = new Date().toISOString()
  return {
    ...content,
    articles: content.articles.filter(article => article.status !== 'draft' && (!article.publishAt || article.publishAt <= now)),
  }
})
