'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import { maxTracksPerPlaylist } from '../../lib/radio-playlist'
import type { RadioLibrary } from '../../lib/radio-rotation'
import { ThemeSwitch } from '../../components/theme-switch'

const endpoint = '/api/spotify/radio-studio'
type Playlist = RadioLibrary['playlists'][number]
type Track = Playlist['tracks'][number]
type Catalog = { library: RadioLibrary; revision: string | null }
type ImportedCatalog = Catalog & { added: number; skipped: number; duplicates?: number; playlistId: string }
const tracksPerPage = 30
const blankTrack: Track = { title: '', artist: '', url: '', duration: '' }

export function RadioStudioEditor() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [trackPage, setTrackPage] = useState(0)
  const [playlistLink, setPlaylistLink] = useState('')
  const [importing, setImporting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(endpoint + '/library', { signal: controller.signal })
        if (response.status === 404) {
          window.location.replace('/recent')
          return
        }
        const result = await response.json() as Catalog & { error?: string }
        if (controller.signal.aborted) return
        if (!response.ok) throw new Error(result.error ?? 'Could not load the radio library.')
        setCatalog(result)
        setSelectedId(result.library.live)
        const params = new URLSearchParams(location.search)
        const requestedPlaylist = params.get('playlist')
        if (requestedPlaylist && /^[a-zA-Z0-9]{22}$/.test(requestedPlaylist)) {
          setPlaylistLink(`https://open.spotify.com/playlist/${requestedPlaylist}`)
          if (params.get('spotify') === 'connected') setStatus('Spotify access granted. Click Import into Master Playlist to finish.')
        }
      } catch (problem) {
        if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : 'Could not load Radio Studio.')
      }
    }
    void load()
    return () => controller.abort()
  }, [])

  function edit(update: (library: RadioLibrary) => RadioLibrary) {
    setCatalog(previous => previous && { ...previous, library: update(previous.library) })
    setDirty(true)
    setError('')
    setStatus('')
  }

  function editPlaylist(update: (playlist: Playlist) => Playlist) {
    edit(library => ({ ...library, playlists: library.playlists.map(playlist => playlist.id === selectedId ? update(playlist) : playlist) }))
  }

  function addPlaylist() {
    const id = crypto.randomUUID()
    edit(library => ({ ...library, playlists: [...library.playlists, { id, name: 'New playlist', tracks: [] }] }))
    setSelectedId(id)
    setTrackPage(0)
  }

  function trackChange(index: number, field: keyof Track, value: string) {
    editPlaylist(playlist => ({
      ...playlist,
      tracks: playlist.tracks.map((track, position) => position === index ? { ...track, [field]: value } : track),
    }))
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!catalog || !dirty || saving || importing) return
    setSaving(true)
    setError('')
    setStatus('')
    try {
      const response = await fetch(endpoint + '/library', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(catalog),
      })
      if (response.status === 404) {
        window.location.replace('/recent')
        return
      }
      const result = await response.json() as Catalog & { error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Could not save your playlists.')
      setCatalog(result)
      setDirty(false)
      setStatus('Playlists saved. The live selection updates at the next track change.')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save your playlists.')
    } finally { setSaving(false) }
  }

  async function importPlaylist(event: FormEvent) {
    event.preventDefault()
    if (!catalog || dirty || saving || importing) return
    setError('')
    setStatus('')
    const playlist = /^https:\/\/open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?playlist\/([a-zA-Z0-9]{22})(?:[?#].*)?$/.exec(playlistLink.trim())?.[1]
    if (!playlist) {
      setError('Paste the Spotify link to a playlist you own or can edit.')
      return
    }
    setImporting(true)
    try {
      const response = await fetch(endpoint + '/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlist }),
      })
      const result = await response.json() as ImportedCatalog & { error?: string; authorizationRequired?: boolean }
      if (result.authorizationRequired) {
        window.location.assign(new URL(endpoint + '/authorize-import?playlist=' + encodeURIComponent(playlist), window.location.origin))
        return
      }
      if (!response.ok) throw new Error(result.error ?? 'Could not import the Spotify playlist.')
      setCatalog({ library: result.library, revision: result.revision })
      setSelectedId(result.playlistId)
      setTrackPage(0)
      setPlaylistLink('')
      const notes = []
      if (result.duplicates) notes.push(`${result.duplicates} duplicate entries skipped.`)
      if (result.skipped) notes.push(`${result.skipped} unavailable or unsupported.`)
      setStatus([`${result.added} ${result.added === 1 ? 'track' : 'tracks'} added to Master Playlist.`, ...notes].join(' '))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not import the Spotify playlist.')
    } finally { setImporting(false) }
  }

  if (!catalog && !error) return null
  const active = catalog?.library.playlists.find(playlist => playlist.id === selectedId)
  const trackCount = active?.tracks.length ?? 0
  const lastPage = Math.max(0, Math.ceil(trackCount / tracksPerPage) - 1)
  const page = Math.min(trackPage, lastPage)
  const firstTrack = page * tracksPerPage
  return <div className="studio">
    <header className="studio-header">
      <Link href="/">Back to radio</Link>
      <div className="masthead-actions">
        <Link href="/recent">Spotify account</Link>
        <ThemeSwitch />
      </div>
    </header>
    <main className="studio-main">
      <h1>Radio Studio</h1>
      {error && <p className="studio-feedback studio-error" role="alert">{error}</p>}
      {status && <p className="studio-feedback" role="status">{status}</p>}
      {catalog && <form onSubmit={importPlaylist} className="studio-form studio-panel">
        <h2>Import Spotify playlist</h2>
        <label>Spotify playlist link
          <input type="url" required value={playlistLink} onChange={event => setPlaylistLink(event.target.value)} />
        </label>
        {dirty && <p>Save your changes before importing another playlist.</p>}
        <button type="submit" className="studio-primary" disabled={dirty || importing || saving}>
          {importing ? 'Importing…' : 'Import into Master Playlist'}
        </button>
      </form>}
      {catalog && active && <form onSubmit={save} className="studio-form studio-panel">
        <fieldset className="studio-form radio-studio-fields" disabled={saving || importing}>
          <div className="studio-spread">
            <label>Playlist
              <select value={selectedId} onChange={event => { setSelectedId(event.target.value); setTrackPage(0) }}>
                {catalog.library.playlists.map(playlist => <option value={playlist.id} key={playlist.id}>
                  {playlist.name}{playlist.id === catalog.library.live ? ' · Selected for live' : ''}
                </option>)}
              </select>
            </label>
            <button type="button" className="studio-secondary" onClick={addPlaylist} disabled={catalog.library.playlists.length >= 30}>New playlist</button>
          </div>
          <label>Playlist name<input value={active.name} maxLength={100} required onChange={event => editPlaylist(playlist => ({ ...playlist, name: event.target.value }))} /></label>
          <div className="studio-inline">
            {active.id === catalog.library.live
              ? <strong>Selected for live</strong>
              : <button type="button" className="studio-secondary" disabled={!active.tracks.length}
                  onClick={() => edit(library => ({ ...library, live: active.id }))}>Set live</button>}
          </div>
          {lastPage > 0 && <div className="studio-inline">
            <button type="button" className="studio-secondary" disabled={page === 0} onClick={() => setTrackPage(page - 1)}>Previous tracks</button>
            <p>{firstTrack + 1}–{Math.min(firstTrack + tracksPerPage, trackCount)} of {trackCount} tracks</p>
            <button type="button" className="studio-secondary" disabled={page === lastPage} onClick={() => setTrackPage(page + 1)}>Next tracks</button>
          </div>}
          <div className="studio-blocks">
            {active.tracks.slice(firstTrack, firstTrack + tracksPerPage).map((track, position) => {
              const index = firstTrack + position
              return <fieldset className="studio-block" key={index}>
                <legend>{track.title || 'New track'}</legend>
                <div className="studio-fields">
                  <label>Track title<input value={track.title} maxLength={200} required onChange={event => trackChange(index, 'title', event.target.value)} /></label>
                  <label>Artist<input value={track.artist} maxLength={200} required onChange={event => trackChange(index, 'artist', event.target.value)} /></label>
                  <label>Spotify song link<input value={track.url} type="url" maxLength={512} required onChange={event => trackChange(index, 'url', event.target.value)} /></label>
                  <label>Duration<input value={track.duration} placeholder="3:08" required onChange={event => trackChange(index, 'duration', event.target.value)} /></label>
                </div>
                <button type="button" className="studio-secondary studio-danger" onClick={() => editPlaylist(playlist => ({
                  ...playlist, tracks: playlist.tracks.filter((_, position) => position !== index),
                }))}>Remove track</button>
              </fieldset>
            })}
          </div>
          <div className="studio-inline">
            <button type="button" className="studio-secondary" disabled={trackCount >= maxTracksPerPlaylist}
              onClick={() => {
                editPlaylist(playlist => ({ ...playlist, tracks: [...playlist.tracks, blankTrack] }))
                setTrackPage(Math.floor(trackCount / tracksPerPage))
              }}>Add track</button>
            <button type="submit" className="studio-primary" disabled={!dirty}>{saving ? 'Saving…' : 'Save playlists'}</button>
          </div>
        </fieldset>
      </form>}
    </main>
  </div>
}
