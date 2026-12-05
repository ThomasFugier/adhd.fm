import { notFound } from 'next/navigation'
import { PublicPage } from '../../../components/public-page'
import { GenerativeLab } from '../../../components/generative-lab'
import { RecentStream } from '../../../components/recent-stream'
import { readContent } from '../../../lib/database'
import { recentSpotifyEnabled } from '../../../lib/spotify-session'

export default async function Page({ params, searchParams }: { params: Promise<{ route?: string[] }>; searchParams: Promise<{ spotify?: string | string[] }> }) {
  const { route = [] } = await params
  const [section, slug] = route
  if (!section) return <PublicPage section="radio" />
  if (section === 'lab' && route.length === 1) return <GenerativeLab />
  if (section === 'recent' && route.length === 1) {
    const { spotify } = await searchParams
    return <RecentStream spotifyEnabled={recentSpotifyEnabled()} oauthResult={typeof spotify === 'string' ? spotify : undefined} />
  }
  if (route.length > 2 || (section !== 'press' && section !== 'magazine')) notFound()
  const articles = readContent().articles.filter(article => article.section === section).sort((a, b) => b.date.localeCompare(a.date))
  const article = slug ? articles.find(item => item.slug === slug) : undefined
  if (slug && !article) notFound()
  return <PublicPage section={section} articles={articles} article={article} />
}
