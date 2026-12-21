import { BlendMode, LineCapStyle } from '@cantoo/pdf-lib'
import { openPdf } from './document'
import { drawVisual, visualOf } from './geometry'
import { hexColor, TextPainter, type FontName } from './text'

interface Placed { id: string; page: number }
/** Positions are in points from the top left of the page as displayed. */
export type Item = Placed & (
  | { kind: 'text'; x: number; y: number; text: string; size: number; color: string; font: FontName; bold: boolean }
  | { kind: 'ink'; points: [number, number][]; color: string; width: number }
  | { kind: 'line'; x: number; y: number; x2: number; y2: number; color: string; width: number }
  | { kind: 'rect' | 'ellipse' | 'highlight' | 'fill' | 'redact'; x: number; y: number; w: number; h: number; color: string; width: number }
  | { kind: 'image'; x: number; y: number; w: number; h: number; src: string }
)
export type ItemKind = Item['kind']

export const LINE_HEIGHT = 1.25

/** Turns pointer samples into a smooth path, used on screen and in the PDF alike. */
export function inkPath(points: [number, number][]): string {
  const f = (n: number) => n.toFixed(2)
  if (points.length === 0) return ''
  const [[x0, y0]] = points
  if (points.length === 1) return `M${f(x0)} ${f(y0)}L${f(x0 + 0.1)} ${f(y0)}`
  let path = `M${f(x0)} ${f(y0)}`
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i]
    const [nx, ny] = points[i + 1]
    path += `Q${f(x)} ${f(y)} ${f((x + nx) / 2)} ${f((y + ny) / 2)}`
  }
  const [lx, ly] = points[points.length - 1]
  return `${path}L${f(lx)} ${f(ly)}`
}

export async function applyItems(bytes: Uint8Array, items: Item[]): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  const painter = new TextPainter(doc)
  for (const item of items) {
    const page = doc.getPage(item.page)
    const { height } = visualOf(page)
    switch (item.kind) {
      case 'text': {
        const lines = item.text.split('\n')
        for (const [i, line] of lines.entries()) {
          if (!line.trim()) continue
          const run = await painter.prepare(line, item)
          const y = height - item.y - item.size * (0.85 + i * LINE_HEIGHT)
          drawVisual(page, () => painter.draw(page, run, line, item, item.x, y))
        }
        break
      }
      case 'ink':
        drawVisual(page, () => page.drawSvgPath(inkPath(item.points), {
          x: 0, y: height, borderColor: hexColor(item.color), borderWidth: item.width, borderLineCap: LineCapStyle.Round,
        }))
        break
      case 'line':
        drawVisual(page, () => page.drawLine({
          start: { x: item.x, y: height - item.y }, end: { x: item.x2, y: height - item.y2 },
          color: hexColor(item.color), thickness: item.width, lineCap: LineCapStyle.Round,
        }))
        break
      case 'image': {
        const image = item.src.startsWith('data:image/jpeg') ? await doc.embedJpg(item.src) : await doc.embedPng(item.src)
        drawVisual(page, () => page.drawImage(image, { x: item.x, y: height - item.y - item.h, width: item.w, height: item.h }))
        break
      }
      case 'ellipse':
        drawVisual(page, () => page.drawEllipse({
          x: item.x + item.w / 2, y: height - item.y - item.h / 2, xScale: item.w / 2, yScale: item.h / 2,
          borderColor: hexColor(item.color), borderWidth: item.width,
        }))
        break
      default: {
        const solid = item.kind !== 'rect'
        drawVisual(page, () => page.drawRectangle({
          x: item.x, y: height - item.y - item.h, width: item.w, height: item.h,
          ...(solid
            ? { color: hexColor(item.color), blendMode: item.kind === 'highlight' ? BlendMode.Multiply : BlendMode.Normal }
            : { borderColor: hexColor(item.color), borderWidth: item.width }),
        }))
      }
    }
  }
  return doc.save()
}
