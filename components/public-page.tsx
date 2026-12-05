'use client'

import { MotionLink as Link } from './page-transition'
import { ArrowLeft, ArrowUpRight, Headphones, Play, Radio, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties } from 'react'
import { stationName, type Article, type Block } from '../lib/content'
import { spectrumEdges, spotifyItem } from '../lib/playback'
import { broadcastTime, formatDuration } from '../lib/radio'
import { radioPlaylistUrl, type RadioLineup, type RadioTrack } from '../lib/radio-playlist'
import { identity, palettes } from '../lib/generative'
import { Artwork, useStation } from './station'
import { GraphicArtwork } from './graphic-artwork'
import { TowerMark } from './tower-mark'

const fullDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Europe/Paris' })
const timeOf = (time: number) => broadcastTime.format(time)
const meterBands = spectrumEdges.slice(1).map((_, index) => index)

export function PublicPage({ section, articles = [], article, oauthResult, browserRadio = false }: { section: 'radio' | 'press' | 'magazine'; articles?: Article[]; article?: Article; oauthResult?: string; browserRadio?: boolean }) {
  if (section === 'radio') return <RadioPage browserRadio={browserRadio} />
  if (article) return <ArticlePage key={article.slug} article={article} articles={articles} oauthResult={oauthResult} />
  return <EditorialIndex key={section} section={section} articles={articles} />
}

function RadioPage({ browserRadio }: { browserRadio: boolean }) {
  const { radioEmbedOpen, radioEmbedPlaylist, joiningEmbed, openRadioEmbed, playRadioTrack, radioTrack, startingRadio, radioError, playing, visualPlaying, readSpectrum, now, spotifyAccount, spotifyBrowser, enableSpotifyBrowser, joinRadio, playSpotifyHere } = useStation()
  const [selectionError, setSelectionError] = useState('')
  const [startingSelection, setStartingSelection] = useState(false)
  const meters = useRef<HTMLDivElement>(null)
  const sampleMotion = useCallback(() => {
    const levels = readSpectrum()
    const node = meters.current
    const hasSignal = levels?.some(level => level > 0.01)
    const signalState = hasSignal ? 'audio' : 'silent'
    if (node && node.dataset.signal !== signalState) node.dataset.signal = signalState
    if (!levels || !hasSignal) return
    if (node) {
      for (const index of meterBands) {
        node.style.setProperty(`--radio-band-${index}`, levels[index].toFixed(3))
      }
    }
    const bass = (levels[0] + levels[1] + levels[2]) / 3
    const signal = levels.reduce((sum, level) => sum + level, 0) / levels.length
    return bass * 0.7 + signal * 0.3
  }, [readSpectrum])
  const graphic = useMemo(() => ({
    ...identity('hors-onde-direct', 'oscillation'), palette: palettes[0], density: 0.7, complexity: 0.68, speed: 0.42,
  }), [])
  const listeningLive = browserRadio && Boolean(radioTrack && playing)
  const radioAvailable = spotifyAccount.recentEnabled
  const gettingReady = startingRadio || spotifyBrowser.status === 'connecting'
  const needsSpotifySetup = spotifyAccount.recentEnabled && !spotifyAccount.browserAuthorized

  const listeningError = selectionError || radioError || spotifyBrowser.error

  function join() {
    setSelectionError('')
    void joinRadio()
  }

  async function playUpcoming(track: RadioTrack) {
    setSelectionError('')
    if (!spotifyBrowser.deviceId) return enableSpotifyBrowser()
    setStartingSelection(true)
    try {
      const url = `https://open.spotify.com/track/${track.uri.slice('spotify:track:'.length)}`
      await playSpotifyHere([{ uri: track.uri, title: track.title, artist: track.artist ?? '', url }])
    } catch (error) {
      setSelectionError(error instanceof Error ? error.message : 'Spotify playback is unavailable.')
    } finally {
      setStartingSelection(false)
    }
  }

  useEffect(() => {
    if (browserRadio && spotifyAccount.browserAuthorized) enableSpotifyBrowser()
  }, [browserRadio, enableSpotifyBrowser, spotifyAccount.browserAuthorized])

  return <div className="radio-page page-wrap">
    <div key={visualPlaying ? 'signal' : 'idle'} ref={meters} className="radio-meters" data-active={visualPlaying} aria-hidden="true">
      {['left', 'right'].map(side => <div key={side} className={`radio-meter radio-meter-${side}`}>
        {meterBands.map(index => <span key={index} style={{ '--band-level': `var(--radio-band-${index}, 0)` } as CSSProperties} />)}
      </div>)}
    </div>
    <div className="radio-heading">
      <div><p className="section-label"><span className="label-mark" /> INDEPENDENT RADIO</p><h1>Radio<span>.</span></h1></div>
      <div className="radio-time"><span className="clock mono">{timeOf(now)} <span>PARIS</span></span></div>
    </div>
    <div className="radio-stage">
      <div className="on-air-bar"><span className="air-signal"><span className={!browserRadio || radioAvailable ? 'signal-dot' : 'signal-dot offline'} /> {!browserRadio ? 'RADIO PLAYLIST' : listeningLive ? 'ON AIR' : radioAvailable ? 'LIVE RADIO' : 'OFF AIR'}</span></div>
      <div className="stage-grid">
        <figure className="radio-art">
          <GraphicArtwork config={graphic} animated={visualPlaying} sampleMotion={sampleMotion} />
          {listeningLive && radioTrack?.art && <Artwork className="radio-cover-inset" src={radioTrack.art} alt="" />}
        </figure>
        <div className="stage-info">
          <div className="stage-song">
            {!browserRadio ? <>
              <RadioInvite type="button" disabled={joiningEmbed} onClick={openRadioEmbed} action={joiningEmbed ? 'Getting ready…' : radioEmbedPlaylist ? 'Go to player' : radioEmbedOpen ? 'Back to radio' : 'Listen to radio'} />
            </> : listeningLive && radioTrack ? <>
              <p className="section-label stage-label">NOW PLAYING</p>
              <h2>{radioTrack.title}</h2>
              <p className="stage-artist">{radioTrack.artist}</p>
              {radioTrack.album && <p className="stage-album">{radioTrack.album}</p>}
            </> : needsSpotifySetup ? <form action="/api/spotify/connect" method="get">
              <input type="hidden" name="mode" value="recent" />
              <input type="hidden" name="returnTo" value="/?player=browser" />
              <RadioInvite type="submit" action={spotifyAccount.connected ? 'Finish Spotify setup' : 'Connect Spotify'} />
              <p className="radio-connect-copy">{spotifyAccount.connected
                ? 'Reconnect to allow playback in this tab.'
                : 'Connect your Spotify Premium account to listen in this tab.'}</p>
            </form> : radioAvailable
              ? <RadioInvite type="button" disabled={gettingReady} onClick={join} action={gettingReady ? 'Getting ready…' : 'Listen to radio'} />
              : <h2>No live broadcast</h2>}
            {browserRadio && listeningError && <p className="radio-listening-error" role="status">{listeningError}</p>}
          </div>
          {(!browserRadio || spotifyAccount.browserAuthorized) && <UpcomingRadio
            disabled={browserRadio && (startingSelection || spotifyBrowser.status === 'connecting')}
            onPlay={browserRadio ? playUpcoming : playRadioTrack}
          />}
          {listeningLive && <div className="stage-controls">
            <div className="stage-actions"><span className="player-live-status"><span className="signal-dot" />Listening live</span></div>
          </div>}
        </div>
      </div>
      <div className="show-strip">
        <div className="show-names"><a href={radioPlaylistUrl}>ADHD.FM on Spotify <ArrowUpRight size={13} /></a></div>
        <TowerMark className="show-icon" />
      </div>
    </div>
  </div>
}

function RadioInvite({ action, ...button }: ComponentProps<'button'> & { action: string }) {
  return <h2 className="stage-invite-heading">
    <button className="stage-invite" {...button}>
      <span>ADHD.FM is live!</span>
      <span className="stage-invite-action"><Radio size={16} aria-hidden="true" />{action}</span>
    </button>
  </h2>
}

function UpcomingRadio({ disabled, onPlay }: { disabled: boolean; onPlay: (track: RadioTrack) => void }) {
  const [lineup, setLineup] = useState<RadioLineup['upcoming']>([])
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let timer: number
    let loading = false
    async function refresh() {
      if (loading) return
      loading = true
      window.clearTimeout(timer)
      try {
        const response = await fetch('/api/spotify/radio-lineup', { signal: controller.signal })
        if (!response.ok) throw new Error('Lineup unavailable')
        const { upcoming, refreshInMs } = await response.json() as RadioLineup
        if (controller.signal.aborted) return
        setLineup(upcoming)
        setUnavailable(false)
        timer = window.setTimeout(refresh, Math.max(100, refreshInMs))
      } catch {
        if (controller.signal.aborted) return
        setUnavailable(true)
        timer = window.setTimeout(refresh, 15_000)
      } finally {
        loading = false
      }
    }
    function refreshWhenVisible() {
      if (!document.hidden) void refresh()
    }
    void refresh()
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [])

  return <section className="radio-upcoming" aria-labelledby="radio-up-next">
    <h3 id="radio-up-next" className="section-label">Up next</h3>
    {unavailable ? <p className="radio-listening-error">Lineup temporarily unavailable.</p>
      : lineup.length ? <ol>{lineup.map(track => <li key={track.start}>
          <button type="button" disabled={disabled} onClick={() => onPlay(track)} aria-label={`Play ${track.title} (scheduled for ${timeOf(track.start)} Paris time)`}>
            <span className="radio-upcoming-time mono">{timeOf(track.start)}</span>
            <strong>{track.title}</strong>
            <Play size={14} fill="currentColor" aria-hidden="true" />
          </button>
        </li>)}</ol>
      : <p className="radio-listening-error">Loading lineup…</p>}
  </section>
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
  const { mode, spotifyAccount, spotifyBrowser, enableSpotifyBrowser, playSpotifyHere } = useStation()
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState('')
  const url = `https://open.spotify.com/track/${id}`
  const playing = mode === 'SPOTIFY' && spotifyBrowser.state?.url === url && !spotifyBrowser.state.paused
  const ready = Boolean(spotifyBrowser.deviceId)

  async function play() {
    setError('')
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
      : playing ? <span className="section-label">Playing in ADHD.FM</span>
      : <button type="button" className="outline-button article-spotify-play" disabled={starting || spotifyBrowser.status === 'connecting'} onClick={play}
          aria-label={starting ? `Starting ${title}` : spotifyBrowser.status === 'connecting' ? 'Preparing the ADHD.FM player' : !ready ? 'Enable the ADHD.FM player' : `Play ${title}`}>
          <Play size={16} fill="currentColor" />
          {starting || spotifyBrowser.status === 'connecting' ? 'Starting…' : !ready ? 'Enable player' : 'Play track'}
        </button>}
    {(error || spotifyBrowser.error) && <p className="article-spotify-message" role="status">{error || spotifyBrowser.error}</p>}
  </section>
}
