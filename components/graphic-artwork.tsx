'use client'

import { memo, useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { drawArtwork, type GraphicConfig } from '../lib/generative'

type ArtworkProps = {
  config: GraphicConfig
  animated?: boolean
  className?: string
  canvasRef?: Ref<HTMLCanvasElement>
  sampleMotion?: () => number | undefined
}

export const GraphicArtwork = memo(function GraphicArtwork({ config, animated = true, className = '', canvasRef, sampleMotion }: ArtworkProps) {
  const ref = useRef<HTMLCanvasElement>(null)
  const motion = useRef({ config, elapsed: 0 })
  useImperativeHandle(canvasRef, () => ref.current!, [])

  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d', { alpha: false })
    if (!canvas || !context) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let visible = false
    let frame = 0
    let width = 0
    let height = 0
    let scale = 1
    if (motion.current.config !== config) motion.current = { config, elapsed: 0 }
    let elapsed = sampleMotion ? motion.current.elapsed : 0
    let lastFrame = 0
    const interval = 1000 / 30

    function paint(time: number, energy = 0) {
      if (!context || !width || !height) return
      context.setTransform(scale, 0, 0, scale, 0, 0)
      drawArtwork(context, width, height, config, time, energy)
    }

    function tick(time: number) {
      if (!lastFrame) lastFrame = time
      const delta = time - lastFrame
      if (delta >= interval - 1) {
        lastFrame = time
        const energy = sampleMotion?.()
        if (!sampleMotion || energy !== undefined) {
          elapsed += Math.min(delta, 100) / 1000 * (sampleMotion ? (energy ?? 0) * 6 : 1)
          if (sampleMotion) motion.current.elapsed = elapsed
          paint(elapsed, energy)
        }
      }
      frame = requestAnimationFrame(tick)
    }

    function updateMotion() {
      cancelAnimationFrame(frame)
      lastFrame = 0
      if (reduced.matches) paint(0)
      if (visible && !document.hidden && !reduced.matches && animated && config.speed > 0) frame = requestAnimationFrame(tick)
    }

    function updateSize() {
      if (!canvas) return
      const bounds = canvas.getBoundingClientRect()
      width = Math.round(bounds.width)
      height = Math.round(bounds.height)
      if (width <= 0 || height <= 0) return
      scale = Math.min(window.devicePixelRatio || 1, 1.5)
      canvas.width = Math.round(width * scale)
      canvas.height = Math.round(height * scale)
      paint(reduced.matches ? 0 : elapsed)
    }

    const resize = new ResizeObserver(updateSize)
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      updateMotion()
    })
    resize.observe(canvas)
    if (animated) intersection.observe(canvas)
    reduced.addEventListener('change', updateMotion)
    document.addEventListener('visibilitychange', updateMotion)
    updateSize()

    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      intersection.disconnect()
      reduced.removeEventListener('change', updateMotion)
      document.removeEventListener('visibilitychange', updateMotion)
    }
  }, [animated, config, sampleMotion])

  return <canvas ref={ref} className={`graphic-artwork ${className}`} aria-hidden="true" style={{ backgroundColor: config.palette.background }} />
})
