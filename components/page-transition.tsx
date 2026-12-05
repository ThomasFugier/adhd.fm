'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react'

type Navigate = (href: string, replace?: boolean, scroll?: boolean) => boolean
const PageNavigation = createContext<Navigate | null>(null)
const white = 0.94

function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function PageTransition({ children }: { children: ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const previous = useRef(pathname)
  const overlay = useRef<HTMLDivElement>(null)
  const animation = useRef<Animation | null>(null)
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clear = useCallback(() => {
    if (timeout.current !== null) clearTimeout(timeout.current)
    timeout.current = null
    animation.current?.cancel()
    animation.current = null
  }, [])

  const reveal = useCallback(() => {
    clear()
    const layer = overlay.current
    if (layer && typeof layer.animate === 'function' && !reducedMotion()) {
      animation.current = layer.animate([{ opacity: white }, { opacity: 0 }], { duration: 105, easing: 'ease-out' })
    }
  }, [clear])

  useLayoutEffect(() => {
    if (previous.current === pathname) return
    previous.current = pathname
    reveal()
  }, [pathname, reveal])

  useEffect(() => clear, [clear])

  const navigate: Navigate = (href, replace, scroll) => {
    const layer = overlay.current
    if (!layer || typeof layer.animate !== 'function' || reducedMotion()) return false
    const to = new URL(href, window.location.href)
    if (to.origin !== window.location.origin || to.pathname === window.location.pathname || to.pathname === '/studio') return false

    const opacity = getComputedStyle(layer).opacity
    clear()
    const cover = layer.animate([{ opacity }, { opacity: white }], { duration: 55, easing: 'ease-in', fill: 'forwards' })
    animation.current = cover
    void cover.finished.then(() => {
      if (animation.current !== cover) return
      // Reveal even if a slow or interrupted navigation has not committed yet.
      timeout.current = setTimeout(reveal, 220)
      if (replace) router.replace(href, { scroll })
      else router.push(href, { scroll })
    }).catch(() => {})
    return true
  }

  return <PageNavigation.Provider value={navigate}>
    {children}
    <div ref={overlay} className="page-fade" aria-hidden="true" />
  </PageNavigation.Provider>
}

type MotionLinkProps = Omit<ComponentProps<typeof Link>, 'href' | 'onNavigate'> & { href: string }

export function MotionLink({ href, replace, scroll, ...props }: MotionLinkProps) {
  const navigate = useContext(PageNavigation)
  return <Link {...props} href={href} replace={replace} scroll={scroll} onNavigate={event => {
    if (navigate?.(href, replace, scroll)) event.preventDefault()
  }} />
}
