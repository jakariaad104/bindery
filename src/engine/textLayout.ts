export interface TextPiece { str: string; x: number; y: number; width: number; size: number; eol: boolean }
export interface TextLine { text: string; x: number; right: number; y: number; size: number }
export interface Paragraph { text: string; size: number }

/** Joins the fragments a PDF stores into lines, adding spaces where there are gaps. */
export function toLines(pieces: TextPiece[]): TextLine[] {
  const lines: TextLine[] = []
  let line: TextLine | null = null
  for (const piece of pieces) {
    if (piece.str) {
      const sameLine = line && Math.abs(piece.y - line.y) < Math.max(line.size, piece.size) * 0.5
      if (!line || !sameLine) {
        line = { text: '', x: piece.x, right: piece.x, y: piece.y, size: piece.size }
        lines.push(line)
      }
      const gap = piece.x - line.right
      if (line.text && gap > line.size * 0.18 && !/\s$/.test(line.text) && !/^\s/.test(piece.str)) line.text += ' '
      line.text += piece.str
      line.right = Math.max(line.right, piece.x + piece.width)
      line.size = Math.max(line.size, piece.str.trim() ? piece.size : 0)
    }
    if (piece.eol) line = null
  }
  return lines.map((l) => ({ ...l, text: l.text.trimEnd() })).filter((l) => l.text.trim())
}

/** Groups lines into paragraphs using spacing, text size and how full each line is. */
export function toParagraphs(lines: TextLine[]): Paragraph[] {
  const edge = Math.max(0, ...lines.map((line) => line.right))
  const paragraphs: Paragraph[] = []
  let previous: TextLine | null = null
  for (const line of lines) {
    const current = paragraphs.at(-1)
    const continues =
      previous && current &&
      Math.abs(line.size - previous.size) < 0.6 &&
      previous.y - line.y > 0 && previous.y - line.y < line.size * 1.7 &&
      previous.right > edge * 0.8 &&
      !/^\s*([•·▪◦–-]|\d+[.)])\s/.test(line.text)
    if (continues) {
      current.text = /[a-z]-$/.test(current.text) ? current.text.slice(0, -1) + line.text : `${current.text} ${line.text}`
    } else {
      paragraphs.push({ text: line.text, size: line.size })
    }
    previous = line
  }
  return paragraphs
}
