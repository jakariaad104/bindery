import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { UserError } from './types'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type RenderDoc = pdfjs.PDFDocumentProxy
export type RenderPage = pdfjs.PDFPageProxy

const asset = (path: string) => new URL(`vendor/pdfjs/${path}/`, document.baseURI).href

/** Opens a PDF for viewing. Call `loadingTask.destroy()` on the result when finished. */
export function openForRender(bytes: Uint8Array): Promise<RenderDoc> {
  return pdfjs.getDocument({
    data: bytes.slice(), // pdf.js takes ownership of the buffer it is given
    cMapUrl: asset('cmaps'),
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
    iccUrl: asset('iccs'),
  }).promise
}

export async function withRenderDoc<T>(bytes: Uint8Array, use: (doc: RenderDoc) => Promise<T>): Promise<T> {
  const doc = await openForRender(bytes)
  try {
    return await use(doc)
  } finally {
    await doc.loadingTask.destroy()
  }
}

const MAX_PIXELS = 24_000_000

/** Renders a page onto a new white canvas. Very large pages are scaled to fit in memory. */
export async function renderPage(page: RenderPage, scale: number) {
  const base = page.getViewport({ scale: 1 })
  const used = Math.min(scale, Math.sqrt(MAX_PIXELS / (base.width * base.height)))
  const viewport = page.getViewport({ scale: used })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  await page.render({ canvas, viewport, background: '#ffffff' }).promise
  return { canvas, scale: used, width: base.width, height: base.height }
}

export async function canvasBytes(canvas: HTMLCanvasElement, type: string, quality?: number) {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
  if (!blob) throw new UserError('The browser ran out of memory for this image. Try a lower quality.')
  return new Uint8Array(await blob.arrayBuffer())
}

/** Frees a canvas right away; Safari in particular holds on to them. */
export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = canvas.height = 0
}
