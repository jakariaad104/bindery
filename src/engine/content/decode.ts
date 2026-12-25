import type { RenderPage } from '../render'
import type { Decoded } from './page'

/** Asks pdf.js which characters each instruction shows. It understands every font format PDFs use. */
export async function decodeText(page: RenderPage, showText: number): Promise<Decoded[]> {
  const { fnArray, argsArray } = await page.getOperatorList({ annotationMode: 0 })
  const shows: Decoded[] = []
  fnArray.forEach((fn, i) => {
    if (fn !== showText) return
    const glyphs = argsArray[i][0] as ({ unicode: string; width: number } | number | null)[]
    shows.push(glyphs.flatMap((glyph) => (glyph && typeof glyph === 'object' ? [{ text: glyph.unicode.normalize('NFKC') || ' ', width: glyph.width }] : [])))
  })
  return shows
}
