import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, type PDFDocument, type PDFFont, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import { fontHas, type Face, type Family, type FontShelf } from '../fonts'
import type { Box, Matrix } from '../geometry'
import { UserError } from '../types'
import { hexOf, num, spliceContent } from './lexer'
import { invert, metrics, multiply, type Container, type Glyph, type Line, type PageContent, type PageImage, type Show } from './page'

export interface TextStyleChange { family?: Family; bold?: boolean; italic?: boolean; size?: number; color?: string }
/** New text for one line, or for several lines treated as one wrapping paragraph. Empty text deletes them. */
export interface TextEdit { lines: number[]; text: string; style?: TextStyleChange; dx?: number; dy?: number }
/** A new place for an image, or null to delete it. */
export interface ImageEdit { image: number; box: Box | null }

const name = (key: string) => PDFName.of(key)

/** Joins lines into flowing text, keeping track of which glyph drew each character. */
export function joinLines(lines: Line[]): { text: string; chars: (Glyph | null)[]; line: number[] } {
  let text = ''
  const chars: (Glyph | null)[] = []
  const line: number[] = []
  lines.forEach((entry, i) => {
    if (i > 0) {
      if (/[a-z]-$/.test(text) && /^[a-z]/.test(entry.text)) { text = text.slice(0, -1); chars.pop(); line.pop() } else { text += ' '; chars.push(null); line.push(i - 1) }
    }
    text += entry.text
    chars.push(...entry.chars)
    for (let k = 0; k < entry.chars.length; k++) line.push(i)
  })
  return { text, chars, line }
}

/** One thing to draw: a glyph exactly as the PDF had it, new text in a bundled font, or a gap. */
interface Unit {
  text: string
  /** The glyph whose font, size and color this follows. */
  like: Glyph
  code?: { bytes: Uint8Array; width: number }
  face?: Face
  /** Position in the original text, used to keep the original spacing. */
  from?: number
  /** Distance to the next unit on the page. */
  advance: number
}
interface Placed { unit: Unit; row: number; s: number; font?: PDFFont }

interface OpChange { show: Show; removed: Set<number>; before: string[] }

export async function applyContentEdits(
  doc: PDFDocument, page: PDFPage, content: PageContent, shelf: FontShelf, textEdits: TextEdit[], imageEdits: ImageEdit[] = [],
) {
  const changes = new Map<Show, OpChange>()
  const replaced = new Map<Container, { op: number; text: string }[]>()
  const extraFonts = new Map<Container, Map<PDFRef, string>>()
  const changeFor = (show: Show) => {
    let change = changes.get(show)
    if (!change) changes.set(show, (change = { show, removed: new Set(), before: [] }))
    return change
  }
  const replace = (container: Container, op: number, text: string) => replaced.set(container, [...(replaced.get(container) ?? []), { op, text }])
  const useFont = (container: Container, font: PDFFont) => {
    const known = extraFonts.get(container) ?? new Map<PDFRef, string>()
    extraFonts.set(container, known)
    if (!known.has(font.ref)) known.set(font.ref, `Bindery${font.ref.objectNumber}`)
    return known.get(font.ref)!
  }

  for (const edit of textEdits) {
    const lines = edit.lines.map((id) => content.lines[id]).filter(Boolean)
    if (lines.length === 0) continue
    const glyphs = lines.flatMap((line) => line.glyphs)
    for (const glyph of glyphs) changeFor(glyph.show).removed.add(glyph.index)
    if (!edit.text.trim()) continue
    // Drawing from the first instruction in the stream keeps the text at the same depth on the page.
    const anchor = glyphs.map((glyph) => glyph.show).reduce((a, b) => (b.container === a.container && b.op < a.op ? b : a))
    const drawing = await drawText(content, lines, edit, anchor, shelf, (font) => useFont(anchor.container, font))
    changeFor(anchor).before.push(drawing)
  }

  for (const change of changes.values()) replace(change.show.container, change.show.op, writeShow(change))

  for (const { image: id, box } of imageEdits) {
    const image = content.images[id]
    if (!image) continue
    const op = image.container.ops[image.op]
    replace(image.container, image.op, box ? moveImage(content, image, box, new TextDecoder('latin1').decode(image.container.data.subarray(op.start, op.end))) : '')
  }

  write(doc, page, replaced, extraFonts)
}

async function drawText(content: PageContent, lines: Line[], edit: TextEdit, anchor: Show, shelf: FontShelf, resourceOf: (font: PDFFont) => string) {
  const style = edit.style ?? {}
  const old = joinLines(lines)
  const scale = style.size ? style.size / lines[0].size : 1
  const firstGlyph = lines[0].glyphs[0]
  const base = metrics(firstGlyph)
  const along = (glyph: Glyph) => glyph.matrix[4] * base.ux + glyph.matrix[5] * base.uy
  const across = (glyph: Glyph) => -glyph.matrix[4] * base.uy + glyph.matrix[5] * base.ux

  const units = toUnits(old, edit.text, style, lines, along)
  const fonts = new Map<Unit, PDFFont>()
  for (const unit of units) {
    const { size } = metrics(unit.like)
    if (unit.face) {
      let font = await shelf.get(unit.face)
      if (!fontHas(font, unit.text)) {
        const bengali = await shelf.get({ family: 'bengali', bold: unit.face.bold, italic: false })
        if (!fontHas(bengali, unit.text)) {
          const missing = [...unit.text].find((c) => !fontHas(font, c) && !fontHas(bengali, c))
          throw new UserError(`“${missing}” isn’t in the fonts available here. Use the Text tool to add it instead.`)
        }
        font = bengali
      }
      fonts.set(unit, font)
      unit.advance = font.widthOfTextAtSize(unit.text, 1) * size * scale * unit.like.show.state.scale
    } else unit.advance *= scale
  }

  // Wrap paragraphs to their original width. A single line may grow as long as it needs to.
  const left = Math.min(...lines.map((line) => along(line.glyphs[0])))
  const right = Math.max(...lines.map((line) => { const last = line.glyphs.at(-1)!; return along(last) + metrics(last).advance }))
  const limit = lines.length > 1 ? (right - left) * 1.01 : Infinity
  const start = along(lines[0].glyphs[0])
  const leading = lines.length > 1
    ? Math.abs(across(lines.at(-1)!.glyphs[0]) - across(firstGlyph)) / (lines.length - 1) * scale
    : lines[0].size * 1.2 * scale

  const placed: Placed[] = []
  let row = 0
  let s = start
  let word: Unit[] = []
  const flush = () => {
    const width = word.reduce((sum, unit) => sum + unit.advance, 0)
    if (s > left + 0.01 && s + width - left > limit) { row++; s = left }
    for (const unit of word) { placed.push({ unit, row, s, font: fonts.get(unit) }); s += unit.advance }
    word = []
  }
  for (const unit of units) {
    if (unit.text === '\n') { flush(); row++; s = lines.length > 1 ? left : start; continue }
    if (/^\s+$/.test(unit.text)) { flush(); placed.push({ unit, row, s, font: fonts.get(unit) }); s += unit.advance } else word.push(unit)
  }
  flush()

  // Where a point (s along the line, on some row) lands on the page
  const t0 = across(firstGlyph)
  const down = Math.sign(base.ux * firstGlyph.matrix[3] - base.uy * firstGlyph.matrix[2]) || 1
  const [mx, my] = [edit.dx ?? 0, -(edit.dy ?? 0)]
  const move = [content.view.toPage[0] * mx + content.view.toPage[2] * my, content.view.toPage[1] * mx + content.view.toPage[3] * my]
  const origin = (at: number, line: number) => {
    const t = t0 - down * line * leading
    return [at * base.ux - t * base.uy + move[0], at * base.uy + t * base.ux + move[1]]
  }

  const back = invert(anchor.state.ctm)
  if (!back) return ''
  const out: string[] = ['0 Tc 0 Tw 0 Ts']
  let run: { key: string; end: number; row: number } | null = null
  let array: string[] = []
  const close = () => { if (array.length) out.push(`[${array.join(' ')}] TJ`); array = [] }
  for (const { unit, row: line, s: at, font } of placed) {
    if (!unit.code && !font) continue // A gap needs no drawing
    const { state } = unit.like.show
    const { along: stretch } = metrics(unit.like)
    const resource = font ? resourceOf(font) : state.font!.resource
    const unitSize = state.size * state.scale * stretch * scale
    const key = [resource, state.size, state.scale, state.mode, style.color ?? state.fill, unit.like.matrix.slice(0, 4).map(num)].join('|')
    if (!run || run.key !== key || run.row !== line) {
      close()
      const linear = unit.like.matrix.slice(0, 4).map((v) => v * scale)
      const target = multiply([...linear, ...origin(at, line)] as Matrix, back)
      out.push(
        style.color ? `${rgb(style.color)} rg` : state.fill,
        `/${resource} ${num(state.size)} Tf ${num(state.scale * 100)} Tz ${state.mode} Tr`,
        `${target.map(num).join(' ')} Tm`,
      )
      run = { key, end: at, row: line }
    }
    const gap = at - run.end
    if (Math.abs(gap) > 0.001) array.push(num((-gap * 1000) / unitSize))
    if (font) {
      array.push(font.encodeText(unit.text).toString())
      run.end = at + unit.advance
    } else {
      array.push(hexOf(unit.code!.bytes))
      run.end = at + (unit.code!.width / 1000) * unitSize
    }
  }
  close()

  // Put everything back, so that whatever follows is drawn as if nothing had changed.
  const { state } = anchor
  out.push(
    state.fill, `/${state.font!.resource} ${num(state.size)} Tf`,
    `${num(state.charSpace)} Tc ${num(state.wordSpace)} Tw ${num(state.scale * 100)} Tz ${num(state.rise)} Ts ${state.mode} Tr`,
    `${anchor.tlm.map(num).join(' ')} Tm`,
  )
  if (anchor.offset) out.push(`[${num((-anchor.offset * 1000) / (state.size * state.scale))}] TJ`)
  return out.join('\n')
}

/** Matches the new text against the old, so that everything unchanged keeps its exact glyphs, fonts and spacing. */
function toUnits(old: ReturnType<typeof joinLines>, text: string, style: TextStyleChange, lines: Line[], along: (glyph: Glyph) => number): Unit[] {
  const restyled = Boolean(style.family) || style.bold !== undefined || style.italic !== undefined
  let head = 0
  while (head < Math.min(old.text.length, text.length) && old.text[head] === text[head]) head++
  let tail = 0
  while (tail < Math.min(old.text.length, text.length) - head && old.text.at(-1 - tail) === text.at(-1 - tail)) tail++

  const glyphAt = (index: number): Glyph => {
    for (let i = Math.min(index, old.chars.length - 1); i >= 0; i--) if (old.chars[i]) return old.chars[i]!
    return lines[0].glyphs[0]
  }
  const faceOf = (glyph: Glyph): Face => ({ ...glyph.show.state.font!.face, ...(style.family && { family: style.family }), ...(style.bold !== undefined && { bold: style.bold }), ...(style.italic !== undefined && { italic: style.italic }) })
  const natural = (glyph: Glyph, width = glyph.width) => {
    const { state } = glyph.show
    return ((width / 1000) * state.size + state.charSpace) * state.scale * metrics(glyph).along
  }
  const units: Unit[] = []

  const fresh = (value: string, like: Glyph, from?: number) => {
    const known = like.show.state.font!.glyphs.get(value)
    if (value === '\n') units.push({ text: value, like, advance: 0 })
    else if (known && !restyled) units.push({ text: value, like, code: { bytes: known.code, width: known.width }, from, advance: natural(like, known.width) })
    else if (/\s/.test(value)) units.push({ text: ' ', like, from, advance: metrics(like).size * 0.26 })
    else {
      // Letters that need a substitute font are kept together, so that scripts which join letters come out right.
      const last = units.at(-1)
      if (last?.face && last.like.show.state === like.show.state) last.text += value
      else units.push({ text: value, like, face: faceOf(like), advance: 0 })
    }
  }

  const keep = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      const glyph = old.chars[i]
      const span = glyph ? old.chars.slice(i, i + 8).findIndex((entry) => entry !== glyph) : 1
      const length = span < 0 ? Math.min(8, old.chars.length - i) : span
      if (glyph && !restyled && old.chars[i - 1] !== glyph && i + length <= to) {
        units.push({ text: old.text.slice(i, i + length), like: glyph, code: { bytes: glyph.code, width: glyph.width }, from: i, advance: natural(glyph) })
        i += length - 1
      } else fresh(old.text[i], glyphAt(i), i)
    }
  }
  keep(0, head)
  let at = head
  for (const { kept, removed, added } of compareWords(old.text.slice(head, old.text.length - tail), text.slice(head, text.length - tail))) {
    // Replacements look like what they replace. Insertions look like whatever comes before them.
    const like = glyphAt(removed ? at : Math.max(0, at - 1))
    for (const character of added) fresh(character, like)
    at += removed
    keep(at, at + kept)
    at += kept
  }
  keep(old.text.length - tail, old.text.length)

  // Neighbours that were neighbours before keep the distance they had, including kerning and justified spaces.
  if (!restyled) {
    const startOf = (unit: Unit) => {
      const glyph = unit.from === undefined ? null : old.chars[unit.from]
      return glyph ? along(glyph) : null
    }
    units.forEach((unit, i) => {
      const next = units[i + 1]
      if (!next || unit.from === undefined || next.from !== unit.from + unit.text.length || old.line[unit.from] !== old.line[next.from]) return
      const [a, b] = [startOf(unit), startOf(next)]
      if (a !== null && b !== null) unit.advance = b - a
      else if (a === null && b !== null) {
        const before = units[i - 1]
        const s = before && before.from !== undefined ? startOf(before) : null
        if (s !== null && before.from! + before.text.length === unit.from) unit.advance = b - s - before.advance
      }
    })
  }
  return units
}

/** Splits a change into steps: replace some characters, then keep some. Finds the longest common run of words. */
export function compareWords(before: string, after: string): { removed: number; added: string; kept: number }[] {
  const [a, b] = [before, after].map((text) => text.split(/(\s+)/).filter(Boolean))
  if (a.length * b.length > 400_000) return [{ removed: before.length, added: after, kept: 0 }]
  // lengths[i][j] is the longest match between the words from i and from j onward
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1])
  }
  const steps: { removed: number; added: string; kept: number }[] = []
  let step = { removed: 0, added: '', kept: 0 }
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { step.kept += a[i].length; i++; j++; continue }
    if (step.kept) { steps.push(step); step = { removed: 0, added: '', kept: 0 } }
    if (j >= b.length || (i < a.length && lengths[i + 1][j] >= lengths[i][j + 1])) step.removed += a[i++].length
    else step.added += b[j++]
  }
  steps.push(step)
  return steps
}

/** Rewrites a "show text" instruction without some of its glyphs, leaving gaps of exactly the same width. */
function writeShow({ show, removed, before }: OpChange): string {
  const op = show.container.ops[show.op]
  const { state } = show
  const [first] = op.args
  const parts = op.name === 'TJ' ? (first?.t === 'arr' ? first.v : []) : op.args.slice(-1)
  const out: string[] = []
  let index = 0
  for (const part of parts) {
    if (part.t === 'num') out.push(num(part.v))
    if (part.t !== 'str') continue
    let kept: number[] = []
    const flush = () => { if (kept.length) out.push(hexOf(Uint8Array.from(kept))); kept = [] }
    for (let i = 0; i < part.v.length; i += show.codeLength, index++) {
      if (removed.has(index)) {
        flush()
        out.push(num((-show.glyphs[index].advance * 1000) / (state.size * state.scale)))
      } else kept.push(...part.v.subarray(i, i + show.codeLength))
    }
    flush()
  }
  const lead = op.name === '"' ? `${num(state.wordSpace)} Tw ${num(state.charSpace)} Tc T*` : op.name === "'" ? 'T*' : ''
  return [lead, ...before, `[${out.join(' ')}] TJ`].filter(Boolean).join('\n')
}

function moveImage(content: PageContent, image: PageImage, box: Box, draw: string): string {
  const { view } = content
  const back = invert(image.ctm)
  if (!back) return draw
  // Shown position to shown position, then into page space and the image's own space
  const [sx, sy] = [box.width / (image.box.width || 1), box.height / (image.box.height || 1)]
  const [oldBottom, newBottom] = [view.height - image.box.y - image.box.height, view.height - box.y - box.height]
  const shift: Matrix = [sx, 0, 0, sy, box.x - image.box.x * sx, newBottom - oldBottom * sy]
  const target = multiply(multiply(multiply(image.ctm, view.fromPage), shift), view.toPage)
  return `q ${multiply(target, back).map(num).join(' ')} cm ${draw} Q`
}

const rgb = (hex: string) => [1, 3, 5].map((i) => num(Number.parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ')

function write(doc: PDFDocument, page: PDFPage, replaced: Map<Container, { op: number; text: string }[]>, extraFonts: Map<Container, Map<PDFRef, string>>) {
  const { context } = doc
  // A changed form is saved as a copy under a new name, since other pages may draw the original.
  const depth = (container: Container): number => (container.parent ? 1 + depth(container.parent.container) : 0)
  const pending = new Set(replaced.keys())
  const extraObjects = new Map<Container, Map<string, PDFRef>>()
  while (pending.size) {
    const container = [...pending].sort((a, b) => depth(b) - depth(a))[0]
    pending.delete(container)
    const data = spliceContent(container.data, replaced.get(container)!.map(({ op, text }) => ({ ...container.ops[op], text })))
    const resources = container.resources.clone(context)
    const extend = (kind: string, entries: [string, PDFObject][]) => {
      if (entries.length === 0) return
      const dict = resources.lookupMaybe(name(kind), PDFDict)?.clone(context) ?? context.obj({})
      for (const [key, value] of entries) dict.set(name(key), value)
      resources.set(name(kind), dict)
    }
    extend('Font', [...(extraFonts.get(container) ?? [])].map(([ref, key]) => [key, ref]))
    extend('XObject', [...(extraObjects.get(container) ?? [])])

    if (!container.parent) {
      page.node.set(name('Contents'), context.register(context.flateStream(data)))
      page.node.set(name('Resources'), resources)
      continue
    }
    const stream = context.flateStream(data)
    for (const [key, value] of container.stream!.dict.entries()) {
      if (!['Length', 'Filter', 'DecodeParms', 'Resources'].includes(key.decodeText())) stream.dict.set(key, value)
    }
    stream.dict.set(name('Resources'), resources)
    const { container: parent } = container.parent
    const op = Number(container.id.split('/').at(-1))
    const key = `BinderyForm${op}`
    extraObjects.set(parent, new Map([...(extraObjects.get(parent) ?? []), [key, context.register(stream)]]))
    replaced.set(parent, [...(replaced.get(parent) ?? []), { op, text: `/${key} Do` }])
    pending.add(parent)
  }
}

/** Drops every object that nothing refers to any more, so that removed content is really gone from the file. */
export function removeUnused(doc: PDFDocument) {
  const { context } = doc
  const seen = new Set<string>()
  const queue: (PDFObject | undefined)[] = [context.trailerInfo.Root, context.trailerInfo.Info, context.trailerInfo.Encrypt, context.trailerInfo.ID]
  while (queue.length) {
    const object = queue.pop()
    if (object instanceof PDFRef) {
      if (seen.has(object.toString())) continue
      seen.add(object.toString())
      queue.push(context.lookup(object))
    } else if (object instanceof PDFDict) queue.push(...object.values())
    else if (object instanceof PDFArray) queue.push(...object.asArray())
    else if (object && 'dict' in object) queue.push((object as PDFRawStream).dict)
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref.toString())) context.delete(ref)
}

