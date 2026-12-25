import { degrees } from '@cantoo/pdf-lib'
import { openPdf } from './document'
import { drawVisual, visualOf } from './geometry'
import { TextPainter, type TextStyle } from './text'
import { UserError } from './types'

export interface WatermarkOptions extends TextStyle {
  text: string
  opacity: number
  angle: number
  tiled: boolean
}

export async function addWatermark(bytes: Uint8Array, indexes: number[], options: WatermarkOptions): Promise<Uint8Array> {
  const text = options.text.trim()
  if (!text) throw new UserError('Enter the watermark text.')
  const doc = await openPdf(bytes)
  const painter = new TextPainter(doc)
  const run = await painter.prepare(text, options)
  const rad = (options.angle * Math.PI) / 180
  // Offset from the middle of the text to the start of its baseline.
  const dx = -(run.width / 2) * Math.cos(rad) + options.size * 0.35 * Math.sin(rad)
  const dy = -(run.width / 2) * Math.sin(rad) - options.size * 0.35 * Math.cos(rad)

  for (const index of indexes) {
    const page = doc.getPage(index)
    drawVisual(page, ({ width, height }) => {
      const stamp = (x: number, y: number) =>
        painter.draw(page, run, text, options, x + dx, y + dy, { opacity: options.opacity, angle: options.angle })
      if (!options.tiled) return stamp(width / 2, height / 2)
      const stepX = run.width * 0.9 + options.size * 2
      const stepY = Math.max(options.size * 4, run.width * Math.abs(Math.sin(rad)) * 0.8)
      for (let y = 0, row = 0; y <= height + stepY; y += stepY, row++) {
        for (let x = row % 2 ? stepX / 2 : 0; x <= width + stepX; x += stepX) stamp(x, y)
      }
    })
  }
  return doc.save()
}

export interface ImageWatermarkOptions { src: string; opacity: number; angle: number; tiled: boolean; /** Share of the page's width, from 0 to 1. */ size: number }

export async function addImageWatermark(bytes: Uint8Array, indexes: number[], options: ImageWatermarkOptions): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  const image = await doc.embedPng(options.src)
  const rad = (options.angle * Math.PI) / 180
  for (const index of indexes) {
    const page = doc.getPage(index)
    drawVisual(page, ({ width, height }) => {
      const w = width * options.size
      const h = w * (image.height / image.width)
      // Images turn about their corner, so work back from the middle
      const stamp = (x: number, y: number) => page.drawImage(image, {
        x: x - (w / 2) * Math.cos(rad) + (h / 2) * Math.sin(rad), y: y - (w / 2) * Math.sin(rad) - (h / 2) * Math.cos(rad),
        width: w, height: h, rotate: degrees(options.angle), opacity: options.opacity,
      })
      if (!options.tiled) return stamp(width / 2, height / 2)
      const [stepX, stepY] = [w * 1.5, Math.max(h, w * 0.6) * 1.5]
      for (let y = stepY / 2, row = 0; y < height + stepY / 2; y += stepY, row++) for (let x = row % 2 ? 0 : stepX / 2; x < width + stepX / 2; x += stepX) stamp(x, y)
    })
  }
  return doc.save()
}

export type Position = `${'top' | 'bottom'}-${'left' | 'center' | 'right'}`
export interface NumberOptions extends TextStyle {
  /** {n} is the page number and {total} is the last number. */
  template: string
  position: Position
  start: number
  margin: number
  /** Pads numbers with zeros to this many digits, as in Bates numbering. */
  digits?: number
}

export async function addPageNumbers(bytes: Uint8Array, indexes: number[], options: NumberOptions): Promise<Uint8Array> {
  if (!options.template.trim()) throw new UserError('Enter the text to add, such as {n}.')
  const doc = await openPdf(bytes)
  const painter = new TextPainter(doc)
  const [vertical, horizontal] = options.position.split('-')
  const total = options.start + indexes.length - 1
  for (const [i, index] of indexes.entries()) {
    const page = doc.getPage(index)
    const text = options.template.replaceAll('{n}', String(options.start + i).padStart(options.digits ?? 0, '0')).replaceAll('{total}', String(total))
    const run = await painter.prepare(text, options)
    const { width, height } = visualOf(page)
    const x = { left: options.margin, center: (width - run.width) / 2, right: width - options.margin - run.width }[horizontal]!
    const y = vertical === 'top' ? height - options.margin - options.size * 0.75 : options.margin
    drawVisual(page, () => painter.draw(page, run, text, options, x, y))
  }
  return doc.save()
}
