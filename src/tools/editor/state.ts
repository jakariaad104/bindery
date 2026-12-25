import type { Item, ItemKind } from '../../engine/annotate'
import type { Line, PageContent } from '../../engine/content/page'
import type { TextStyleChange } from '../../engine/content/rewrite'
import { cssFamily, type Family } from '../../engine/fonts'
import type { Box } from '../../engine/geometry'

/** A change to text that was already in the PDF. */
export interface TextChange { id: string; page: number; lines: number[]; original: string; text: string; style: TextStyleChange; dx: number; dy: number }
/** A change to an image that was already in the PDF. A null box deletes it. */
export interface ImageChange { page: number; image: number; box: Box | null }
export interface Draft { items: Item[]; texts: TextChange[]; images: ImageChange[] }

export type Mode = 'select' | 'underline' | 'strike' | 'arrow' | ItemKind
export type Selection =
  | { type: 'item'; id: string }
  | { type: 'text'; page: number; lines: number[] }
  | { type: 'image'; page: number; image: number }
  | null

export interface Style { color: string; width: number; size: number; font: Family; bold: boolean; italic: boolean }

export const textChangeFor = (draft: Draft, page: number, line: number) => draft.texts.find((entry) => entry.page === page && entry.lines.includes(line))

/** Finds the lines above and below that belong to the same paragraph. */
export function paragraphOf(content: PageContent, id: number): number[] {
  const { lines } = content
  const start = lines[id]
  const near = (a: Line, b: Line) => {
    const gap = b.box.y - a.box.y
    return Math.abs(a.size - b.size) < 0.6 && a.angle === b.angle && gap > a.size * 0.8 && gap < a.size * 1.75 && Math.abs(a.box.x - b.box.x) < a.size * 2.5
  }
  const found = [id]
  for (let current = start; ;) {
    const next = lines.find((line) => near(current, line))
    // A line that stops short is the last of its paragraph
    if (!next || current.box.width < start.box.width * 0.8 && current !== start) break
    if (current.box.x + current.box.width < next.box.x + next.box.width * 0.75) break
    found.push(next.id)
    current = next
  }
  for (let current = start; ;) {
    const previous = lines.findLast((line) => near(line, current))
    if (!previous || previous.box.x + previous.box.width < current.box.x + current.box.width * 0.85) break
    found.unshift(previous.id)
    current = previous
  }
  return found
}

export function unionBox(lines: Line[]): Box {
  const x = Math.min(...lines.map((line) => line.box.x))
  const y = Math.min(...lines.map((line) => line.box.y))
  return {
    x, y,
    width: Math.max(...lines.map((line) => line.box.x + line.box.width)) - x,
    height: Math.max(...lines.map((line) => line.box.y + line.box.height)) - y,
  }
}

const measuring = document.createElement('canvas').getContext('2d')!
export function textWidth(text: string, face: { family: Family; bold: boolean; italic: boolean }, size: number): number {
  measuring.font = `${face.italic ? 'italic ' : ''}${face.bold ? 'bold ' : ''}${size}px ${cssFamily(face.family)}`
  return Math.max(0, ...text.split('\n').map((line) => measuring.measureText(line).width))
}
