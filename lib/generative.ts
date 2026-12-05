export const families = ['oscillation', 'dispersion', 'distortion', 'orbit', 'interference', 'expansion', 'flow'] as const
export type Family = typeof families[number]

type Palette = { background: string; foreground: string; secondary: string }

export const palettes: readonly (Palette & { id: string; name: string })[] = [
  { id: 'lime', name: 'Acid lime', background: '#D5F34A', foreground: '#1D2816', secondary: '#58733A' },
  { id: 'pink', name: 'Mineral pink', background: '#F0ABC4', foreground: '#461C3C', secondary: '#A24F76' },
  { id: 'blue', name: 'Ultramarine', background: '#293DB7', foreground: '#F2EDE4', secondary: '#A1AFE9' },
  { id: 'orange', name: 'Bright clay', background: '#EE6945', foreground: '#3D211D', secondary: '#FAD49D' },
  { id: 'mono', name: 'Ink', background: '#EEECE5', foreground: '#171717', secondary: '#827E73' },
]

export type GraphicConfig = {
  seed: string
  family: Family
  palette: Palette
  density: number
  complexity: number
  speed: number
}

const tau = Math.PI * 2
const mix = (min: number, max: number, weight: number) => min + (max - min) * weight
const clamp = (value: number, max = 1) => Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0

function randomFor(seed: string) {
  let state = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 0x01000193)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), state | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function identity(seed: string, family?: Family): GraphicConfig {
  const random = randomFor(seed)
  const selectedFamily = families[Math.floor(random() * families.length)]
  const { background, foreground, secondary } = palettes[Math.floor(random() * palettes.length)]
  return {
    seed, family: family ?? selectedFamily, palette: { background, foreground, secondary },
    density: mix(0.55, 0.81, random()),
    complexity: mix(0.42, 0.76, random()),
    speed: mix(0.42, 0.85, random()),
  }
}

type Frame = {
  ctx: CanvasRenderingContext2D
  config: GraphicConfig
  x: number
  y: number
  phase: number
  clock: number
  energy: number
  random: () => number
}

type Point = [number, number]

function curve(ctx: CanvasRenderingContext2D, steps: number, point: (t: number) => Point, closed = false) {
  ctx.beginPath()
  ctx.moveTo(...point(0))
  for (let i = 1; i <= steps; i++) ctx.lineTo(...point(i / steps))
  if (closed) ctx.closePath()
  ctx.stroke()
}

function oscillation({ ctx, config, x, y, phase, clock, energy }: Frame) {
  const { palette, density, complexity } = config
  const count = Math.round(mix(24, 76, density))
  const frequency = mix(3.2, 6.7, complexity)
  const bias = Math.sin(phase * 0.6) * 0.23
  ctx.translate(-x * 0.05, y * 0.02)
  ctx.rotate(Math.sin(phase) * 0.13 - 0.14)

  for (let i = 0; i < count; i++) {
    const lane = i / (count - 1) - 0.5
    ctx.strokeStyle = i % 8 === 0 ? palette.secondary : palette.foreground
    ctx.lineWidth = i % 8 === 1 ? 0.64 : 0.3
    curve(ctx, 93, t => {
      const across = t * 2 - 1
      const spread = Math.exp(-2.3 * across ** 2)
      const core = Math.exp(-9 * (across + bias) ** 2)
      const angle = across * frequency + lane * 3.2 + phase + clock * 0.32
      const wave = (Math.sin(angle) * y * 0.56 * spread + Math.cos(angle * 2.3 - phase) * y * 0.15 * core) * (1 + energy * 0.66)
      const fold = Math.cos(angle * 0.92) * core * (0.27 + lane * 0.48)
      return [
        x * (across * 1.38 + fold),
        wave + lane * y * (1.72 - core * 0.63) + across * y * 0.09,
      ]
    })
  }
}

function dispersion({ ctx, config, x, y, phase, clock, random }: Frame) {
  const { palette, density, complexity } = config
  const count = Math.round(mix(370, 2350, density))
  const axis = phase + 1.4
  const turn = 0.46 * Math.sin(phase)
  const lobes = Math.round(mix(2, 5, complexity))
  const span = Math.min(x, y)
  ctx.rotate(turn)
  for (const ink of [palette.secondary, palette.foreground]) {
    ctx.fillStyle = ink
    ctx.beginPath()
    for (let i = 0; i < count / 2; i++) {
      const angle = random() * tau
      const distance = Math.sqrt(random())
      const drift = Math.sin(clock * 0.42 + distance * 3 + angle) * 0.15
      const notch = 0.74 + 0.24 * Math.sin(angle * lobes + axis + drift)
      const radius = span * notch * (0.22 + distance)
      const cx = Math.cos(angle + drift) * radius * (1 + x / (x + y) * 0.78)
      const cy = Math.sin(angle + drift) * radius * (1 + y / (x + y) * 0.39)
      const size = mix(0.15, 1, random() ** 3) * (1.25 - distance / 2)
      ctx.rect(cx, cy, size, size)
    }
    ctx.fill()
  }
}

function distortion({ ctx, config, x, y, phase, clock }: Frame) {
  const { palette, density, complexity } = config
  const count = Math.round(mix(14, 43, density))
  const warp = mix(1.05, 2.3, complexity)
  const focalX = Math.cos(phase + clock * 0.23) * x * 0.26
  const focalY = Math.sin(phase + clock * 0.19) * y * 0.24
  const span = Math.min(x, y)
  ctx.rotate(-0.2 + Math.sin(phase) * 0.25)

  function bend(u: number, v: number): Point {
    const dx = (u - focalX) / span
    const dy = (v - focalY) / span
    const distance = dx ** 2 + dy ** 2
    const weight = Math.exp(-distance * 0.83)
    const angle = warp * weight * Math.cos(phase + clock * 0.16)
    const stretch = 1 + weight * (0.65 + complexity * 0.55)
    return [
      focalX + span * (dx * Math.cos(angle) - dy * Math.sin(angle)) * stretch,
      focalY + span * (dx * Math.sin(angle) + dy * Math.cos(angle)) * stretch,
    ]
  }

  for (let i = 0; i <= count; i++) {
    const a = i / count * 2 - 1
    ctx.strokeStyle = palette.secondary
    ctx.lineWidth = 0.27
    curve(ctx, 86, t => bend(a * x * 1.5, (t * 2 - 1) * y * 1.6))
    ctx.strokeStyle = palette.foreground
    ctx.lineWidth = i % 5 === 0 ? 0.67 : 0.28
    curve(ctx, 86, t => bend((t * 2 - 1) * x * 1.5, a * y * 1.6))
  }
}

function orbit({ ctx, config, x, y, phase, clock, random }: Frame) {
  const { palette, density, complexity } = config
  const count = Math.round(mix(11, 42, density))
  const span = Math.min(x, y)
  const spread = mix(0.3, 1.35, complexity)
  const wide = span * (0.86 + x / (x + y) * 0.62)
  for (let i = 0; i < count; i++) {
    const lane = i / count
    const major = mix(wide * 0.59, wide, lane)
    const minor = span * mix(0.09, 0.44, random())
    const direction = phase + (lane - 0.5) * spread * Math.PI + Math.sin(clock * 0.23) * 0.24
    const offset = (lane - 0.5) * span * 0.48
    ctx.strokeStyle = i % 6 === 0 ? palette.secondary : palette.foreground
    ctx.lineWidth = i % 7 === 0 ? 0.75 : 0.32
    ctx.beginPath()
    ctx.ellipse(offset, -offset * 0.6, major, minor, direction, 0, tau)
    ctx.stroke()

    if (i % 3 === 0) {
      const angle = random() * tau + clock * (0.21 + lane * 0.32)
      const u = Math.cos(angle) * major
      const v = Math.sin(angle) * minor
      const cx = offset + u * Math.cos(direction) - v * Math.sin(direction)
      const cy = -offset * 0.6 + u * Math.sin(direction) + v * Math.cos(direction)
      ctx.fillStyle = palette.foreground
      ctx.beginPath()
      ctx.arc(cx, cy, mix(0.48, 1.58, lane), 0, tau)
      ctx.fill()
    }
  }
}

function interference({ ctx, config, x, y, phase, clock }: Frame) {
  const { palette, density, complexity } = config
  const count = Math.round(mix(25, 68, density))
  const radius = Math.hypot(x, y) * 1.21
  const aside = mix(0.24, 0.85, complexity)
  for (let layer = 0; layer < 2; layer++) {
    const side = layer * 2 - 1
    const centerX = x * side * aside * Math.cos(phase * 0.22 + clock * 0.12)
    const centerY = y * side * aside * Math.sin(phase * 0.3 - clock * 0.13)
    ctx.strokeStyle = layer === 0 ? palette.secondary : palette.foreground
    for (let i = 0; i < count; i++) {
      const distance = radius * ((i + 1) / count) ** mix(1, 1.22, complexity)
      ctx.lineWidth = i % 6 === 0 ? 0.58 : 0.26
      ctx.beginPath()
      ctx.ellipse(centerX, centerY, distance, distance * (0.68 + layer * 0.18), phase + side * 0.54, 0, tau)
      ctx.stroke()
    }
  }
}

function expansion({ ctx, config, x, y, phase, clock }: Frame) {
  const { palette, density, complexity } = config
  const count = Math.round(mix(14, 46, density))
  const turn = phase * 0.25 + clock * 0.12
  const exponent = mix(0.45, 0.88, complexity)
  const side = Math.min(x, y) * 0.98
  for (let i = count; i > 0; i--) {
    const lane = i / count
    const angle = turn + lane * (0.72 + complexity * 1.25)
    const pulse = 0.93 + 0.09 * Math.sin(phase + clock * 0.61 + lane * 8)
    const size = lane * side * pulse
    const cx = Math.cos(phase + lane * 5 + clock * 0.31) * lane * side * 0.17
    const cy = Math.sin(phase + lane * 4 - clock * 0.26) * lane * side * 0.14
    ctx.strokeStyle = i % 5 === 0 ? palette.secondary : palette.foreground
    ctx.lineWidth = i % 6 === 0 ? 0.86 : 0.34
    curve(ctx, 96, t => {
      const cosine = Math.cos(t * tau)
      const sine = Math.sin(t * tau)
      const u = size * Math.sign(cosine) * Math.abs(cosine) ** exponent
      const v = size * Math.sign(sine) * Math.abs(sine) ** exponent
      return [cx + u * Math.cos(angle) - v * Math.sin(angle), cy + u * Math.sin(angle) + v * Math.cos(angle)]
    }, true)
  }
}

function flow({ ctx, config, x, y, phase, clock, random }: Frame) {
  const { palette, density, complexity } = config
  const count = Math.round(mix(44, 196, density))
  const span = Math.min(x, y)
  const wave = mix(0.9, 3.2, complexity)
  const offset = phase + clock * 0.24
  const steps = Math.round(mix(22, 43, complexity))
  for (let i = 0; i < count; i++) {
    let u = (random() * 2 - 1) * x * 1.19
    let v = (random() * 2 - 1) * y * 1.19
    ctx.strokeStyle = i % 4 === 0 ? palette.secondary : palette.foreground
    ctx.lineWidth = i % 7 === 1 ? 0.66 : 0.3
    ctx.beginPath()
    ctx.moveTo(u, v)
    for (let step = 0; step < steps; step++) {
      const cross = u / span * wave
      const along = v / span * wave
      const angle = Math.sin(cross + offset) * 1.7 + Math.cos(along - offset * 0.71) * 1.2 + phase * 0.2
      u += Math.cos(angle) * 1.3
      v += Math.sin(angle) * 1.3
      ctx.lineTo(u, v)
    }
    ctx.stroke()
  }
}

const renderers: Record<Family, (frame: Frame) => void> = { oscillation, dispersion, distortion, orbit, interference, expansion, flow }

/** Draws in logical pixels, leaving the caller's backing-store transform intact. */
export function drawArtwork(ctx: CanvasRenderingContext2D, width: number, height: number, config: GraphicConfig, time: number, energy = 0) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
  const unit = Math.min(width, height) / 100
  const random = randomFor(config.seed)
  const bounded = { ...config, density: clamp(config.density), complexity: clamp(config.complexity) }
  const clock = (Number.isFinite(time) ? time : 0) * clamp(config.speed, 2)

  ctx.save()
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = config.palette.background
  ctx.fillRect(0, 0, width, height)
  ctx.translate(width / 2, height / 2)
  ctx.scale(unit, unit)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  renderers[config.family]({ ctx, config: bounded, x: width / unit / 2, y: height / unit / 2, phase: random() * tau, clock, energy: clamp(energy), random })
  ctx.restore()
}
