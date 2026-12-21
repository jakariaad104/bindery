import {
  concatTransformationMatrix,
  degrees,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFDocument,
} from '@cantoo/pdf-lib'
import { newPdf, openPdf } from './document'
import { mapBox, visualOf } from './geometry'
import { UserError } from './types'

export async function mergePdfs(sources: Uint8Array[]): Promise<Uint8Array> {
  const out = await newPdf()
  for (const bytes of sources) await appendPages(out, await openPdf(bytes))
  return out.save()
}

async function appendPages(out: PDFDocument, source: PDFDocument, indexes = source.getPageIndices()) {
  for (const page of await out.copyPages(source, indexes)) out.addPage(page)
}

/** Builds one new PDF for each group of zero-based page indexes. */
export async function splitPdf(bytes: Uint8Array, groups: number[][]): Promise<Uint8Array[]> {
  const source = await openPdf(bytes)
  const results: Uint8Array[] = []
  for (const group of groups) {
    const out = await newPdf()
    await appendPages(out, source, group)
    results.push(await out.save())
  }
  return results
}

export async function extractPages(bytes: Uint8Array, indexes: number[]): Promise<Uint8Array> {
  if (indexes.length === 0) throw new UserError('Select at least one page.')
  return (await splitPdf(bytes, [indexes]))[0]
}

/** One page of a rearranged document. A null source inserts a blank page. */
export interface PageSlot { source: number | null; rotate: number }

export async function arrangePages(bytes: Uint8Array, slots: PageSlot[]): Promise<Uint8Array> {
  if (slots.length === 0) throw new UserError('Keep at least one page.')
  const source = await openPdf(bytes)
  const out = await newPdf()
  // Copying in one call keeps shared fonts and images from being duplicated.
  const wanted = slots.flatMap((slot) => (slot.source === null ? [] : [slot.source]))
  const copies = await out.copyPages(source, wanted)
  const first = visualOf(source.getPage(wanted[0] ?? 0))
  let next = 0
  let size: [number, number] = [first.width, first.height]
  for (const slot of slots) {
    if (slot.source === null) {
      out.addPage(size)
      continue
    }
    const page = out.addPage(copies[next++])
    page.setRotation(degrees((((page.getRotation().angle + slot.rotate) % 360) + 360) % 360))
    const view = visualOf(page)
    size = [view.width, view.height]
  }
  return out.save()
}

export async function rotatePages(bytes: Uint8Array, indexes: number[], angle: number): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  for (const index of indexes) {
    const page = doc.getPage(index)
    page.setRotation(degrees((((page.getRotation().angle + angle) % 360) + 360) % 360))
  }
  return doc.save()
}

export interface Margins { top: number; right: number; bottom: number; left: number }

/** Trims the visible area. Margins are in points, as seen by the reader. */
export async function cropPages(bytes: Uint8Array, indexes: number[], trim: Margins): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  for (const index of indexes) {
    const page = doc.getPage(index)
    const view = visualOf(page)
    const width = view.width - trim.left - trim.right
    const height = view.height - trim.top - trim.bottom
    if (width < 10 || height < 10) {
      throw new UserError(`Those margins leave nothing on page ${index + 1}. Use smaller values.`)
    }
    const box = mapBox(view.toPage, { x: trim.left, y: trim.bottom, width, height })
    page.setCropBox(box.x, box.y, box.width, box.height)
  }
  return doc.save()
}

export const NUP_GRIDS = { 2: [1, 2], 4: [2, 2], 6: [2, 3], 9: [3, 3] } as const
export type PerSheet = keyof typeof NUP_GRIDS

/** Places several pages on each A4 sheet, for handouts and saving paper. */
export async function pagesPerSheet(bytes: Uint8Array, perSheet: PerSheet, border: boolean): Promise<Uint8Array> {
  const source = await openPdf(bytes)
  const pages = source.getPages()
  const first = visualOf(pages[0])
  const portraitPages = first.height >= first.width
  let [cols, rows]: number[] = [...NUP_GRIDS[perSheet]]
  // Grids of 2 and 6 fit portrait pages best on a landscape sheet, and the reverse.
  const landscapeSheet = cols === rows ? !portraitPages : portraitPages
  if (landscapeSheet && cols !== rows) [cols, rows] = [rows, cols]
  const [sheetW, sheetH] = landscapeSheet ? [841.89, 595.28] : [595.28, 841.89]
  const margin = 24
  const gap = 12
  const cellW = (sheetW - margin * 2 - gap * (cols - 1)) / cols
  const cellH = (sheetH - margin * 2 - gap * (rows - 1)) / rows

  const out = await newPdf()
  for (let i = 0; i < pages.length; i++) {
    const slot = i % perSheet
    const sheet = slot === 0 ? out.addPage([sheetW, sheetH]) : out.getPage(out.getPageCount() - 1)
    const page = pages[i]
    const view = visualOf(page)
    const box = page.getCropBox()
    const scale = Math.min(cellW / view.width, cellH / view.height)
    const x = margin + (slot % cols) * (cellW + gap) + (cellW - view.width * scale) / 2
    const y = sheetH - margin - cellH - Math.floor(slot / cols) * (cellH + gap) + (cellH - view.height * scale) / 2
    // Pages with no content stream can't be embedded, and have nothing to show.
    if (page.node.Contents()) {
      const embedded = await out.embedPage(
        page,
        { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height },
        [1, 0, 0, 1, 0, 0],
      )
      sheet.pushOperators(
        pushGraphicsState(),
        concatTransformationMatrix(scale, 0, 0, scale, x, y),
        concatTransformationMatrix(...view.fromPage),
      )
      sheet.drawPage(embedded, { x: 0, y: 0, xScale: 1, yScale: 1 })
      sheet.pushOperators(popGraphicsState())
    }
    if (border) {
      sheet.drawRectangle({ x, y, width: view.width * scale, height: view.height * scale, borderWidth: 0.5, borderColor: rgb(0.35, 0.35, 0.35) })
    }
  }
  return out.save()
}
