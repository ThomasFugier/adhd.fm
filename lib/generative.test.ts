import { describe, expect, it } from 'vitest'
import { drawArtwork, families, identity, type GraphicConfig } from './generative'

function render(config: GraphicConfig, time = 0, width = 780, height = 490) {
  const tape: (string | number)[][] = []
  const context = new Proxy({}, {
    get: (_, property) => (...args: number[]) => tape.push([String(property), ...args]),
    set: (_, property, value: string | number) => {
      tape.push([String(property), value])
      return true
    },
  }) as CanvasRenderingContext2D
  drawArtwork(context, width, height, config, time)
  return tape
}

describe('Generative identity', () => {
  it('resolves a stable preset with optional family selection', () => {
    expect(identity('antenne')).toEqual(identity('antenne'))
    expect(identity('antenne')).not.toEqual(identity('revue'))
    expect(identity('antenne', 'orbit').family).toBe('orbit')
  })

  it('replays the same geometry for each seed, format and elapsed time', () => {
    const config = identity('test', 'flow')
    const frame = render(config, 1.5)
    expect(render(config, 1.5)).toEqual(frame)
    expect(render({ ...config, seed: 'another' }, 1.5)).not.toEqual(frame)
    expect(render(config, 1.5, 490, 780)).not.toEqual(frame)
  })

  it('renders distinct families and supports a stationary frame', () => {
    const frames = families.map(family => render(identity('same', family)))
    expect(new Set(frames.map(frame => JSON.stringify(frame))).size).toBe(families.length)
    for (const frame of frames) {
      expect(frame.length).toBeGreaterThan(40)
      expect(frame.every(operation => operation.every(value => typeof value === 'string' || Number.isFinite(value)))).toBe(true)
    }

    const orbit = identity('same', 'orbit')
    expect(render(orbit, 2)).not.toEqual(render(orbit, 0))
    expect(render({ ...orbit, speed: 0 }, 2)).toEqual(render({ ...orbit, speed: 0 }, 0))
  })
})
