import { multiply } from './content/page'
import { openPdf } from './document'
import { visualOf, type Matrix } from './geometry'
import { releaseCanvas, renderPage, withRenderDoc } from './render'
import { findTilt, transformPage } from './transform'
import type { Progress } from './types'

export async function straightenPages(bytes: Uint8Array, progress?: Progress): Promise<{ bytes: Uint8Array; count: number }> {
  const doc = await openPdf(bytes)
  let count = 0
  await withRenderDoc(bytes, async (render) => {
    for (let index = 0; index < render.numPages; index++) {
      progress?.(index / render.numPages, `Page ${index + 1} of ${render.numPages}`)
      const { canvas } = await renderPage(await render.getPage(index + 1), 100 / 72)
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      const gray = new Uint8Array(canvas.width * canvas.height)
      for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114
      const tilt = findTilt(gray, canvas.width, canvas.height)
      releaseCanvas(canvas)
      if (!tilt) continue
      const page = doc.getPage(index)
      const { width, height, fromPage, toPage } = visualOf(page)
      const angle = (tilt * Math.PI) / 180
      const [cos, sin, cx, cy] = [Math.cos(angle), Math.sin(angle), width / 2, height / 2]
      const turn: Matrix = [cos, sin, -sin, cos, cx - cx * cos + cy * sin, cy - cx * sin - cy * cos]
      transformPage(doc, page, multiply(multiply(fromPage, turn), toPage))
      count++
    }
  })
  return { bytes: await doc.save(), count }
}
