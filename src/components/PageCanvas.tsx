import { useEffect, useRef, type ReactNode } from 'react'
import { releaseCanvas, renderPage } from '../engine/render'
import { useNearView, type OpenDoc } from '../state/hooks'

interface Props { open: OpenDoc; index: number; width: number; children?: ReactNode }

/** One page as a sheet of paper. It is drawn only when it comes near the screen. */
export function PageCanvas({ open, index, width, children }: Props) {
  const [ref, near] = useNearView<HTMLDivElement>()
  const holder = useRef<HTMLDivElement>(null)
  const size = open.sizes[index]

  useEffect(() => {
    if (!near || !size) return
    let live = true
    let shown: HTMLCanvasElement | undefined
    void (async () => {
      const page = await open.doc.getPage(index + 1)
      const { canvas } = await renderPage(page, (width / size.width) * Math.min(devicePixelRatio, 2))
      if (!live) return releaseCanvas(canvas)
      shown = canvas
      holder.current?.replaceChildren(canvas)
    })().catch(() => {}) // The document was closed while the page was drawing
    return () => {
      live = false
      if (shown) releaseCanvas(shown)
    }
  }, [near, open, index, width, size])

  if (!size) return null
  return (
    <div ref={ref} className="sheet" style={{ width, maxWidth: '100%', aspectRatio: `${size.width} / ${size.height}` }}>
      <div ref={holder} className="sheet-canvas" role="img" aria-label={`Page ${index + 1}`} />
      {children}
    </div>
  )
}
