import {
  degrees,
  rgb,
  StandardFonts,
  type PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib'

export type FontName = 'sans' | 'serif' | 'mono'

const FONTS: Record<FontName, [StandardFonts, StandardFonts]> = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold],
}
export const CSS_FONTS: Record<FontName, string> = {
  sans: 'Helvetica, Arial, sans-serif',
  serif: '"Times New Roman", Times, serif',
  mono: '"Courier New", Courier, monospace',
}

export interface TextStyle { font: FontName; bold?: boolean; size: number; color: string }

export function hexColor(hex: string) {
  const value = Number.parseInt(hex.replace('#', ''), 16)
  return rgb(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255)
}

const supported = new WeakMap<PDFFont, Set<number>>()
/** pdf-lib writes "?" for characters a font lacks, so check before relying on it. */
export function canEncode(font: PDFFont, text: string): boolean {
  let set = supported.get(font)
  if (!set) supported.set(font, (set = new Set(font.getCharacterSet())))
  return [...text].every((character) => set.has(character.codePointAt(0)!))
}

type Run =
  | { kind: 'font'; font: PDFFont; width: number }
  | { kind: 'image'; image: PDFImage; width: number; height: number; descent: number }

/**
 * Draws single lines of text in any language.
 *
 * The fonts built into every PDF reader only cover Western European characters.
 * Lines that use anything else (Bengali, Arabic, Chinese, emoji...) are drawn by
 * the browser at high resolution and placed as an image, so they always look right,
 * though they can't be selected as text.
 */
export class TextPainter {
  private fonts = new Map<string, PDFFont>()
  private runs = new Map<string, Run>()
  constructor(private doc: PDFDocument) {}

  async prepare(text: string, style: TextStyle): Promise<Run> {
    const key = JSON.stringify([text, style.font, !!style.bold, style.size, style.color])
    let run = this.runs.get(key)
    if (!run) {
      const font = await this.font(style)
      run = canEncode(font, text)
        ? { kind: 'font', font, width: font.widthOfTextAtSize(text, style.size) }
        : await this.asImage(text, style)
      this.runs.set(key, run)
    }
    return run
  }

  async font({ font, bold }: Pick<TextStyle, 'font' | 'bold'>): Promise<PDFFont> {
    const name = FONTS[font][bold ? 1 : 0]
    let embedded = this.fonts.get(name)
    if (!embedded) this.fonts.set(name, (embedded = await this.doc.embedFont(name)))
    return embedded
  }

  /** Draws a prepared run with its baseline starting at x, y. */
  draw(page: PDFPage, run: Run, text: string, style: TextStyle, x: number, y: number, extra: { opacity?: number; angle?: number } = {}) {
    const { opacity = 1, angle = 0 } = extra
    if (run.kind === 'font') {
      page.drawText(text, { x, y, size: style.size, font: run.font, color: hexColor(style.color), opacity, rotate: degrees(angle) })
      return
    }
    const rad = (angle * Math.PI) / 180
    page.drawImage(run.image, {
      x: x + Math.sin(rad) * run.descent,
      y: y - Math.cos(rad) * run.descent,
      width: run.width,
      height: run.height,
      rotate: degrees(angle),
      opacity,
    })
  }

  private async asImage(text: string, style: TextStyle): Promise<Run> {
    const scale = 4
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')!
    const css = `${style.bold ? 'bold ' : ''}${style.size * scale}px ${CSS_FONTS[style.font]}`
    ctx.font = css
    const metrics = ctx.measureText(text)
    const ascent = Math.ceil(Math.max(metrics.actualBoundingBoxAscent, style.size * scale * 0.8)) + 2
    const descent = Math.ceil(Math.max(metrics.actualBoundingBoxDescent, style.size * scale * 0.2)) + 2
    canvas.width = Math.max(1, Math.ceil(metrics.width) + 2)
    canvas.height = ascent + descent
    ctx.font = css
    ctx.fillStyle = style.color
    ctx.fillText(text, 0, ascent)
    const image = await this.doc.embedPng(canvas.toDataURL('image/png'))
    return { kind: 'image', image, width: canvas.width / scale, height: canvas.height / scale, descent: descent / scale }
  }
}
