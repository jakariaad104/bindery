import { PDFArray, PDFName, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib'
import { multiply, readContents } from './content/page'
import { num } from './content/lexer'
import { newPdf, openPdf } from './document'
import { mapBox, visualOf, type Matrix } from './geometry'
import { PAPER, type Paper } from './paper'

/** Moves everything on a page through a matrix, including the areas of links and form fields. */
export function transformPage(doc: PDFDocument, page: PDFPage, matrix: Matrix) {
  const { context } = doc
  const start = new TextEncoder().encode(`q ${matrix.map(num).join(' ')} cm\n`)
  const body = readContents(page)
  const data = new Uint8Array(start.length + body.length + 2)
  data.set(start)
  data.set(body, start.length)
  data.set([81, 10], start.length + body.length) // Q
  page.node.set(PDFName.of('Contents'), context.register(context.flateStream(data)))
  for (const ref of page.node.Annots()?.asArray() ?? []) {
    const annotation = context.lookup(ref)
    if (!annotation || !('lookup' in annotation)) continue
    const dict = annotation as unknown as { lookup: (key: PDFName) => unknown; set: (key: PDFName, value: unknown) => void }
    const rect = dict.lookup(PDFName.of('Rect'))
    if (!(rect instanceof PDFArray)) continue
    const box = mapBox(matrix, rect.asRectangle())
    dict.set(PDFName.of('Rect'), context.obj([box.x, box.y, box.x + box.width, box.y + box.height]))
  }
}

/** Mirrors pages, for transfers and for scans that came out back to front. */
export async function flipPages(bytes: Uint8Array, indexes: number[], direction: 'horizontal' | 'vertical'): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  for (const index of indexes) {
    const page = doc.getPage(index)
    const { width, height, fromPage, toPage } = visualOf(page)
    const mirror: Matrix = direction === 'horizontal' ? [-1, 0, 0, 1, width, 0] : [1, 0, 0, -1, 0, height]
    transformPage(doc, page, multiply(multiply(fromPage, mirror), toPage))
  }
  return doc.save()
}

/** Changes the paper size, scaling and centering what's on it. With no paper, only adds a margin. */
export async function resizePages(bytes: Uint8Array, indexes: number[], paper: Paper | null, margin: number): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  for (const index of indexes) {
    const page = doc.getPage(index)
    const box = page.getCropBox()
    let [width, height]: number[] = paper ? [...PAPER[paper]] : [box.width + margin * 2, box.height + margin * 2]
    if (paper && box.width > box.height) [width, height] = [height, width]
    const scale = Math.max(0.05, Math.min((width - margin * 2) / box.width, (height - margin * 2) / box.height))
    transformPage(doc, page, [scale, 0, 0, scale, (width - box.width * scale) / 2 - box.x * scale, (height - box.height * scale) / 2 - box.y * scale])
    for (const kind of ['MediaBox', 'CropBox'] as const) page.node.set(PDFName.of(kind), doc.context.obj([0, 0, width, height]))
    for (const kind of ['BleedBox', 'TrimBox', 'ArtBox']) page.node.delete(PDFName.of(kind))
  }
  return doc.save()
}

/** Cuts every page in two, for scans of an open book. */
export async function splitInHalf(bytes: Uint8Array, cut: 'vertical' | 'horizontal', secondFirst: boolean): Promise<Uint8Array> {
  const source = await openPdf(bytes)
  const out = await newPdf()
  for (const index of source.getPageIndices()) {
    const halves = secondFirst ? [1, 0] : [0, 1]
    for (const half of halves) {
      const [page] = await out.copyPages(source, [index])
      const view = visualOf(page)
      const area = cut === 'vertical'
        ? { x: (half * view.width) / 2, y: 0, width: view.width / 2, height: view.height }
        : { x: 0, y: ((1 - half) * view.height) / 2, width: view.width, height: view.height / 2 }
      const box = mapBox(view.toPage, area)
      page.setMediaBox(box.x, box.y, box.width, box.height)
      page.setCropBox(box.x, box.y, box.width, box.height)
      out.addPage(page)
    }
  }
  return out.save()
}

/** Takes turns between files: one page from each, over and over. For scans of fronts and backs. */
export async function alternatePages(files: Uint8Array[], reverseSecond: boolean): Promise<Uint8Array> {
  const out = await newPdf()
  const stacks = []
  for (const [i, bytes] of files.entries()) {
    const source = await openPdf(bytes)
    const order = source.getPageIndices()
    stacks.push(await out.copyPages(source, i === 1 && reverseSecond ? order.reverse() : order))
  }
  for (let i = 0; i < Math.max(...stacks.map((stack) => stack.length)); i++) {
    for (const stack of stacks) if (stack[i]) out.addPage(stack[i])
  }
  return out.save()
}

/**
 * Finds how far a scan is tilted, in degrees clockwise.
 *
 * Seen edge-on at the right angle, lines of text stack up into sharp bands with clear gaps
 * between them. This tries each angle and keeps the one with the sharpest bands.
 */
export function findTilt(gray: Uint8ClampedArray | Uint8Array, width: number, height: number): number {
  const xs: number[] = []
  const ys: number[] = []
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 400_000)))
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) if (gray[y * width + x] < 128) { xs.push(x - width / 2); ys.push(y) }
  }
  if (xs.length < 200 || xs.length > (width * height) / step ** 2 / 2) return 0
  const sharpness = (degrees: number) => {
    const slope = Math.tan((degrees * Math.PI) / 180)
    const rows = new Float64Array(height + width)
    const offset = Math.floor(width / 2)
    for (let i = 0; i < xs.length; i++) rows[Math.round(ys[i] - xs[i] * slope) + offset]++
    let sum = 0
    for (let i = 1; i < rows.length; i++) sum += (rows[i] - rows[i - 1]) ** 2
    return sum
  }
  const best = (from: number, to: number, by: number) => {
    let [top, angle] = [-1, 0]
    for (let a = from; a <= to + 1e-9; a += by) { const score = sharpness(a); if (score > top) [top, angle] = [score, a] }
    return angle
  }
  const rough = best(-10, 10, 0.5)
  const fine = best(rough - 0.5, rough + 0.5, 0.1)
  return Math.abs(fine) < 0.15 ? 0 : fine
}
