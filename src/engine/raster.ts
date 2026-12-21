import { decodePDFRawStream, PDFArray, PDFName, PDFNumber, PDFRawStream, type PDFDict, type PDFDocument } from '@cantoo/pdf-lib'
import { newPdf, openPdf } from './document'
import type { Box } from './geometry'
import { canvasBytes, releaseCanvas, renderPage, withRenderDoc } from './render'
import { UserError, type Progress } from './types'

interface RasterOptions {
  dpi: number
  quality: number
  gray?: boolean
  /** Draws on each page before it is saved. Coordinates are points from the top left. */
  paint?: (ctx: CanvasRenderingContext2D, index: number) => void
}

/** Rebuilds a PDF with every page as a single image. */
export async function rasterizePdf(bytes: Uint8Array, options: RasterOptions, progress?: Progress): Promise<Uint8Array> {
  const out = await newPdf()
  await withRenderDoc(bytes, async (doc) => {
    for (let i = 0; i < doc.numPages; i++) {
      progress?.(i / doc.numPages, `Page ${i + 1} of ${doc.numPages}`)
      const { canvas, scale, width, height } = await renderPage(await doc.getPage(i + 1), options.dpi / 72)
      const ctx = canvas.getContext('2d')!
      if (options.gray) toGray(ctx)
      if (options.paint) {
        ctx.setTransform(scale, 0, 0, scale, 0, 0)
        options.paint(ctx, i)
      }
      const image = await out.embedJpg(await canvasBytes(canvas, 'image/jpeg', options.quality))
      releaseCanvas(canvas)
      out.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height })
    }
  })
  return out.save()
}

function toGray(ctx: CanvasRenderingContext2D) {
  const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  const { data } = image
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
  }
  ctx.putImageData(image, 0, 0)
}

export interface Redaction { page: number; box: Box }

/**
 * Permanently removes content. Drawing a black box over text leaves the text in the
 * file, where anyone can copy it out. Pages also share fonts, images and links, so
 * removing it from one page alone can leave copies behind. Rebuilding every page as
 * an image, with the boxes burned in, leaves nothing to recover.
 */
export async function redactPdf(bytes: Uint8Array, redactions: Redaction[], progress?: Progress): Promise<Uint8Array> {
  if (redactions.length === 0) throw new UserError('Draw a box over what you want to remove first.')
  return rasterizePdf(bytes, {
    dpi: 200,
    quality: 0.88,
    paint: (ctx, index) => {
      ctx.fillStyle = '#000000'
      for (const { page, box } of redactions) {
        if (page === index) ctx.fillRect(box.x, box.y, box.width, box.height)
      }
    },
  }, progress)
}

export type CompressLevel = 'light' | 'balanced' | 'strong'
const LEVELS: Record<Exclude<CompressLevel, 'strong'>, { maxSide: number; quality: number }> = {
  light: { maxSide: 2400, quality: 0.8 },
  balanced: { maxSide: 1500, quality: 0.62 },
}

/**
 * Light and balanced shrink the images inside the PDF and leave text untouched.
 * Strong turns each page into an image. If nothing gets smaller, the original is returned.
 */
export async function compressPdf(bytes: Uint8Array, level: CompressLevel, progress?: Progress): Promise<Uint8Array> {
  let result: Uint8Array
  if (level === 'strong') {
    result = await rasterizePdf(bytes, { dpi: 110, quality: 0.55 }, progress)
  } else {
    const doc = await openPdf(bytes)
    const images = doc.context.enumerateIndirectObjects().filter(([, object]) => isImage(object))
    for (const [i, [ref, object]] of images.entries()) {
      progress?.(i / images.length, `Image ${i + 1} of ${images.length}`)
      const smaller = await shrinkImage(doc, object as PDFRawStream, LEVELS[level])
      if (smaller) doc.context.assign(ref, smaller)
    }
    result = await doc.save({ useObjectStreams: true })
  }
  return result.length < bytes.length ? result : bytes
}

const name = (key: string) => PDFName.of(key)
const isImage = (object: unknown) => object instanceof PDFRawStream && object.dict.get(name('Subtype')) === name('Image')

function channels(doc: PDFDocument, dict: PDFDict): number | undefined {
  const space = doc.context.lookup(dict.get(name('ColorSpace')))
  if (space === name('DeviceRGB')) return 3
  if (space === name('DeviceGray')) return 1
  if (space instanceof PDFArray && space.lookup(0) === name('ICCBased')) {
    const profile = space.lookup(1)
    const n = profile instanceof PDFRawStream ? profile.dict.lookup(name('N')) : undefined
    return n instanceof PDFNumber ? n.asNumber() : undefined
  }
  return undefined
}

async function shrinkImage(doc: PDFDocument, stream: PDFRawStream, { maxSide, quality }: { maxSide: number; quality: number }) {
  const { dict } = stream
  const number = (key: string) => {
    const value = dict.lookup(name(key))
    return value instanceof PDFNumber ? value.asNumber() : 0
  }
  const width = number('Width')
  const height = number('Height')
  const count = channels(doc, dict)
  // Masks, CMYK and unusual encodings are left alone: re-encoding could change how they look.
  const unusual = ['ImageMask', 'Mask', 'Decode', 'DecodeParms'].some((key) => dict.has(name(key)))
  if (unusual || (count !== 1 && count !== 3) || width * height < 10_000) return null

  let filter = dict.lookup(name('Filter'))
  if (filter instanceof PDFArray) filter = filter.size() === 1 ? filter.lookup(0) : undefined
  let source: CanvasImageSource
  try {
    if (filter === name('DCTDecode')) {
      source = await createImageBitmap(new Blob([stream.getContents() as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), { imageOrientation: 'none' as never })
    } else if (filter === name('FlateDecode') && number('BitsPerComponent') === 8) {
      source = rawToCanvas(decodePDFRawStream(stream).decode(), width, height, count)
    } else return null
  } catch {
    return null
  }

  const scale = Math.min(1, maxSide / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  const jpeg = await canvasBytes(canvas, 'image/jpeg', quality)
  const result = { width: canvas.width, height: canvas.height }
  releaseCanvas(canvas)
  if (jpeg.length > stream.getContentsSize() * 0.9) return null

  const next = dict.clone(doc.context)
  next.set(name('Filter'), name('DCTDecode'))
  next.set(name('ColorSpace'), name('DeviceRGB')) // Canvas always writes RGB JPEGs
  next.set(name('BitsPerComponent'), PDFNumber.of(8))
  next.set(name('Width'), PDFNumber.of(result.width))
  next.set(name('Height'), PDFNumber.of(result.height))
  next.set(name('Length'), PDFNumber.of(jpeg.length))
  return PDFRawStream.of(next, jpeg)
}

function rawToCanvas(raw: Uint8Array, width: number, height: number, count: number) {
  if (raw.length < width * height * count) throw new Error('Image data is incomplete')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) image.data[i * 4 + c] = raw[i * count + (count === 3 ? c : 0)]
    image.data[i * 4 + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  return canvas
}
