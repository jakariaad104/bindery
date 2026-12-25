import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib'
import { closestFace, type Face } from '../fonts'
import { applyMatrix, visualOf, type Box, type Matrix, type VisualPage } from '../geometry'
import { parseContent, type Op } from './lexer'

export const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
]
export function invert([a, b, c, d, e, f]: Matrix): Matrix | null {
  const det = a * d - b * c
  if (Math.abs(det) < 1e-12) return null
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det]
}

/** The page's own stream, or a Form XObject drawn by it. */
export interface Container { id: string; data: Uint8Array; ops: Op[]; resources: PDFDict; parent?: { container: Container; name: string }; stream?: PDFRawStream }

export interface FontInfo { key: string; resource: string; name: string; face: Face; glyphs: Map<string, { code: Uint8Array; width: number }> }

export interface TextState {
  ctm: Matrix
  font: FontInfo | null
  size: number
  charSpace: number
  wordSpace: number
  scale: number
  leading: number
  rise: number
  mode: number
  /** The instructions that set the fill color, kept as written. */
  fill: string
  color: string
}
/** Everything known about the moment a piece of text is shown. */
export interface Show { container: Container; op: number; state: TextState; tlm: Matrix; offset: number; glyphs: Glyph[]; codeLength: number }
export interface Glyph {
  show: Show
  index: number
  code: Uint8Array
  text: string
  /** Width in thousandths of the text size. */
  width: number
  /** How far this moves the text position, in unscaled text units. */
  advance: number
  /** Text space to page space, with the origin at this glyph. */
  matrix: Matrix
}

export interface Line {
  id: number
  text: string
  /** Position in points from the top left of the page as displayed. */
  box: Box
  angle: number
  size: number
  color: string
  face: Face
  fontName: string
  /** One entry per character of `text`. A null is a space the PDF only implied with a gap. */
  chars: (Glyph | null)[]
  glyphs: Glyph[]
}
export interface PageImage { id: number; box: Box; container: Container; op: number; ctm: Matrix }
export interface PageContent { view: VisualPage; lines: Line[]; images: PageImage[]; root: Container }

/** What pdf.js decoded for each "show text" instruction, in order. */
export type Decoded = { text: string; width: number }[]

const name = (key: string) => PDFName.of(key)
const numbers = (op: Op) => op.args.map((arg) => (arg.t === 'num' ? arg.v : 0))
const SHOWS = new Set(['Tj', 'TJ', "'", '"'])

export function readContents(page: PDFPage): Uint8Array {
  const contents = page.node.Contents()
  const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => page.doc.context.lookup(ref)) : contents ? [contents] : []
  const parts = streams.map((stream) => (stream instanceof PDFRawStream ? decodePDFRawStream(stream).decode() : stream instanceof PDFStream ? stream.getContents() : new Uint8Array()))
  // Instructions may not run together where one stream ends and the next begins.
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length + 1, 0)).fill(10)
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length + 1 }
  return out
}

/** Follows a page's instructions the way a PDF reader does, noting where every glyph and image lands. */
export function readPage(doc: PDFDocument, page: PDFPage, decoded: Decoded[]): PageContent {
  const data = readContents(page)
  const root: Container = { id: 'page', data, ops: parseContent(data), resources: page.node.Resources() ?? doc.context.obj({}) }
  const shows: Show[] = []
  const images: PageImage[] = []
  const fonts = new Map<string, FontInfo>()
  const view = visualOf(page)
  let next = 0

  function fontFor(container: Container, resource: string): FontInfo {
    const dict = container.resources.lookupMaybe(name('Font'), PDFDict)
    const ref = dict?.get(name(resource))
    const key = ref instanceof PDFRef ? ref.toString() : `${container.id}/${resource}`
    let info = fonts.get(key)
    if (!info) {
      const font = dict?.lookup(name(resource))
      let base = ''
      let flags = 0
      if (font instanceof PDFDict) {
        const inner = font.lookup(name('DescendantFonts'))
        const leaf = inner instanceof PDFArray ? inner.lookup(0) : font
        base = String(font.lookup(name('BaseFont')) ?? '').slice(1)
        const descriptor = leaf instanceof PDFDict ? leaf.lookup(name('FontDescriptor')) : undefined
        const raw = descriptor instanceof PDFDict ? descriptor.lookup(name('Flags')) : undefined
        flags = raw instanceof PDFNumber ? raw.asNumber() : 0
      }
      info = { key, resource, name: base, face: closestFace(base, flags), glyphs: new Map() }
      fonts.set(key, info)
    }
    return { ...info, resource }
  }

  function walk(container: Container, start: TextState, depth: number) {
    let state = start
    const stack: TextState[] = []
    let tlm: Matrix = [1, 0, 0, 1, 0, 0]
    let offset = 0
    const newLine = (x: number, y: number) => { tlm = multiply([1, 0, 0, 1, x, y], tlm); offset = 0 }

    container.ops.forEach((op, index) => {
      const n = numbers(op)
      const [first] = op.args
      switch (op.name) {
        case 'q': stack.push(state); return
        case 'Q': state = stack.pop() ?? state; return
        case 'cm': if (n.length === 6) state = { ...state, ctm: multiply(n as Matrix, state.ctm) }; return
        case 'BT': tlm = [1, 0, 0, 1, 0, 0]; offset = 0; return
        case 'Tf': if (first?.t === 'name') state = { ...state, font: fontFor(container, first.v), size: n[1] }; return
        case 'Tc': state = { ...state, charSpace: n[0] }; return
        case 'Tw': state = { ...state, wordSpace: n[0] }; return
        case 'Tz': state = { ...state, scale: n[0] / 100 }; return
        case 'TL': state = { ...state, leading: n[0] }; return
        case 'Ts': state = { ...state, rise: n[0] }; return
        case 'Tr': state = { ...state, mode: n[0] }; return
        case 'Td': newLine(n[0], n[1]); return
        case 'TD': state = { ...state, leading: -n[1] }; newLine(n[0], n[1]); return
        case 'Tm': if (n.length === 6) { tlm = n as Matrix; offset = 0 } return
        case 'T*': newLine(0, -state.leading); return
        case 'g': case 'rg': case 'k': {
          state = { ...state, fill: `${n.map(String).join(' ')} ${op.name}`, color: toHex(op.name === 'g' ? [n[0], n[0], n[0]] : op.name === 'rg' ? n : fromCmyk(n)) }
          return
        }
        case 'cs': if (first?.t === 'name') state = { ...state, fill: `/${first.v} cs`, color: '#000000' }; return
        case 'sc': case 'scn': {
          const space = /^\/\S+ cs/.exec(state.fill)?.[0] ?? ''
          const values = op.args.map((arg) => (arg.t === 'name' ? `/${arg.v}` : arg.t === 'num' ? String(arg.v) : '')).join(' ')
          const color = n.length === 1 ? [n[0], n[0], n[0]] : n.length === 3 ? n : n.length === 4 ? fromCmyk(n) : [0, 0, 0]
          state = { ...state, fill: `${space} ${values} ${op.name}`.trim(), color: toHex(color) }
          return
        }
        case 'gs': {
          const settings = first?.t === 'name' ? container.resources.lookupMaybe(name('ExtGState'), PDFDict)?.lookup(name(first.v)) : undefined
          const font = settings instanceof PDFDict ? settings.lookup(name('Font')) : undefined
          if (font) state = { ...state, font: null } // Fonts set this way have no name to refer back to
          return
        }
        case 'Do': if (first?.t === 'name') drawObject(first.v, index); return
      }
      if (!SHOWS.has(op.name)) return
      if (op.name === "'" || op.name === '"') {
        if (op.name === '"') state = { ...state, wordSpace: n[0], charSpace: n[1] }
        newLine(0, -state.leading)
      }
      const parts = op.name === 'TJ' ? (first?.t === 'arr' ? first.v : []) : op.args.slice(-1)
      const bytes = parts.reduce((sum, part) => sum + (part.t === 'str' ? part.v.length : 0), 0)
      const glyphInfo = decoded[next++]
      const codeLength = glyphInfo?.length && bytes % glyphInfo.length === 0 ? bytes / glyphInfo.length : 0
      const show: Show = { container, op: index, state, tlm, offset, glyphs: [], codeLength }
      const readable = (codeLength === 1 || codeLength === 2) && state.font
      let count = 0
      for (const part of parts) {
        if (part.t === 'num') offset -= (part.v / 1000) * state.size * state.scale
        if (part.t !== 'str' || !readable) continue
        for (let i = 0; i < part.v.length; i += codeLength) {
          const code = part.v.slice(i, i + codeLength)
          const { text, width } = glyphInfo[count]
          const gap = state.charSpace + (codeLength === 1 && code[0] === 32 ? state.wordSpace : 0)
          const advance = ((width / 1000) * state.size + gap) * state.scale
          const matrix = multiply(multiply([1, 0, 0, 1, offset, state.rise], tlm), state.ctm)
          show.glyphs.push({ show, index: count, code, text, width, advance, matrix })
          state.font!.glyphs.set(text, { code, width })
          offset += advance
          count++
        }
      }
      if (readable) shows.push(show)
    })

    function drawObject(resource: string, index: number) {
      const stream = container.resources.lookupMaybe(name('XObject'), PDFDict)?.lookup(name(resource))
      if (!(stream instanceof PDFRawStream)) return
      const kind = stream.dict.lookup(name('Subtype'))
      if (kind === name('Image')) {
        images.push({ id: images.length, box: boxOf(view, [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => applyMatrix(state.ctm, x, y))), container, op: index, ctm: state.ctm })
      } else if (kind === name('Form') && depth < 8) {
        const inner = decodePDFRawStream(stream).decode()
        const matrix = stream.dict.lookupMaybe(name('Matrix'), PDFArray)?.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0))
        walk({
          id: `${container.id}/${index}`, data: inner, ops: parseContent(inner), stream, parent: { container, name: resource },
          resources: stream.dict.lookupMaybe(name('Resources'), PDFDict) ?? container.resources,
        }, { ...state, ctm: matrix?.length === 6 ? multiply(matrix as Matrix, state.ctm) : state.ctm }, depth + 1)
      }
    }
  }

  walk(root, { ctm: [1, 0, 0, 1, 0, 0], font: null, size: 0, charSpace: 0, wordSpace: 0, scale: 1, leading: 0, rise: 0, mode: 0, fill: '0 g', color: '#000000' }, 0)
  return { view, lines: toLines(shows.flatMap((show) => show.glyphs), view), images, root }
}

const toHex = (rgb: number[]) => `#${rgb.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v || 0)) * 255).toString(16).padStart(2, '0')).join('')}`
const fromCmyk = ([c, m, y, k]: number[]) => [c, m, y].map((v) => (1 - v) * (1 - k))

function boxOf(view: VisualPage, points: [number, number][]): Box {
  const shown = points.map(([x, y]) => applyMatrix(view.fromPage, x, y))
  const xs = shown.map(([x]) => x)
  const ys = shown.map(([, y]) => view.height - y)
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/** The size of a glyph on the page, and the direction its line runs. */
export function metrics(glyph: Glyph) {
  const { matrix, show: { state } } = glyph
  const along = Math.hypot(matrix[0], matrix[1]) || 1e-9
  const up = Math.hypot(matrix[2], matrix[3])
  return { size: state.size * up, ux: matrix[0] / along, uy: matrix[1] / along, advance: glyph.advance * along, along, up }
}

function toLines(glyphs: Glyph[], view: VisualPage): Line[] {
  interface Item { glyph: Glyph; s: number; t: number; size: number; advance: number; ux: number; uy: number }
  const rows: { angle: number; t: number; size: number; container: Container; items: Item[] }[] = []
  for (const glyph of glyphs) {
    if (glyph.show.state.mode === 3 || !glyph.text) continue // Invisible text, such as the layer behind a scan
    const m = metrics(glyph)
    if (!(m.size > 0.5)) continue
    const [x, y] = [glyph.matrix[4], glyph.matrix[5]]
    const item = { glyph, s: x * m.ux + y * m.uy, t: -x * m.uy + y * m.ux, size: m.size, advance: m.advance, ux: m.ux, uy: m.uy }
    const angle = Math.round((Math.atan2(m.uy, m.ux) * 180) / Math.PI)
    let row = rows.findLast((entry) => entry.angle === angle && entry.container === glyph.show.container && Math.abs(entry.t - item.t) < Math.min(entry.size, m.size) * 0.2)
    if (!row) rows.push((row = { angle, t: item.t, size: m.size, container: glyph.show.container, items: [] }))
    row.items.push(item)
  }

  const lines: Line[] = []
  for (const row of rows) {
    row.items.sort((a, b) => a.s - b.s)
    let group: Item[] = []
    const finish = () => {
      // Spaces at either end aren't worth selecting
      while (group.length && !group[0].glyph.text.trim()) group.shift()
      while (group.length && !group.at(-1)!.glyph.text.trim()) group.pop()
      if (group.length) lines.push(makeLine(group))
      group = []
    }
    for (const item of row.items) {
      const last = group.at(-1)
      // A wide gap means a new column or table cell
      if (last && item.s - (last.s + last.advance) > Math.max(last.size, item.size) * 1.1) finish()
      group.push(item)
    }
    finish()
  }

  function makeLine(items: Item[]): Line {
    const chars: (Glyph | null)[] = []
    let text = ''
    items.forEach((item, i) => {
      const last = items[i - 1]
      if (last && item.s - (last.s + last.advance) > item.size * 0.17 && !/\s$/.test(text) && !/^\s/.test(item.glyph.text)) {
        text += ' '
        chars.push(null)
      }
      // Ligatures decode to several characters, which all belong to one glyph
      for (const character of item.glyph.text) { text += character; for (let k = 0; k < character.length; k++) chars.push(item.glyph) }
    })
    const [first, last] = [items[0], items.at(-1)!]
    const size = Math.max(...items.map((item) => item.size))
    const corner = (s: number, t: number): [number, number] => [s * first.ux - t * first.uy, s * first.uy + t * first.ux]
    const [s0, s1] = [first.s, last.s + last.advance]
    const { state } = first.glyph.show
    const turn = Math.atan2(view.fromPage[1] * first.ux + view.fromPage[3] * first.uy, view.fromPage[0] * first.ux + view.fromPage[2] * first.uy)
    return {
      id: 0, text, chars, glyphs: items.map((item) => item.glyph), size, color: state.color, face: state.font!.face, fontName: state.font!.name.replace(/^[A-Z]{6}\+/, ''),
      angle: Math.round((turn * 180) / Math.PI),
      box: boxOf(view, [corner(s0, first.t - size * 0.24), corner(s1, first.t - size * 0.24), corner(s0, first.t + size * 0.88), corner(s1, first.t + size * 0.88)]),
    }
  }
  lines.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)
  return lines.map((line, id) => ({ ...line, id }))
}
