import { PDFDict, PDFName } from '@cantoo/pdf-lib'
import { ImageKind, OPS } from 'pdfjs-dist'
import { FontShelf } from './fonts'
import { readPageContent } from './content'
import { metrics, type Line } from './content/page'
import { applyContentEdits, removeUnused } from './content/rewrite'
import { openPdf } from './document'
import { extractPages, splitPdf } from './pages'
import { canvasBytes, releaseCanvas, renderPage, withRenderDoc } from './render'
import { toCsv, toTable, toXlsx, type Cell } from './table'
import { baseName, UserError, type OutputFile, type Progress } from './types'

const NO_TEXT = 'This PDF has no text to read. If it is a scan, run "Make scan searchable" first.'

/** Reads every page's lines with their positions. */
async function allLines(bytes: Uint8Array, progress?: Progress): Promise<Line[][]> {
  const doc = await openPdf(bytes)
  return withRenderDoc(bytes, async (render) => {
    const pages: Line[][] = []
    for (let i = 0; i < render.numPages; i++) {
      progress?.(i / render.numPages, `Page ${i + 1} of ${render.numPages}`)
      pages.push((await readPageContent(doc, render, i)).lines)
    }
    return pages
  })
}

export async function pdfToTables(bytes: Uint8Array, name: string, format: 'xlsx' | 'csv', progress?: Progress): Promise<OutputFile> {
  const tables = (await allLines(bytes, progress)).map((lines) => {
    const typesSpaces = lines.some((line) => line.glyphs.some((glyph) => glyph.text === ' '))
    return toTable(lines.filter((line) => line.angle === 0).flatMap((line) => toCells(line, typesSpaces)))
  })
  if (tables.every((rows) => rows.length === 0)) throw new UserError(NO_TEXT)
  return format === 'xlsx'
    ? { name: `${baseName(name)}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: toXlsx(tables.map((rows, i) => ({ name: `Page ${i + 1}`, rows }))) as Uint8Array<ArrayBuffer> }
    // The mark at the start tells Excel that the file is UTF-8
    : { name: `${baseName(name)}.csv`, type: 'text/csv', bytes: new TextEncoder().encode(`\ufeff${tables.map(toCsv).join('\r\n\r\n')}`) }
}

/**
 * Cuts a line at gaps the PDF left without typing a space, which is how neighbouring table cells look.
 * Some programs never type spaces, so in their files only a gap wider than a space counts.
 */
function toCells({ text, chars, box, size }: Line, typesSpaces: boolean): Cell[] {
  const cells: Cell[] = []
  const left = (index: number) => chars[index]!.matrix[4] - chars.find(Boolean)!.matrix[4] + box.x
  let start = 0
  const cut = (end: number, right: number) => {
    const value = text.slice(start, end).trim()
    if (value) cells.push({ text: value, x: left(start), y: box.y, width: right - left(start), height: box.height })
  }
  for (let i = 1; i < chars.length - 1; i++) {
    if (chars[i] !== null) continue
    const right = left(i - 1) + metrics(chars[i - 1]!).advance
    if (left(i + 1) - right < size * (typesSpaces ? 0.2 : 0.45)) continue
    cut(i, right)
    start = i + 1
  }
  cut(text.length, box.x + box.width)
  return cells
}

const OFFICE_FONTS: Record<string, string> = { arimo: 'Arial', tinos: 'Times New Roman', cousine: 'Courier New', carlito: 'Calibri', roboto: 'Roboto', 'open-sans': 'Open Sans', lora: 'Lora' }

/** Makes one slide per page: the page's artwork as the background, with its text on top as editable boxes. */
export async function pdfToSlides(bytes: Uint8Array, progress?: Progress): Promise<Uint8Array> {
  const { default: Pptx } = await import('pptxgenjs')
  const deck = new Pptx()
  const source = await openPdf(bytes)
  const first = source.getPage(0).getCropBox()
  const turned = source.getPage(0).getRotation().angle % 180 !== 0
  // PowerPoint allows sides of 1 to 56 inches
  const [width, height] = (turned ? [first.height, first.width] : [first.width, first.height]).map((side) => Math.min(56, Math.max(1, side / 72)))
  deck.defineLayout({ name: 'PDF', width, height })
  deck.layout = 'PDF'
  for (const index of source.getPageIndices()) {
    progress?.(index / source.getPageCount(), `Page ${index + 1} of ${source.getPageCount()}`)
    const page = await extractPages(bytes, [index])
    const doc = await openPdf(page)
    const content = await withRenderDoc(page, (render) => readPageContent(doc, render, 0))
    const lines = content.lines.filter((line) => line.angle === 0)
    await applyContentEdits(doc, doc.getPage(0), content, new FontShelf(doc), lines.map((line) => ({ lines: [line.id], text: '' })))
    const { image, scale, left, top } = await withRenderDoc(await doc.save(), async (render) => {
      const { canvas, width: w, height: h } = await renderPage(await render.getPage(1), 150 / 72)
      const data = canvas.toDataURL('image/jpeg', 0.88)
      releaseCanvas(canvas)
      const fit = Math.min(width / (w / 72), height / (h / 72)) / 72
      return { image: { data, w: w * fit, h: h * fit }, scale: fit, left: (width - w * fit) / 2, top: (height - h * fit) / 2 }
    })
    const slide = deck.addSlide()
    slide.addImage({ data: image.data, x: left, y: top, w: image.w, h: image.h })
    for (const { text, box, size, color, face } of lines) {
      slide.addText(text, {
        x: left + box.x * scale, y: top + box.y * scale, w: box.width * scale * 1.06 + 0.05, h: box.height * scale,
        fontSize: Math.max(1, Math.round(size * scale * 72 * 10) / 10), color: color.slice(1), fontFace: OFFICE_FONTS[face.family] ?? 'Arial', bold: face.bold, italic: face.italic, margin: 0, wrap: false, valign: 'middle',
      })
    }
  }
  return new Uint8Array(await deck.write({ outputType: 'arraybuffer' }) as ArrayBuffer)
}

interface DecodedImage { width: number; height: number; bitmap?: ImageBitmap; data?: Uint8ClampedArray; kind?: number }

/** Saves each picture in a PDF at its full size. Tiny ones, such as rules and dots, are skipped. */
export async function extractImages(bytes: Uint8Array, name: string, progress?: Progress): Promise<OutputFile[]> {
  const files: OutputFile[] = []
  await withRenderDoc(bytes, async (doc) => {
    const seen = new Set<string>()
    for (let i = 1; i <= doc.numPages; i++) {
      progress?.((i - 1) / doc.numPages, `Page ${i} of ${doc.numPages}`)
      const page = await doc.getPage(i)
      const { fnArray, argsArray } = await page.getOperatorList()
      for (const [k, fn] of fnArray.entries()) {
        if (fn !== OPS.paintImageXObject) continue
        const id = argsArray[k][0] as string
        const key = id.startsWith('g_') ? id : `${i}/${id}`
        if (seen.has(key)) continue
        seen.add(key)
        const image = await new Promise<DecodedImage | null>((resolve) => (id.startsWith('g_') ? page.commonObjs : page.objs).get(id, resolve))
        if (!image || image.width < 24 || image.height < 24) continue
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d')!
        if (image.bitmap) ctx.drawImage(image.bitmap, 0, 0)
        else if (image.data) ctx.putImageData(toRgba(ctx, image), 0, 0)
        else continue
        files.push({ name: `${baseName(name)}-image-${files.length + 1}.png`, type: 'image/png', bytes: await canvasBytes(canvas, 'image/png') })
        releaseCanvas(canvas)
      }
    }
  })
  if (files.length === 0) throw new UserError('No pictures were found in this PDF. Drawings made of lines and shapes don’t count as pictures. Use PDF to images to save whole pages.')
  return files
}

function toRgba(ctx: CanvasRenderingContext2D, { width, height, data, kind }: DecodedImage): ImageData {
  const out = ctx.createImageData(width, height)
  if (kind === ImageKind.RGBA_32BPP) out.data.set(data!)
  else if (kind === ImageKind.RGB_24BPP) {
    for (let i = 0; i < width * height; i++) out.data.set([data![i * 3], data![i * 3 + 1], data![i * 3 + 2], 255], i * 4)
  } else {
    const stride = (width + 7) >> 3
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const value = (data![y * stride + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0
      out.data.set([value, value, value, 255], (y * width + x) * 4)
    }
  }
  return out
}

/** Removes comments, highlights and other markup. Links and form fields stay unless asked otherwise. */
export async function removeAnnotations(bytes: Uint8Array, links: boolean): Promise<{ bytes: Uint8Array; count: number }> {
  const doc = await openPdf(bytes)
  let count = 0
  for (const page of doc.getPages()) {
    const list = page.node.Annots()
    if (!list) continue
    const keep = list.asArray().filter((ref) => {
      const dict = doc.context.lookup(ref)
      const kind = dict instanceof PDFDict ? dict.get(PDFName.of('Subtype')) : undefined
      return kind === PDFName.of('Widget') || (kind === PDFName.of('Link') && !links)
    })
    count += list.size() - keep.length
    page.node.set(PDFName.of('Annots'), doc.context.obj(keep))
  }
  removeUnused(doc)
  return { bytes: await doc.save(), count }
}

/** Writes the file again from scratch, with a new index and without leftovers. */
export async function repairPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  removeUnused(doc)
  const saved = await doc.save()
  await withRenderDoc(saved, async (render) => { for (let i = 1; i <= render.numPages; i++) await render.getPage(i) })
  return saved
}

/** Splits into files that stay under a size where possible. A single page can still be larger. */
export async function splitBySize(bytes: Uint8Array, limit: number, progress?: Progress): Promise<Uint8Array[]> {
  const total = (await openPdf(bytes)).getPageCount()
  const parts: Uint8Array[] = []
  for (let start = 0; start < total;) {
    progress?.(start / total, `Page ${start + 1} of ${total}`)
    // Pages share fonts and images, so sizes don't simply add up. Search for the most that fit.
    let [low, high, best] = [1, total - start, null as Uint8Array | null]
    let count = 1
    while (low <= high) {
      const middle = (low + high + 1) >> 1
      const [part] = await splitPdf(bytes, [Array.from({ length: middle }, (_, i) => start + i)])
      if (part.length <= limit || middle === 1) { best = part; count = middle; low = middle + 1 } else high = middle - 1
    }
    parts.push(best!)
    start += count
  }
  return parts
}

/** Finds the pages that contain some text, to start a new file at each. */
export async function pagesWithText(bytes: Uint8Array, text: string): Promise<number[]> {
  const wanted = text.trim().toLowerCase().replace(/\s+/g, ' ')
  const pages = await allLines(bytes)
  return pages.flatMap((lines, i) => (lines.map((line) => line.text).join(' ').toLowerCase().replace(/\s+/g, ' ').includes(wanted) ? [i] : []))
}

/** Suggests a file name from the most prominent text on the first page. */
export async function titleOf(bytes: Uint8Array): Promise<string> {
  const page = await extractPages(bytes, [0])
  const [lines] = await allLines(page)
  const best = lines.filter((line) => line.angle === 0 && /\p{L}{3}/u.test(line.text)).sort((a, b) => b.size - a.size || a.box.y - b.box.y)[0]
  return best ? cleanName(best.text) : ''
}
export const cleanName = (text: string) => text.replace(/[\\/:*?"<>|]|\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)

/** Combines PDFs and images into one file, in order. Images become A4 pages. */
export async function toPdfs(files: { name: string; bytes: Uint8Array; type: string; kind: string }[]): Promise<{ name: string; bytes: Uint8Array }[]> {
  const { imagesToPdf } = await import('./convert')
  return Promise.all(files.map(async (file) => (file.kind === 'pdf' ? file : { name: file.name, bytes: await imagesToPdf([file], { size: 'a4', margin: 24 }) })))
}

