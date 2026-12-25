import { BlendMode, degrees, LineCapStyle, PDFArray, PDFDict, PDFHexString, PDFName, PDFString, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib'
import { openPdf } from './document'
import { fontHas, FontShelf, type Family, type FontLoader, loadFont } from './fonts'
import { applyMatrix, drawVisual, mapBox, visualOf } from './geometry'
import { hexColor, TextPainter } from './text'

interface Placed { id: string; page: number }
export type FieldKind = 'text' | 'multiline' | 'check' | 'radio' | 'choice' | 'signature'
/** Where a link goes: a web address, email or phone link, or a zero-based page number. */
export type LinkTarget = { url: string } | { page: number }

/** Positions are in points from the top left of the page as displayed. */
export type Item = Placed & (
  | { kind: 'text'; x: number; y: number; text: string; size: number; color: string; font: Family; bold: boolean; italic: boolean }
  | { kind: 'ink'; points: [number, number][]; color: string; width: number }
  | { kind: 'line'; x: number; y: number; x2: number; y2: number; color: string; width: number; arrow?: boolean }
  | { kind: 'rect' | 'ellipse' | 'highlight' | 'fill' | 'redact'; x: number; y: number; w: number; h: number; color: string; width: number; inside?: string }
  | { kind: 'image'; x: number; y: number; w: number; h: number; src: string }
  | { kind: 'link'; x: number; y: number; w: number; h: number; to: LinkTarget }
  | { kind: 'note'; x: number; y: number; text: string; color: string }
  | { kind: 'field'; x: number; y: number; w: number; h: number; field: FieldKind; name: string; options: string[] }
)
export type ItemKind = Item['kind']

export const LINE_HEIGHT = 1.25
const name = (key: string) => PDFName.of(key)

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

/** The three corners of an arrowhead at the end of a line. */
export function arrowHead(x: number, y: number, x2: number, y2: number, width: number): [number, number][] {
  const angle = Math.atan2(y2 - y, x2 - x)
  const length = 6 + width * 3
  const side = (turn: number): [number, number] => [x2 - length * Math.cos(angle + turn), y2 - length * Math.sin(angle + turn)]
  return [side(0.45), [x2, y2], side(-0.45)]
}

/** Accepts what people type, such as "example.com" or "me@example.com". Returns null for anything unsafe. */
export function linkUrl(text: string): string | null {
  const value = text.trim()
  if (!value) return null
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(value)) return `mailto:${value}`
  if (/^\+?[\d\s().-]{6,}$/.test(value)) return `tel:${value.replace(/[^\d+]/g, '')}`
  if (/^(https?:\/\/|mailto:|tel:)\S+$/i.test(value)) return value
  return /^[a-z][a-z0-9+.-]*:/i.test(value) || !/^[^\s/]+\.[^\s/]+/.test(value) || /\s/.test(value) ? null : `https://${value}`
}

export interface ExistingLink { page: number; x: number; y: number; w: number; h: number; to: LinkTarget }

function linkTarget(doc: PDFDocument, annotation: PDFDict): LinkTarget | null {
  const action = annotation.lookup(name('A'))
  if (action instanceof PDFDict && action.get(name('S')) === name('URI')) {
    const uri = action.lookup(name('URI'))
    return uri instanceof PDFString || uri instanceof PDFHexString ? { url: uri.decodeText() } : null
  }
  const destination = annotation.lookup(name('Dest')) ?? (action instanceof PDFDict ? action.lookup(name('D')) : undefined)
  if (!(destination instanceof PDFArray)) return null
  const page = doc.getPages().findIndex((entry) => entry.ref === destination.get(0))
  return page < 0 ? null : { page }
}

const annotationsOf = (page: PDFPage) => (page.node.Annots()?.asArray() ?? []).flatMap((ref) => {
  const dict = page.doc.context.lookup(ref)
  return dict instanceof PDFDict ? [{ ref, dict }] : []
})

/** Lists the links already in a document that can be edited. */
export function readLinks(doc: PDFDocument): ExistingLink[] {
  return doc.getPages().flatMap((page, index) => annotationsOf(page).flatMap(({ dict }) => {
    const to = dict.get(name('Subtype')) === name('Link') ? linkTarget(doc, dict) : null
    const rect = dict.lookup(name('Rect'))
    if (!to || !(rect instanceof PDFArray)) return []
    const view = visualOf(page)
    const box = mapBox(view.fromPage, rect.asRectangle())
    return [{ page: index, x: box.x, y: view.height - box.y - box.height, w: box.width, h: box.height, to }]
  }))
}

interface Options {
  /** Replaces the document's links with the link items, instead of adding to them. */
  replaceLinks?: boolean
  load?: FontLoader
}

export async function applyItems(bytes: Uint8Array, items: Item[], { replaceLinks = false, load = loadFont }: Options = {}): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  const painter = new TextPainter(doc)
  const shelf = new FontShelf(doc, load)
  if (replaceLinks) {
    for (const page of doc.getPages()) {
      for (const { ref, dict } of annotationsOf(page)) {
        if (dict.get(name('Subtype')) !== name('Link') || !linkTarget(doc, dict)) continue
        const list = page.node.Annots()!
        list.remove(list.asArray().indexOf(ref))
      }
    }
  }
  for (const item of items) {
    const page = doc.getPage(item.page)
    const { height } = visualOf(page)
    switch (item.kind) {
      case 'text': {
        for (const [i, line] of item.text.split('\n').entries()) {
          if (!line.trim()) continue
          const y = height - item.y - item.size * (0.85 + i * LINE_HEIGHT)
          let font = await shelf.get({ family: item.font, bold: item.bold, italic: item.italic })
          if (!fontHas(font, line)) font = await shelf.get({ family: 'bengali', bold: item.bold, italic: false })
          if (fontHas(font, line)) {
            drawVisual(page, () => page.drawText(line, { x: item.x, y, size: item.size, font, color: hexColor(item.color) }))
          } else {
            // Any other script is drawn by the browser and placed as a picture.
            const style = { font: 'sans', bold: item.bold, size: item.size, color: item.color } as const
            const run = await painter.asImage(line, style)
            drawVisual(page, () => painter.draw(page, run, line, style, item.x, y))
          }
        }
        break
      }
      case 'ink':
        drawVisual(page, () => page.drawSvgPath(inkPath(item.points), {
          x: 0, y: height, borderColor: hexColor(item.color), borderWidth: item.width, borderLineCap: LineCapStyle.Round,
        }))
        break
      case 'line': {
        const style = { color: hexColor(item.color), thickness: item.width, lineCap: LineCapStyle.Round }
        drawVisual(page, () => {
          page.drawLine({ start: { x: item.x, y: height - item.y }, end: { x: item.x2, y: height - item.y2 }, ...style })
          if (!item.arrow) return
          const [a, tip, b] = arrowHead(item.x, item.y, item.x2, item.y2, item.width)
          for (const [x, y] of [a, b]) page.drawLine({ start: { x: tip[0], y: height - tip[1] }, end: { x, y: height - y }, ...style })
        })
        break
      }
      case 'image': {
        const image = item.src.startsWith('data:image/jpeg') ? await doc.embedJpg(item.src) : await doc.embedPng(item.src)
        drawVisual(page, () => page.drawImage(image, { x: item.x, y: height - item.y - item.h, width: item.w, height: item.h }))
        break
      }
      case 'ellipse':
        drawVisual(page, () => page.drawEllipse({
          x: item.x + item.w / 2, y: height - item.y - item.h / 2, xScale: item.w / 2, yScale: item.h / 2,
          borderColor: hexColor(item.color), borderWidth: item.width, ...(item.inside && { color: hexColor(item.inside) }),
        }))
        break
      case 'link': addLink(doc, page, item, item.to); break
      case 'note': addNote(doc, page, item); break
      case 'field': addField(doc, page, item); break
      default: {
        const solid = item.kind !== 'rect'
        drawVisual(page, () => page.drawRectangle({
          x: item.x, y: height - item.y - item.h, width: item.w, height: item.h,
          ...(solid
            ? { color: hexColor(item.color), blendMode: item.kind === 'highlight' ? BlendMode.Multiply : BlendMode.Normal }
            : { borderColor: hexColor(item.color), borderWidth: item.width, ...(item.inside && { color: hexColor(item.inside) }) }),
        }))
      }
    }
  }
  return doc.save()
}

/** An item's box in the page's own coordinates. */
function pageBox(page: PDFPage, { x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const view = visualOf(page)
  return mapBox(view.toPage, { x, y: view.height - y - h, width: w, height: h })
}

function addLink(doc: PDFDocument, page: PDFPage, box: { x: number; y: number; w: number; h: number }, to: LinkTarget) {
  const { x, y, width, height } = pageBox(page, box)
  const target = 'url' in to
    ? { A: { Type: 'Action', S: 'URI', URI: PDFString.of(to.url) } }
    : { Dest: [doc.getPage(Math.min(to.page, doc.getPageCount() - 1)).ref, 'Fit'] }
  page.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x, y, x + width, y + height], Border: [0, 0, 0], ...target })))
}

function addNote(doc: PDFDocument, page: PDFPage, item: Extract<Item, { kind: 'note' }>) {
  const { x, y, width, height } = pageBox(page, { x: item.x, y: item.y, w: 22, h: 22 })
  const { red, green, blue } = hexColor(item.color)
  page.node.addAnnot(doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Text', Rect: [x, y, x + width, y + height], Name: 'Comment', F: 28, C: [red, green, blue],
    Contents: PDFHexString.fromText(item.text), T: PDFHexString.fromText('Bindery'),
  })))
}

function addField(doc: PDFDocument, page: PDFPage, item: Extract<Item, { kind: 'field' }>) {
  const form = doc.getForm()
  const box = pageBox(page, item)
  const turn = ((page.getRotation().angle % 360) + 360) % 360
  // A widget is placed upright and then turned about its corner to match the page.
  const view = visualOf(page)
  const [x, y] = applyMatrix(view.toPage, item.x, view.height - item.y - item.h)
  const place = { x: turn ? x : box.x, y: turn ? y : box.y, width: item.w, height: item.h, rotate: degrees(turn), borderWidth: 1, borderColor: hexColor('#5b6b66'), backgroundColor: hexColor('#ffffff') }
  const taken = (field: string) => form.getFields().some((entry) => entry.getName() === field)
  const wanted = item.name.replaceAll('.', ' ').trim() || 'Field'
  if (item.field === 'radio') {
    const existing = form.getFields().find((entry) => entry.getName() === wanted)
    const group = existing && 'addOptionToPage' in existing ? form.getRadioGroup(wanted) : form.createRadioGroup(existing ? `${wanted} choice` : wanted)
    let option = item.options[0]?.trim() || 'Option'
    while (group.getOptions().includes(option)) option += ' '
    return group.addOptionToPage(option, page, place)
  }
  let unique = wanted
  for (let i = 2; taken(unique); i++) unique = `${wanted} ${i}`
  switch (item.field) {
    case 'check': return form.createCheckBox(unique).addToPage(page, place)
    case 'choice': {
      const list = form.createDropdown(unique)
      list.addOptions(item.options.filter(Boolean))
      return list.addToPage(page, place)
    }
    case 'signature': {
      const { context } = doc
      const ref = context.register(context.obj({
        Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFHexString.fromText(unique), F: 4, P: page.ref,
        Rect: [box.x, box.y, box.x + box.width, box.y + box.height], MK: { BC: [0.36, 0.42, 0.4] },
      }))
      form.acroForm.addField(ref)
      return page.node.addAnnot(ref)
    }
    default: {
      const field = form.createTextField(unique)
      if (item.field === 'multiline') field.enableMultiline()
      field.addToPage(page, place)
      field.setFontSize(Math.min(12, item.h * 0.6))
    }
  }
}
