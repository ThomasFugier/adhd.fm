'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import type { RadioLibrary } from '../../lib/radio-rotation'

const endpoint = '/api/spotify/radio-studio'
type Playlist = RadioLibrary['playlists'][number]
type Track = Playlist['tracks'][number]
type Catalog = { library: RadioLibrary; sha: string }
type Connection = { githubConfigured: boolean; githubConnected: boolean }
const blankTrack: Track = { title: '', artist: '', url: '', duration: '' }

export function RadioStudioEditor() {
  const [connection, setConnection] = useState<Connection | null>(null)
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [selectedId, setSelectedId] = useState('')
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
        const result = await response.json() as Connection & Partial<Catalog> & { error?: string }
        if (controller.signal.aborted) return
        if (!response.ok) {
          setConnection({ githubConfigured: true, githubConnected: false })
          setError(result.error ?? 'Could not load the radio library.')
          return
        }
        setConnection(result)
        if (result.library && result.sha) {
          setCatalog({ library: result.library, sha: result.sha })
          setSelectedId(result.library.live)
        }
        if (new URLSearchParams(location.search).get('error') === 'github-auth') {
          setError('GitHub sign-in did not finish. Try connecting again.')
        }
      } catch {
        if (!controller.signal.aborted) setError('Could not load Radio Studio. Try reloading this page.')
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
  }

  function trackChange(index: number, field: keyof Track, value: string) {
    editPlaylist(playlist => ({
      ...playlist,
      tracks: playlist.tracks.map((track, position) => position === index ? { ...track, [field]: value } : track),
    }))
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!catalog || !dirty || saving) return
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
      setStatus('Saved on GitHub. The live playlist will update after Vercel deploys.')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save your playlists.')
    } finally { setSaving(false) }
  }

  if (!connection) return error ? <p role="alert">{error}</p> : null
  const active = catalog?.library.playlists.find(playlist => playlist.id === selectedId)
  return <div className="studio">
    <header className="studio-header">
      <Link href="/">Back to radio</Link>
      <Link href="/recent">Spotify account</Link>
    </header>
    <main className="studio-main">
      <h1>Radio Studio</h1>
      {error && <p className="studio-feedback studio-error" role="alert">{error}</p>}
      {status && <p className="studio-feedback" role="status">{status}</p>}
      {!connection.githubConfigured
        ? <p className="studio-feedback">Configure the GitHub App to publish playlists.</p>
        : <form action={endpoint + '/github-connect'} method="get">
            <button type="submit" className={connection.githubConnected ? 'studio-secondary' : 'studio-primary'}>
              {connection.githubConnected ? 'Reconnect GitHub' : 'Connect GitHub'}
            </button>
          </form>}
      {catalog && active && <form onSubmit={save} className="studio-form studio-panel">
        <fieldset className="studio-form radio-studio-fields" disabled={saving}>
          <div className="studio-spread">
            <label>Playlist
              <select value={selectedId} onChange={event => setSelectedId(event.target.value)}>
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
          <div className="studio-blocks">
            {active.tracks.map((track, index) => <fieldset className="studio-block" key={index}>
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
            </fieldset>)}
          </div>
          <div className="studio-inline">
            <button type="button" className="studio-secondary" disabled={active.tracks.length >= 150}
              onClick={() => editPlaylist(playlist => ({ ...playlist, tracks: [...playlist.tracks, blankTrack] }))}>Add track</button>
            <button type="submit" className="studio-primary" disabled={!dirty}>{saving ? 'Saving…' : 'Save to GitHub'}</button>
          </div>
        </fieldset>
      </form>}
    </main>
  </div>
}
