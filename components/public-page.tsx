'use client'

import { MotionLink as Link } from './page-transition'
import { ArrowLeft, ArrowUpRight, CalendarDays, Headphones, Pause, Play, Radio, Search, X } from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { stationName, type Article, type Block } from '../lib/content'
import { spotifyItem } from '../lib/playback'
import { broadcastTime, formatDuration } from '../lib/radio'
import { scheduledSpotifySource } from '../lib/radio-queue'
import { identity, palettes } from '../lib/generative'
import { Artwork, useStation } from './station'
import { GraphicArtwork } from './graphic-artwork'
import { TowerMark } from './tower-mark'

const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Europe/Paris' })
const timeOf = (time: number) => broadcastTime.format(time)
const autoJoinKey = 'adhd-fm:auto-join'

function readAutoJoin() {
  try { return window.localStorage.getItem(autoJoinKey) === '1' } catch { return false }
}

function subscribeToAutoJoin(update: () => void) {
  window.addEventListener('storage', update)
  return () => window.removeEventListener('storage', update)
}

function rememberAutoJoin(enabled: boolean) {
  try {
    window.localStorage.setItem(autoJoinKey, enabled ? '1' : '0')
    window.dispatchEvent(new Event('storage'))
  } catch { /* Playback is still available when browser storage is blocked. */ }
}

export function PublicPage({ section, articles = [], article, oauthResult }: { section: 'radio' | 'press' | 'magazine'; articles?: Article[]; article?: Article; oauthResult?: string }) {
  if (section === 'radio') return <RadioPage />
  if (article) return <ArticlePage key={article.slug} article={article} articles={articles} oauthResult={oauthResult} />
  return <EditorialIndex key={section} section={section} articles={articles} />
}

function RadioPage() {
  const { radio, playing, mode, returnLive, content, now, spotifyAccount, spotifyBrowser, enableSpotifyBrowser, joinScheduledListening } = useStation()
  const [tab, setTab] = useState<'next' | 'last' | 'program'>('next')
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState('')
  const autoJoin = useSyncExternalStore(subscribeToAutoJoin, readAutoJoin, () => false)
  const attemptedJoin = useRef(false)
  const schedule = useRef<HTMLDialogElement>(null)
  const live = Boolean(radio?.current.track.audioUrl)
  const scheduled = !live && Boolean(spotifyAccount.recentEnabled && radio && scheduledSpotifySource(radio.current))
  const current = live || scheduled ? radio?.current : undefined
  const showId = current?.show.id
  const graphic = useMemo(() => {
    if (!showId || showId === 'fallback') {
      return { ...identity('hors-onde-direct', 'oscillation'), palette: palettes.find(palette => palette.id === 'lime') ?? palettes[0], density: 0.7, complexity: 0.68, speed: 0.42 }
    }
    return identity(`hors-onde-direct/${showId}`)
  }, [showId])
  const listeningLive = playing && mode === 'RADIO'
  const hasSource = (entry: NonNullable<typeof radio>['current']) => entry.track.audioUrl || (spotifyAccount.recentEnabled && scheduledSpotifySource(entry))
  const next = radio?.next.filter(hasSource) ?? []
  const entries = tab === 'last' ? radio?.last.filter(hasSource) ?? [] : next
  const shows = (current ? [current, ...next] : next).filter((entry, index, list) => index === 0 || entry.show.id !== list[index - 1].show.id)

  async function join() {
    attemptedJoin.current = true
    setJoinError('')
    setJoining(true)
    try { await joinScheduledListening() }
    catch (error) { setJoinError(error instanceof Error ? error.message : 'Unable to join listening in this tab.') }
    finally { setJoining(false) }
  }

  const autoJoinSchedule = useEffectEvent(join)
  useEffect(() => {
    if (scheduled && spotifyAccount.browserAuthorized) enableSpotifyBrowser()
  }, [enableSpotifyBrowser, scheduled, spotifyAccount.browserAuthorized])
  useEffect(() => {
    if (scheduled && spotifyAccount.browserAuthorized && autoJoin && !attemptedJoin.current && !playing && mode === 'RADIO' && spotifyBrowser.deviceId) {
      void autoJoinSchedule()
    }
  }, [autoJoin, mode, playing, scheduled, spotifyAccount.browserAuthorized, spotifyBrowser.deviceId])

  return <div className="radio-page page-wrap">
    <div className="radio-heading">
      <div><p className="section-label"><span className="label-mark" /> INDEPENDENT RADIO</p><h1>Radio<span>.</span></h1></div>
      <div className="radio-time"><span className="clock mono">{timeOf(now)} <span>PARIS</span></span><button type="button" aria-haspopup="dialog" onClick={() => schedule.current?.showModal()}><CalendarDays size={14} />Schedule</button></div>
    </div>
    <div className="radio-stage">
      <div className="on-air-bar"><span className="air-signal"><span className={current ? 'signal-dot' : 'signal-dot offline'} /> {live ? 'ON AIR' : scheduled ? 'SCHEDULED LISTENING' : 'OFF AIR'}</span>{next[0] && <span className="air-upcoming"><span className="mono">UP NEXT</span> {next[0].track.title}</span>}</div>
      <div className="stage-grid">
        <figure className="radio-art">
          <GraphicArtwork config={graphic} />
          {current && <Artwork className="radio-cover-inset" src={current.track.art} alt={current.show.id === 'fallback' ? `${stationName} artwork for the AC/DC backup` : `Cover art for ${current.track.album}`} />}
        </figure>
        <div className="stage-info">
          <div className="stage-song">
            <p className="section-label stage-label">{live ? 'NOW PLAYING' : scheduled ? 'ON THE SCHEDULE' : 'LIVE RADIO'}</p>
            <h2>{current?.track.title ?? 'No live broadcast'}</h2>
            <p className="stage-artist">{current?.track.artist ?? stationName}</p>
            {current && <p className="stage-album">{current.track.album}<span> · </span>{current.track.label ?? current.track.genre}</p>}
          </div>
          <div className="stage-controls">
            {current && <div className="stage-progress"><progress value={radio?.position ?? 0} max={current.track.duration} aria-label={live ? 'On-air track progress' : 'Scheduled track position'} /><div className="mono"><time>{formatDuration(radio?.position ?? 0)}</time><time>{formatDuration(current.track.duration)}</time></div></div>}
            <div className="stage-actions">
              {live && (listeningLive
                ? <span className="player-live-status"><span className="signal-dot" />Listening live</span>
                : <button type="button" className="solid-button listen-button" onClick={returnLive}><Radio size={17} />Listen live</button>)}
              {scheduled && (!spotifyAccount.browserAuthorized
                ? <form action="/api/spotify/connect" method="get">
                    <input type="hidden" name="mode" value="recent" />
                    <input type="hidden" name="returnTo" value="/" />
                    <button className="solid-button listen-button" type="submit">{spotifyAccount.connected ? 'Finish Spotify setup' : 'Connect Spotify'}</button>
                  </form>
                : <>
                  <button className="solid-button listen-button" type="button" disabled={joining || spotifyBrowser.status === 'connecting'} onClick={() => {
                    if (!spotifyBrowser.deviceId) return enableSpotifyBrowser()
                    rememberAutoJoin(true)
                    void join()
                  }}><Headphones size={17} />{joining ? 'Joining…' : spotifyBrowser.status === 'connecting' ? 'Preparing player…' : !spotifyBrowser.deviceId ? 'Enable player' : mode === 'SPOTIFY' && playing ? 'Rejoin schedule' : autoJoin ? 'Join listening' : 'Join & remember'}</button>
                  {autoJoin && <button className="recent-radio-link auto-join" type="button" onClick={() => rememberAutoJoin(false)}>Turn off auto-join</button>}
                </>)}
              {spotifyAccount.recentEnabled && <Link href="/recent" className={current ? 'recent-radio-link' : 'solid-button listen-button'}>{!current && <Headphones size={17} />} Play your Spotify music</Link>}
            </div>
            {scheduled && (joinError || spotifyBrowser.error) && <p className="schedule-listening-error" role="status">{joinError || spotifyBrowser.error}</p>}
          </div>
        </div>
      </div>
      <div className="show-strip">
        <div className="show-names"><span className="mono show-label">{current ? 'CURRENT SHOW' : 'RADIO SCHEDULE'}</span><strong>{current?.show.title ?? 'Upcoming shows'}</strong>{current && <span className="show-host">with {current.show.host}</span>}</div>
        {current && <p>{current.show.description}</p>}
        <TowerMark className="show-icon" />
      </div>
    </div>
    <dialog ref={schedule} className="station-modal radio-schedule" aria-labelledby="radio-schedule-heading">
      <header className="schedule-heading">
        <h2 id="radio-schedule-heading">Radio schedule</h2>
        <form method="dialog"><button type="submit" className="icon-button" aria-label="Close schedule"><X size={20} /></button></form>
      </header>
      <div className="antenna-tabs">
        <button type="button" aria-pressed={tab === 'next'} onClick={() => setTab('next')}>Up next</button>
        <button type="button" aria-pressed={tab === 'last'} onClick={() => setTab('last')}>History</button>
        <button type="button" aria-pressed={tab === 'program'} onClick={() => setTab('program')}>Shows</button>
      </div>
      <div className="schedule" key={tab} tabIndex={0} role="region" aria-label="Schedule entries">
        {tab === 'program'
          ? (shows.length ? shows.map(item => <div className="broadcast-row" key={item.start}><time>{item === current ? 'On air' : timeOf(item.start)}</time><div><strong>{item.show.title}</strong><span>{item.show.description}</span></div><span className="row-show">{item.show.host}</span></div>) : content.shows.map(show => <div className="broadcast-row" key={show.id}><div /><div><strong>{show.title}</strong><span>{show.description}</span></div><span className="row-show">{show.host}</span></div>))
          : entries.length ? entries.map((item, index) => <div className="broadcast-row" key={item.start}><time>{timeOf(item.start)}</time><div className="row-track"><Artwork src={item.track.art} /><div><strong>{item.track.title}</strong><span>{item.track.artist}</span></div></div><span className="row-show">{tab === 'next' && index === 0 ? 'Next track' : item.show.title}</span></div>) : <p className="empty-caption">{tab === 'last' ? 'No recent broadcasts.' : 'No upcoming broadcasts.'}</p>}
      </div>
    </dialog>
  </div>
}

function EditorialIndex({ section, articles }: { section: Article['section']; articles: Article[] }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const magazine = section === 'magazine'
  const categories = Array.from(new Set(articles.map(item => item.category)))
  const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('en-GB')
  const search = normalize(query.trim())
  const filtered = articles.filter(item => (!category || category === item.category) && normalize([item.title, item.description, item.author, item.category, ...item.tags].join(' ')).includes(search))
  return <div className={`page-wrap editorial-page ${magazine ? 'magazine-page' : 'press-page'}`}>
    <header className="editorial-heading"><div><p className="section-label"><span className="label-mark" /> {magazine ? 'GUIDED LISTENING' : 'MUSIC AND CULTURE'}</p><h1>{magazine ? 'Magazine' : 'Press'}<span>.</span></h1></div><p>{magazine ? 'Go inside the records, track by track.' : 'Features, interviews and perspectives from independent music scenes.'}</p></header>
    <div className="editorial-filters"><label className="search-field"><Search size={18} /><input type="search" placeholder="Search articles" aria-label="Search articles" value={query} onChange={event => setQuery(event.target.value)} /></label><label className="filter-field"><span className="sr-only">Category</span><select value={category} onChange={event => setCategory(event.target.value)}><option value="">All categories</option>{categories.map(item => <option key={item}>{item}</option>)}</select></label></div>
    <div className="features">{filtered.map((item, index) => <ArticleCard key={item.slug} article={item} featured={index === 0} />)}</div>
    {!filtered.length && <p className="empty-caption">No articles found.</p>}
  </div>
}

function ArticleCard({ article, featured = false }: { article: Article; featured?: boolean }) {
  return <Link href={`/${article.section}/${article.slug}`} className={`story-card ${featured ? 'story-feature' : ''}`}>
    <div className={`story-image ${article.section === 'magazine' ? 'generated-cover' : ''}`}>
      {article.section === 'magazine' && <MagazineArtwork slug={article.slug} />}
      <Artwork src={article.art} />
    </div>
    <div className="story-copy"><p className="section-label">{article.category}</p><h2>{article.title}</h2><p>{article.description}</p><p className="story-byline">{article.author} <span>·</span> <time dateTime={article.date}>{fullDate.format(new Date(article.date))}</time></p><ArrowUpRight className="story-arrow" aria-hidden="true" size={22} /></div>
  </Link>
}

function MagazineArtwork({ slug, animated = false }: { slug: string; animated?: boolean }) {
  const graphic = useMemo(() => identity(`hors-onde-magazine/${slug}`, slug === 'courants-contraires' ? 'orbit' : undefined), [slug])
  return <GraphicArtwork config={graphic} animated={animated} />
}

function ArticlePage({ article, articles, oauthResult }: { article: Article; articles: Article[]; oauthResult?: string }) {
  const { spotifyAccount, enableSpotifyBrowser } = useStation()
  const hasSpotifyTracks = article.blocks.some(block => block.type === 'embed' && spotifyItem(block.url)?.kind === 'track')
  useEffect(() => {
    if (hasSpotifyTracks && spotifyAccount.browserAuthorized) enableSpotifyBrowser()
  }, [enableSpotifyBrowser, hasSpotifyTracks, spotifyAccount.browserAuthorized])

  const title = article.section === 'press' ? 'Press' : 'Magazine'
  const related = articles.filter(item => item.slug !== article.slug).sort((a, b) => b.tags.filter(tag => article.tags.includes(tag)).length - a.tags.filter(tag => article.tags.includes(tag)).length).slice(0, 3)
  return <article className={`page-wrap article-page ${article.section}-page`}>
    <Link className="text-back" href={`/${article.section}`}><ArrowLeft size={17} /> {title}</Link>
    <header className="article-heading"><p className="section-label"><span className="label-mark" />{article.category}</p><h1>{article.title}</h1><p className="article-dek">{article.description}</p><p className="story-byline">{article.author} · <time dateTime={article.date}>{fullDate.format(new Date(article.date))}</time></p></header>
    <figure className={`article-cover ${article.section === 'magazine' ? 'generated-cover' : ''}`}>
      {article.section === 'magazine' && <MagazineArtwork slug={article.slug} animated />}
      <Artwork src={article.art} />
    </figure>
    <div className="article-body">
      {hasSpotifyTracks && (oauthResult === 'refused' || oauthResult === 'error') && <p role="status">Spotify connection was interrupted. Try connecting again from either track.</p>}
      {article.blocks.map((block, index) => <ArticleBlock key={index} block={block} context={article.title} articlePath={`/${article.section}/${article.slug}`} />)}
      {article.tags.length > 0 && <ul className="tags" aria-label="Tags">{article.tags.map(tag => <li key={tag}>{tag}</li>)}</ul>}
      <p className="article-demo">Demo content from {stationName}.</p>
    </div>
    {related.length > 0 && <section className="related"><h2>Further reading</h2><div className="features">{related.map(item => <ArticleCard key={item.slug} article={item} />)}</div></section>}
  </article>
}

function ArticleBlock({ block, context, articlePath }: { block: Block; context: string; articlePath: string }) {
  const { content, playSelection } = useStation()
  const { type, text, title, url, images, trackIds, seconds } = block
  const tracks = (trackIds ?? []).flatMap(id => content.tracks.find(track => track.id === id) ?? [])
  const first = tracks[0]
  const playable = tracks.filter(track => track.audioUrl)
  if (type === 'text') return <p>{text}</p>
  if (type === 'heading') return <h2>{title || text}</h2>
  if (type === 'quote') return <blockquote><p>{text}</p>{title && <cite>{title}</cite>}</blockquote>
  if (type === 'divider') return <hr />
  if (type === 'image') return <figure className="body-photo"><Artwork src={url ?? ''} alt={title ?? ''} />{text && <figcaption>{text}</figcaption>}</figure>
  if (type === 'gallery') return <figure className="article-gallery">{images?.map((image, index) => <Artwork key={index} src={image} alt={title ?? ''} />)}{title && <figcaption>{title}</figcaption>}</figure>
  if (type === 'video' && url) return <figure className="body-photo"><video src={url} controls preload="none" aria-label={title ?? 'Video'}><track kind="captions" /></video>{title && <figcaption>{title}</figcaption>}</figure>
  if (type === 'link' && url) return <p><a href={url}>{title || text || url} <ArrowUpRight size={14} /></a></p>
  if (type === 'artist') return <aside className="analysis"><p className="section-label">ARTIST</p><h2>{title || first?.artist}</h2>{text && <p>{text}</p>}</aside>
  if (type === 'embed') {
    const spotify = spotifyItem(url)
    if (spotify?.kind === 'track') {
      return <ArticleSpotifyTrack id={spotify.id} title={title || 'Spotify track'} artist={text || ''} articlePath={articlePath} />
    }
    return <aside className="analysis">{title && <h2>{title}</h2>}<p>Audio unavailable</p></aside>
  }
  if (type === 'analysis' || type === 'timestamp') {
    const listeningPoint = type === 'timestamp'
    return <aside className="analysis">
      <p className="section-label">{listeningPoint ? 'LISTENING POINT' : 'ANALYSIS'}</p><h2>{title}</h2>{text && <p>{text}</p>}
      {first?.audioUrl
        ? <button className="outline-button" type="button" onClick={() => playSelection([first], 'EDITORIAL', context, seconds)}><Headphones size={17} /> {listeningPoint ? `Listen at ${formatDuration(seconds ?? 0)}` : `Listen to ${first.title}`}</button>
        : (listeningPoint || Boolean(trackIds?.length || url)) && <p>Audio unavailable</p>}
    </aside>
  }
  if (type !== 'album' && type !== 'playlist' && type !== 'track') return null
  if (!first) return <p>Audio unavailable</p>
  const mode = type === 'album' ? 'ALBUM' : type === 'playlist' ? 'PLAYLIST' : 'TRACK'
  const label = mode === 'ALBUM' ? 'ALBUM' : mode === 'PLAYLIST' ? 'PLAYLIST' : 'TRACK'
  const playLabel = playable.length < tracks.length ? 'Play available tracks' : mode === 'PLAYLIST' ? 'Play selection' : `Play ${label.toLowerCase()}`
  return <div className="listening-block">
    <Artwork src={first.art} />
    <div><p className="section-label">{label}</p><strong>{title || (mode === 'ALBUM' ? first.album : first.title)}</strong><p>{mode === 'PLAYLIST' ? `${tracks.length} tracks` : first.artist}</p></div>
    {playable.length ? <button className="player-play" type="button" aria-label={playLabel} onClick={() => playSelection(playable, mode, title || context)}><Play size={19} fill="currentColor" /></button> : <span className="section-label">Audio unavailable</span>}
  </div>
}

function ArticleSpotifyTrack({ id, title, artist, articlePath }: { id: string; title: string; artist: string; articlePath: string }) {
  const { spotifyAccount, spotifyBrowser, enableSpotifyBrowser, playSpotifyHere, toggleSpotify } = useStation()
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const url = `https://open.spotify.com/track/${id}`
  const selected = spotifyBrowser.state?.url === url
  const playing = selected && !spotifyBrowser.state?.paused
  const ready = Boolean(spotifyBrowser.deviceId)

  async function play() {
    setError('')
    if (selected) return toggleSpotify()
    if (!ready) return enableSpotifyBrowser()
    setStarting(true)
    try {
      await playSpotifyHere([{ uri: `spotify:track:${id}`, url, title, artist }])
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Spotify playback is unavailable.')
    } finally {
      setStarting(false)
    }
  }

  return <section className="listening-block article-spotify-track" aria-label={title}>
    <div>
      <strong>{title}</strong>
      {artist && <p>{artist}</p>}
      <a className="section-label" href={url}>Track details on Spotify <ArrowUpRight size={12} /></a>
    </div>
    {!spotifyAccount.checked ? <span className="section-label">Checking Spotify…</span>
      : !spotifyAccount.recentEnabled ? <span className="section-label">Spotify unavailable</span>
      : !spotifyAccount.browserAuthorized ? <form action="/api/spotify/connect" method="get">
          <input type="hidden" name="mode" value="recent" />
          <input type="hidden" name="returnTo" value={articlePath} />
          <button type="submit" className="outline-button">{spotifyAccount.connected ? 'Finish Spotify setup' : 'Connect Spotify'}</button>
        </form>
      : <button type="button" className="outline-button article-spotify-play" disabled={starting || spotifyBrowser.status === 'connecting'} onClick={play}
          aria-label={starting ? `Starting ${title}` : spotifyBrowser.status === 'connecting' ? 'Preparing the ADHD.FM player' : !ready ? 'Enable the ADHD.FM player' : `${playing ? 'Pause' : 'Play'} ${title}`}>
          {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          {starting || spotifyBrowser.status === 'connecting' ? 'Starting…' : !ready ? 'Enable player' : playing ? 'Pause' : 'Play here'}
        </button>}
    {(error || spotifyBrowser.error) && <p className="article-spotify-message" role="status">{error || spotifyBrowser.error}</p>}
  </section>
}
