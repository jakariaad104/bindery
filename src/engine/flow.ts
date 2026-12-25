import { PDFString, type PDFFont, type PDFImage, type PDFPage } from '@cantoo/pdf-lib'
import { newPdf } from './document'
import { fontHas, FontShelf, type Family, type FontLoader, loadFont } from './fonts'
import { hexColor } from './text'
import { PAPER, type Paper } from './paper'

export interface Run { text: string; bold?: boolean; italic?: boolean; mono?: boolean; underline?: boolean; strike?: boolean; link?: string; color?: string }
export type Block =
  | { kind: 'text'; runs: Run[]; size: number; before: number; after: number; indent: number; marker?: string; align?: 'center' | 'right'; pre?: boolean }
  | { kind: 'table'; rows: { cells: Block[][]; header: boolean }[] }
  | { kind: 'image'; bytes: Uint8Array; type: string; width: number; height: number }
  | { kind: 'rule' }

const HEADINGS: Record<string, number> = { H1: 2, H2: 1.55, H3: 1.25, H4: 1.1, H5: 1, H6: 0.9 }

/** Reads a web page or converted Word document into blocks. Nothing in it is run or downloaded. */
export function readHtml(html: string, size: number): Block[] {
  const root = new DOMParser().parseFromString(html, 'text/html').body
  const blocks: Block[] = []

  function inline(node: Node, style: Omit<Run, 'text'>, runs: Run[], pre: boolean) {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const text = pre ? child.textContent ?? '' : (child.textContent ?? '').replace(/\s+/g, ' ')
        if (text) runs.push({ ...style, text })
        continue
      }
      if (!(child instanceof HTMLElement) || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(child.tagName)) continue
      const tag = child.tagName
      if (tag === 'BR') { runs.push({ ...style, text: '\n' }); continue }
      if (tag === 'IMG') continue
      const next = { ...style }
      if (/^(B|STRONG|TH)$/.test(tag) || Number(child.style.fontWeight) >= 600 || child.style.fontWeight === 'bold') next.bold = true
      if (/^(I|EM|CITE|VAR)$/.test(tag) || child.style.fontStyle === 'italic') next.italic = true
      if (/^(CODE|KBD|SAMP|TT)$/.test(tag)) next.mono = true
      if (/^(U|INS)$/.test(tag)) next.underline = true
      if (/^(S|DEL|STRIKE)$/.test(tag)) next.strike = true
      if (tag === 'A') {
        const url = child.getAttribute('href') ?? ''
        if (/^(https?:|mailto:|tel:)/i.test(url)) Object.assign(next, { link: url, color: '#1b4fb0', underline: true })
      }
      inline(child, next, runs, pre)
    }
  }

  const BLOCK = /^(P|DIV|H[1-6]|UL|OL|LI|TABLE|BLOCKQUOTE|PRE|HR|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE|NAV|FIGURE|DL|DT|DD|FORM|FIELDSET|DETAILS)$/
  function walk(node: Element, out: Block[], indent: number, base: Partial<Extract<Block, { kind: 'text' }>> = {}, style: Omit<Run, 'text'> = {}) {
    let runs: Run[] = []
    let marker = base.marker
    const flush = () => {
      if (runs.some((run) => run.text.trim())) out.push({ kind: 'text', runs, size, before: 0, after: size * 0.6, indent, ...base, marker })
      if (runs.some((run) => run.text.trim())) marker = undefined
      runs = []
    }
    for (const child of node.childNodes) {
      if (!(child instanceof HTMLElement)) { const holder = document.createElement('span'); holder.append(child.cloneNode(true)); inline(holder, style, runs, Boolean(base.pre)); continue }
      const tag = child.tagName
      if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|HEAD)$/.test(tag)) continue
      if (!BLOCK.test(tag)) {
        const images = tag === 'IMG' ? [child] : [...child.querySelectorAll('img')]
        const holder = document.createElement('span')
        holder.append(child.cloneNode(true))
        inline(holder, style, runs, Boolean(base.pre))
        for (const image of images) { flush(); const block = readImage(image as HTMLImageElement); if (block) out.push(block) }
        continue
      }
      flush()
      const align = child.style.textAlign === 'center' || child.style.textAlign === 'right' ? child.style.textAlign : base.align
      if (tag === 'HR') out.push({ kind: 'rule' })
      else if (tag === 'TABLE') {
        const rows = [...child.querySelectorAll('tr')].filter((row) => row.closest('table') === child).map((row) => ({
          header: row.querySelector(':scope > th') !== null && row.querySelector(':scope > td') === null,
          cells: [...row.children].map((cell) => { const inner: Block[] = []; walk(cell, inner, 0, { after: 0 }, { bold: cell.tagName === 'TH' }); return inner }),
        }))
        if (rows.length) out.push({ kind: 'table', rows })
      } else if (tag === 'UL' || tag === 'OL') {
        let count = Number(child.getAttribute('start')) || 1
        for (const entry of child.children) {
          if (entry.tagName === 'LI') walk(entry, out, indent + size * 1.8, { ...base, marker: tag === 'OL' ? `${count++}.` : '•', after: size * 0.25 }, style)
        }
      } else if (HEADINGS[tag]) walk(child, out, indent, { ...base, align, size: size * HEADINGS[tag], before: size * 0.9, after: size * 0.4 }, { ...style, bold: true })
      else if (tag === 'PRE') walk(child, out, indent, { ...base, pre: true, size: size * 0.88 }, { ...style, mono: true })
      else walk(child, out, tag === 'BLOCKQUOTE' || tag === 'DD' ? indent + size * 2 : indent, { ...base, align, marker }, style)
      if (tag !== 'HR') marker = undefined
    }
    flush()
  }
  walk(root, blocks, 0)
  return blocks
}

function readImage(image: HTMLImageElement): Block | null {
  // Only pictures stored inside the document can be used. Others would have to be fetched from another site.
  const match = /^data:(image\/(?:png|jpeg));base64,(.+)$/s.exec(image.getAttribute('src') ?? '')
  if (!match) return null
  const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0))
  return { kind: 'image', bytes, type: match[1], width: Number(image.getAttribute('width')) || 0, height: Number(image.getAttribute('height')) || 0 }
}

interface Piece { text: string; run: Run; font: PDFFont; width: number }

/** Lays blocks out over as many pages as they need. */
export async function flowToPdf(blocks: Block[], { paper, family, margin = 64, load = loadFont }: { paper: Paper; family: Family; margin?: number; load?: FontLoader }): Promise<Uint8Array> {
  const doc = await newPdf()
  const shelf = new FontShelf(doc, load)
  const [pageWidth, pageHeight] = PAPER[paper]
  let page: PDFPage = doc.addPage([pageWidth, pageHeight])
  let y = pageHeight - margin
  const room = (height: number) => {
    if (y - height >= margin || y === pageHeight - margin) return
    page = doc.addPage([pageWidth, pageHeight])
    y = pageHeight - margin
  }

  async function wrap(runs: Run[], size: number, width: number, pre = false): Promise<Piece[][]> {
    const lines: Piece[][] = [[]]
    let used = 0
    for (const run of runs) {
      const font = await shelf.get({ family: run.mono ? 'cousine' : family, bold: Boolean(run.bold), italic: Boolean(run.italic) })
      const bengali = fontHas(font, run.text.replaceAll('\n', '')) ? font : await shelf.get({ family: 'bengali', bold: Boolean(run.bold), italic: false })
      for (const word of run.text.split(/(\n|[^\S\n]+)/).filter(Boolean)) {
        if (word === '\n') { lines.push([]); used = 0; continue }
        const face = fontHas(font, word) ? font : bengali
        let text = fontHas(face, word) ? word : [...word].map((c) => (fontHas(face, c) ? c : '□')).join('')
        if (!pre && /^\s+$/.test(text)) { if (used === 0) continue; text = ' ' }
        for (;;) {
          const full = face.widthOfTextAtSize(text, size)
          if (used + full <= width || /^\s+$/.test(text)) { lines.at(-1)!.push({ text, run, font: face, width: full }); used += full; break }
          if (used > 0) { lines.push([]); used = 0; continue }
          // One word wider than the page is cut where it runs out of room
          let count = text.length - 1
          while (count > 1 && face.widthOfTextAtSize(text.slice(0, count), size) > width) count--
          if (count < 1) { lines.at(-1)!.push({ text, run, font: face, width: full }); break }
          lines.at(-1)!.push({ text: text.slice(0, count), run, font: face, width: face.widthOfTextAtSize(text.slice(0, count), size) })
          lines.push([])
          text = text.slice(count)
        }
      }
    }
    return lines
  }

  function drawLine(pieces: Piece[], x: number, baseline: number, size: number) {
    for (const { text, run, font, width } of pieces) {
      const color = hexColor(run.color ?? '#1a1a1a')
      if (text.trim()) page.drawText(text, { x, y: baseline, size, font, color })
      for (const [on, offset] of [[run.underline, -0.12], [run.strike, 0.27]] as const) {
        if (on) page.drawLine({ start: { x, y: baseline + size * offset }, end: { x: x + width, y: baseline + size * offset }, thickness: size * 0.055, color })
      }
      if (run.link) {
        page.node.addAnnot(doc.context.register(doc.context.obj({
          Type: 'Annot', Subtype: 'Link', Rect: [x, baseline - size * 0.25, x + width, baseline + size * 0.8], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(run.link) },
        })))
      }
      x += width
    }
  }

  async function drawBlocks(items: Block[], left: number, width: number) {
    for (const block of items) {
      if (block.kind === 'rule') {
        room(20)
        page.drawLine({ start: { x: left, y: y - 8 }, end: { x: left + width, y: y - 8 }, thickness: 0.75, color: hexColor('#999999') })
        y -= 20
      } else if (block.kind === 'image') {
        const image: PDFImage = block.type === 'image/png' ? await doc.embedPng(block.bytes) : await doc.embedJpg(block.bytes)
        const natural = [(block.width || image.width) * 0.75, 0]
        natural[1] = block.height && block.width ? block.height * 0.75 : natural[0] * (image.height / image.width)
        const scale = Math.min(1, width / natural[0], (pageHeight - margin * 2) / natural[1])
        const [w, h] = natural.map((side) => side * scale)
        room(h)
        page.drawImage(image, { x: left, y: y - h, width: w, height: h })
        y -= h + 10
      } else if (block.kind === 'text') {
        const { size, indent } = block
        const leading = size * (size > 16 ? 1.22 : 1.42)
        const lines = await wrap(block.runs, size, width - indent, block.pre)
        if (y < pageHeight - margin) y -= block.before
        // Headings stay with the text that follows them
        room(block.before > 0 ? leading * Math.min(lines.length, 3) + size * 3 : leading)
        for (const [i, pieces] of lines.entries()) {
          room(leading)
          const baseline = y - leading * 0.76
          const total = pieces.reduce((sum, piece) => sum + piece.width, 0)
          const shift = block.align === 'center' ? (width - indent - total) / 2 : block.align === 'right' ? width - indent - total : 0
          if (i === 0 && block.marker) {
            const font = await shelf.get({ family, bold: false, italic: false })
            page.drawText(block.marker, { x: left + indent - font.widthOfTextAtSize(block.marker, size) - size * 0.55, y: baseline, size, font, color: hexColor('#1a1a1a') })
          }
          drawLine(pieces, left + indent + shift, baseline, size)
          y -= leading
        }
        y -= block.after
      } else await drawTable(block, left, width)
    }
  }

  async function drawTable(table: Extract<Block, { kind: 'table' }>, left: number, width: number) {
    const columns = Math.max(...table.rows.map((row) => row.cells.length))
    // Each column gets room in proportion to its longest cell, within reason
    const weights = Array.from({ length: columns }, (_, c) => Math.min(60, Math.max(6, ...table.rows.map((row) => textOf(row.cells[c]).length))) ** 0.7)
    const total = weights.reduce((a, b) => a + b, 0)
    const widths = weights.map((weight) => (weight / total) * width)
    const pad = 5
    for (const row of table.rows) {
      const cells = await Promise.all(Array.from({ length: columns }, async (_, c) => {
        const lines: { pieces: Piece[]; size: number }[] = []
        for (const block of flatten(row.cells[c] ?? [])) for (const pieces of await wrap(block.marker ? [{ text: `${block.marker} ` }, ...block.runs] : block.runs, block.size * 0.93, widths[c] - pad * 2)) lines.push({ pieces, size: block.size * 0.93 })
        return lines
      }))
      let start = 0
      const most = Math.max(1, ...cells.map((lines) => lines.length))
      const leading = Math.max(12, ...cells.flat().map((line) => line.size * 1.35))
      // A row taller than what's left moves to the next page. One taller than a whole page is split.
      room(Math.min(most * leading + pad * 2, pageHeight - margin * 2))
      while (start < most) {
        const fit = Math.max(1, Math.min(most - start, Math.floor((y - margin - pad * 2) / leading)))
        const height = fit * leading + pad * 2
        let x = left
        cells.forEach((lines, c) => {
          page.drawRectangle({ x, y: y - height, width: widths[c], height, borderWidth: 0.6, borderColor: hexColor('#9aa5a1'), ...(row.header && { color: hexColor('#eef2f0') }) })
          lines.slice(start, start + fit).forEach(({ pieces, size }, i) => drawLine(pieces, x + pad, y - pad - leading * (i + 0.76), size))
          x += widths[c]
        })
        y -= height
        start += fit
        if (start < most) { page = doc.addPage([pageWidth, pageHeight]); y = pageHeight - margin }
      }
    }
    y -= 12
  }

  await drawBlocks(blocks, margin, pageWidth - margin * 2)
  return doc.save()
}

const flatten = (blocks: Block[]): Extract<Block, { kind: 'text' }>[] =>
  blocks.flatMap((block) => (block.kind === 'text' ? [block] : block.kind === 'table' ? block.rows.flatMap((row) => row.cells.flatMap(flatten)) : []))
const textOf = (blocks: Block[] = []) => flatten(blocks).map((block) => block.runs.map((run) => run.text).join('')).join(' ')
