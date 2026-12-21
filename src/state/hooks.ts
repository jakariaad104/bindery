import { useEffect, useRef, useState } from 'react'
import type { RenderDoc } from '../engine/render'

export function useHash(): string {
  const [hash, setHash] = useState(() => location.hash)
  useEffect(() => {
    const update = () => setHash(location.hash)
    addEventListener('hashchange', update)
    return () => removeEventListener('hashchange', update)
  }, [])
  return hash.replace(/^#\/?/, '')
}

export interface PageSize { width: number; height: number }
export interface OpenDoc { doc: RenderDoc; sizes: PageSize[] }

/** Opens a PDF for on-screen rendering and closes it when it is no longer needed. */
export function useRenderDoc(bytes: Uint8Array | undefined): OpenDoc | null {
  const [open, setOpen] = useState<OpenDoc | null>(null)
  useEffect(() => {
    if (!bytes) return setOpen(null)
    let live = true
    let doc: RenderDoc | undefined
    void (async () => {
      const { openForRender } = await import('../engine/render')
      const opened = await openForRender(bytes)
      if (!live) return void opened.loadingTask.destroy()
      doc = opened
      const sizes: PageSize[] = []
      for (let i = 1; i <= opened.numPages; i++) {
        const { width, height } = (await opened.getPage(i)).getViewport({ scale: 1 })
        sizes.push({ width, height })
      }
      if (live) setOpen({ doc: opened, sizes })
    })().catch(() => {
      if (live) setOpen(null)
    })
    return () => {
      live = false
      void doc?.loadingTask.destroy()
    }
  }, [bytes])
  return open
}

/** Becomes true once the element is near the visible area, and stays true. */
export function useNearView<T extends Element>() {
  const ref = useRef<T>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element || near) return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && setNear(true), { rootMargin: '400px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [near])
  return [ref, near] as const
}

export function useDebounced<T>(value: T, delay = 250): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return settled
}
