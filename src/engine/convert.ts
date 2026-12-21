import type { PDFImage } from '@cantoo/pdf-lib'
import { jpegOrientation, wrapText } from './convert.pure'
import { newPdf } from './document'
import { canvasBytes, releaseCanvas, renderPage, withRenderDoc, type RenderPage } from './render'
import { canEncode, CSS_FONTS, TextPainter, type TextStyle } from './text'
import { toLines, toParagraphs } from './textLayout'
import { baseName, UserError, type OutputFile, type Progress } from './types'

export async function pdfToImages(
  bytes: Uint8Array, name: string, indexes: number[],
  { format, dpi }: { format: 'png' | 'jpeg'; dpi: number }, progress?: Progress,
): Promise<OutputFile[]> {
  return withRenderDoc(bytes, async (doc) => {
    const files: OutputFile[] = []
    const digits = String(doc.numPages).length
    for (const [i, index] of indexes.entries()) {
      progress?.(i / indexes.length, `Page ${i + 1} of ${indexes.length}`)
      const { canvas } = await renderPage(await doc.getPage(index + 1), dpi / 72)
      files.push({
        name: `${baseName(name)}-${String(index + 1).padStart(digits, '0')}.${format === 'png' ? 'png' : 'jpg'}`,
        bytes: await canvasBytes(canvas, `image/${format}`, 0.92),
        type: `image/${format}`,
      })
      releaseCanvas(canvas)
    }
    return files
  })
}

async function pageLines(page: RenderPage) {
  const { items } = await page.getTextContent()
  return toLines(items.flatMap((item) => {
    if (!('str' in item)) return []
    const [a, b, , , x, y] = item.transform as number[]
    return [{ str: item.str, x, y, width: item.width, size: Math.hypot(a, b) || item.height, eol: item.hasEOL }]
  }))
}

/** Returns the text of each page. */
export async function pdfToText(bytes: Uint8Array, progress?: Progress): Promise<string[]> {
  return withRenderDoc(bytes, async (doc) => {
    const pages: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      progress?.((i - 1) / doc.numPages)
      pages.push((await pageLines(await doc.getPage(i))).map((line) => line.text).join('\n'))
    }
    return pages
  })
}

/** Makes an editable Word file with the PDF's text and headings. Layout and images are not kept. */
export async function pdfToWord(bytes: Uint8Array, progress?: Progress): Promise<Uint8Array> {
  const { Document, HeadingLevel, Packer, Paragraph, TextRun } = await import('docx')
  const pages = await withRenderDoc(bytes, async (doc) => {
    const result = []
    for (let i = 1; i <= doc.numPages; i++) {
      progress?.((i - 1) / doc.numPages, `Page ${i} of ${doc.numPages}`)
      result.push(toParagraphs(await pageLines(await doc.getPage(i))))
    }
    return result
  })
  if (pages.every((page) => page.length === 0)) {
    throw new UserError('This PDF has no text to convert. If it is a scan, run "Make scan searchable" first.')
  }
  // The size used for most characters is the body text; clearly larger text is a heading.
  const usage = new Map<number, number>()
  for (const { size, text } of pages.flat()) {
    usage.set(Math.round(size), (usage.get(Math.round(size)) ?? 0) + text.length)
  }
  const body = [...usage].sort((a, b) => b[1] - a[1])[0][0]
  const children = pages.flatMap((page, pageIndex) => page.map(({ text, size }, i) => {
    const ratio = size / body
    const heading = ratio > 1.6 ? HeadingLevel.HEADING_1 : ratio > 1.2 ? HeadingLevel.HEADING_2 : undefined
    return new Paragraph({
      heading,
      pageBreakBefore: pageIndex > 0 && i === 0,
      spacing: { after: 120 },
      children: [new TextRun({ text, size: Math.max(12, Math.round(size * 2)) })],
    })
  }))
  const blob = await Packer.toBlob(new Document({ sections: [{ children }] }))
  return new Uint8Array(await blob.arrayBuffer())
}

export type PageSize = 'fit' | 'a4' | 'letter'
const SIZES = { a4: [595.28, 841.89], letter: [612, 792] } as const

export async function imagesToPdf(
  images: { name: string; bytes: Uint8Array; type: string }[],
  { size, margin }: { size: PageSize; margin: number }, progress?: Progress,
): Promise<Uint8Array> {
  const doc = await newPdf()
  for (const [i, file] of images.entries()) {
    progress?.(i / images.length, file.name)
    let image: PDFImage
    if (file.type === 'image/png') image = await doc.embedPng(file.bytes)
    else if (file.type === 'image/jpeg' && jpegOrientation(file.bytes) === 1) image = await doc.embedJpg(file.bytes)
    else image = await doc.embedPng(await imageToPng(file))
    // At 96 pixels per inch an image keeps its on-screen size.
    const natural = [image.width * 0.75, image.height * 0.75]
    let [pageW, pageH]: number[] = size === 'fit' ? natural.map((side) => side + margin * 2) : [...SIZES[size]]
    if (size !== 'fit' && image.width > image.height) [pageW, pageH] = [pageH, pageW]
    const scale = size === 'fit' ? 0.75 : Math.min((pageW - margin * 2) / image.width, (pageH - margin * 2) / image.height)
    const [width, height] = [image.width * scale, image.height * scale]
    doc.addPage([pageW, pageH]).drawImage(image, { x: (pageW - width) / 2, y: (pageH - height) / 2, width, height })
  }
  return doc.save()
}

/** Redraws any image the browser can open as PNG, applying its camera rotation. */
export async function imageToPng(file: { name: string; bytes: Uint8Array; type: string }): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.type }))
  try {
    const element = new Image()
    element.src = url
    await element.decode().catch(() => {
      throw new UserError(`${file.name} can't be opened as an image in this browser. Save it as PNG or JPG first.`)
    })
    const canvas = document.createElement('canvas')
    // SVG files can have no size of their own.
    canvas.width = element.naturalWidth || 1000
    canvas.height = element.naturalHeight || 1000
    canvas.getContext('2d')!.drawImage(element, 0, 0, canvas.width, canvas.height)
    return await canvasBytes(canvas, 'image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function textToPdf(text: string, style: TextStyle & { size: number; page: 'a4' | 'letter' }): Promise<Uint8Array> {
  if (!text.trim()) throw new UserError('Type or paste some text first.')
  const doc = await newPdf()
  const painter = new TextPainter(doc)
  const font = await painter.font(style)
  const ctx = document.createElement('canvas').getContext('2d')!
  ctx.font = `${style.bold ? 'bold ' : ''}${style.size}px ${CSS_FONTS[style.font]}`
  const measure = (value: string) =>
    canEncode(font, value) ? font.widthOfTextAtSize(value, style.size) : ctx.measureText(value).width
  const [width, height] = SIZES[style.page]
  const margin = 64
  const leading = style.size * 1.45
  let page = doc.addPage([width, height])
  let y = height - margin - style.size
  for (const line of wrapText(text.replace(/\r\n?/g, '\n').replaceAll('\t', '    '), width - margin * 2, measure)) {
    if (y < margin) {
      page = doc.addPage([width, height])
      y = height - margin - style.size
    }
    if (line.trim()) painter.draw(page, await painter.prepare(line, style), line, style, margin, y)
    y -= leading
  }
  return doc.save()
}
