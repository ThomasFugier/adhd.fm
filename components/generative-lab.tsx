'use client'

import { Download, Pause, Play, Shuffle, Trash2 } from 'lucide-react'
import { type CSSProperties, type FormEvent, useState, useSyncExternalStore } from 'react'
import { z } from 'zod'
import { drawArtwork, families, identity, palettes, type Family, type GraphicConfig } from '../lib/generative'
import { GraphicArtwork } from './graphic-artwork'
import './generative-lab.css'

const formats = {
  paysage: { width: 1600, height: 900, label: 'Landscape · 16:9' },
  carre: { width: 1200, height: 1200, label: 'Square · 1:1' },
  affiche: { width: 1080, height: 1350, label: 'Poster · 4:5' },
  vertical: { width: 1080, height: 1920, label: 'Portrait · 9:16' },
}

type Format = keyof typeof formats

const familyNames: Record<Family, string> = {
  oscillation: 'Oscillation',
  dispersion: 'Dispersion',
  distortion: 'Distortion',
  orbit: 'Orbit',
  interference: 'Interference',
  expansion: 'Expansion',
  flow: 'Flow',
}

const colorNames = { background: 'Background', foreground: 'Ink', secondary: 'Accent' }
const color = z.string().regex(/^#[\da-f]{6}$/i)
const presetSchema = z.object({
  name: z.string().trim().min(1).max(64),
  format: z.enum(['paysage', 'carre', 'affiche', 'vertical']),
  config: z.object({
    seed: z.string().max(128),
    family: z.enum(families),
    palette: z.object({ background: color, foreground: color, secondary: color }),
    density: z.number().min(0).max(1),
    complexity: z.number().min(0).max(1),
    speed: z.number().min(0).max(2),
  }),
})

type Preset = z.infer<typeof presetSchema>

const storageKey = 'hors-onde.graphic-presets'
const storageEvent = 'hors-onde:graphic-presets'

function subscribePresets(update: () => void) {
  window.addEventListener('storage', update)
  window.addEventListener(storageEvent, update)
  return () => {
    window.removeEventListener('storage', update)
    window.removeEventListener(storageEvent, update)
  }
}

function getStoredPresets() {
  try { return window.localStorage.getItem(storageKey) ?? '' }
  catch { return '' }
}

function readPresets(stored: string): Preset[] {
  try {
    const raw: unknown = JSON.parse(stored)
    if (!Array.isArray(raw)) return []
    return raw.flatMap(record => {
      const parsed = presetSchema.safeParse(record)
      return parsed.success ? [parsed.data] : []
    })
  } catch { return [] }
}

function writePresets(presets: Preset[]) {
  window.localStorage.setItem(storageKey, JSON.stringify(presets))
  window.dispatchEvent(new Event(storageEvent))
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function GenerativeLab() {
  const [config, setConfig] = useState(() => identity('adhd.fm', 'interference'))
  const [format, setFormat] = useState<Format>('paysage')
  const [animated, setAnimated] = useState(true)
  const [presetName, setPresetName] = useState('')
  const [message, setMessage] = useState('')
  const stored = useSyncExternalStore(subscribePresets, getStoredPresets, () => '')
  const presets = readPresets(stored)
  const { width, height, label } = formats[format]
  const colorKeys = Object.keys(colorNames) as (keyof GraphicConfig['palette'])[]
  const currentPalette = palettes.find(palette => colorKeys.every(key => palette[key].toLowerCase() === config.palette[key].toLowerCase()))

  function update<K extends keyof GraphicConfig>(key: K, value: GraphicConfig[K]) {
    setConfig(previous => ({ ...previous, [key]: value }))
  }

  function savePreset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = presetName.trim()
    if (!name) return
    try {
      const updated = presets.filter(preset => preset.name !== name)
      writePresets([...updated, { name, config, format }])
      setPresetName('')
      setMessage(`Preset "${name}" saved.`)
    } catch { setMessage('Local storage is unavailable.') }
  }

  function removePreset(name: string) {
    try {
      writePresets(presets.filter(preset => preset.name !== name))
      setMessage(`Preset "${name}" deleted.`)
    } catch { setMessage('Local storage is unavailable.') }
  }

  function exportFile(kind: 'json' | 'png') {
    const seed = config.seed.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '')
    const filename = `adhd-fm-${config.family}-${seed || 'composition'}.${kind}`
    if (kind === 'json') {
      download(new Blob([JSON.stringify({ version: 1, format, width, height, config }, null, 2) + '\n'], { type: 'application/json' }), filename)
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) { setMessage('This browser does not support PNG export.'); return }
    drawArtwork(context, width, height, config, 0)
    canvas.toBlob(blob => {
      if (blob) download(blob, filename)
      else setMessage('This browser could not export the PNG.')
    }, 'image/png')
  }

  return <section className="lab-page page-wrap">
    <header className="lab-heading">
      <h1>Generative Lab.</h1>
      <p>Create artwork for the station.</p>
    </header>
    <div className="lab-grid">
      <figure className="lab-figure">
        <div className="lab-stage">
          <div className="lab-frame" style={{
            '--lab-ratio': width / height,
            '--lab-frame-width': `${Math.min(100, width / height * 65)}vh`,
            backgroundColor: config.palette.background,
          } as CSSProperties}>
            <GraphicArtwork className="lab-art" config={config} animated={animated} />
          </div>
        </div>
        <figcaption className="lab-caption">
          <span>{familyNames[config.family]} <span aria-hidden="true">/</span> {width} × {height}</span>
          <button type="button" className="lab-motion" onClick={() => setAnimated(!animated)}>
            {animated ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
            {animated ? 'Pause animation' : 'Play animation'}
          </button>
        </figcaption>
      </figure>

      <div className="lab-controls">
        <fieldset className="lab-group">
          <legend>Composition</legend>
          <label className="lab-field">Graphic family
            <select value={config.family} onChange={event => update('family', event.target.value as Family)}>
              {families.map(family => <option key={family} value={family}>{familyNames[family]}</option>)}
            </select>
          </label>
          <label className="lab-field" htmlFor="lab-seed">Seed</label>
          <div className="lab-seed">
            <input id="lab-seed" value={config.seed} maxLength={128} onChange={event => update('seed', event.target.value)} />
            <button type="button" className="lab-shuffle" aria-label="New seed" title="New seed"
              onClick={() => update('seed', crypto.getRandomValues(new Uint32Array(1))[0].toString(36))}>
              <Shuffle aria-hidden="true" size={17} />
            </button>
          </div>
          <label className="lab-field">Format
            <select value={format} onChange={event => setFormat(event.target.value as Format)}>
              {Object.entries(formats).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
            </select>
          </label>
        </fieldset>

        <fieldset className="lab-group">
          <legend>Palette</legend>
          <label className="sr-only" htmlFor="lab-palette">Palette preset</label>
          <select id="lab-palette" value={currentPalette?.id ?? ''} onChange={event => {
            const palette = palettes.find(item => item.id === event.target.value)
            if (palette) update('palette', { background: palette.background, foreground: palette.foreground, secondary: palette.secondary })
          }}>
            <option value="" disabled>Custom</option>
            {palettes.map(palette => <option key={palette.id} value={palette.id}>{palette.name}</option>)}
          </select>
          <div className="lab-colors">
            {colorKeys.map(key => <label key={key}>
              {colorNames[key]}
              <input type="color" value={config.palette[key]} onChange={event => update('palette', { ...config.palette, [key]: event.target.value })} />
            </label>)}
          </div>
        </fieldset>

        <fieldset className="lab-group">
          <legend>Settings</legend>
          {([
            { key: 'density', name: 'Density', max: 1 },
            { key: 'complexity', name: 'Complexity', max: 1 },
            { key: 'speed', name: 'Animation speed', max: 2 },
          ] as const).map(({ key, name, max }) => {
            const valueText = key === 'speed' ? `${config[key].toFixed(2)}×` : `${Math.round(config[key] * 100)}%`
            return <div className="lab-slider" key={key}>
              <label htmlFor={`lab-${key}`}>{name}</label><span aria-hidden="true">{valueText}</span>
              <input id={`lab-${key}`} type="range" min={0} max={max} step={0.01} value={config[key]} aria-valuetext={valueText} onChange={event => update(key, Number(event.target.value))} />
            </div>
          })}
        </fieldset>
      </div>
    </div>

    <div className="lab-library">
      <section className="lab-presets">
        <h2>Presets</h2>
        <form className="lab-save" onSubmit={savePreset}>
          <label className="sr-only" htmlFor="lab-name">Preset name</label>
          <input id="lab-name" placeholder="Preset name" value={presetName} maxLength={64} required onChange={event => setPresetName(event.target.value)} />
          <button type="submit" className="outline-button" disabled={!presetName.trim()}>Save</button>
        </form>
        {presets.length > 0 && <ul className="lab-preset-list">
          {presets.map(preset => <li key={preset.name}>
            <button className="lab-load" type="button" onClick={() => {
              setConfig(preset.config)
              setFormat(preset.format)
              setMessage(`Preset "${preset.name}" loaded.`)
            }}>{preset.name}</button>
            <button className="icon-button" type="button" aria-label={`Delete "${preset.name}"`} onClick={() => removePreset(preset.name)}><Trash2 size={16} aria-hidden="true" /></button>
          </li>)}
        </ul>}
        <p className="lab-status" role="status">{message}</p>
      </section>
      <section className="lab-export">
        <h2>Export</h2>
        <p>{label} · {width} × {height} px</p>
        <div className="lab-export-buttons">
          <button className="solid-button" type="button" onClick={() => exportFile('png')}><Download size={16} aria-hidden="true" /> PNG</button>
          <button className="outline-button" type="button" onClick={() => exportFile('json')}><Download size={16} aria-hidden="true" /> JSON</button>
        </div>
      </section>
    </div>
  </section>
}
