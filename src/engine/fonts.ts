import fontkit from '@cantoo/fontkit'
import type { PDFDocument, PDFFont } from '@cantoo/pdf-lib'

export type Family = 'arimo' | 'tinos' | 'cousine' | 'carlito' | 'roboto' | 'open-sans' | 'lora' | 'caveat' | 'bengali'
export interface Face { family: Family; bold: boolean; italic: boolean }

/** Open fonts served with the site. The first four take up the same space as the common fonts they stand in for. */
export const FAMILIES: { id: Family; label: string; css: string; italic: boolean }[] = [
  { id: 'arimo', label: 'Arimo (like Arial)', css: 'Arial, sans-serif', italic: true },
  { id: 'tinos', label: 'Tinos (like Times)', css: '"Times New Roman", serif', italic: true },
  { id: 'cousine', label: 'Cousine (like Courier)', css: '"Courier New", monospace', italic: true },
  { id: 'carlito', label: 'Carlito (like Calibri)', css: 'Calibri, sans-serif', italic: true },
  { id: 'roboto', label: 'Roboto', css: 'sans-serif', italic: true },
  { id: 'open-sans', label: 'Open Sans', css: 'sans-serif', italic: true },
  { id: 'lora', label: 'Lora', css: 'serif', italic: true },
  { id: 'caveat', label: 'Caveat (handwriting)', css: 'cursive', italic: false },
  { id: 'bengali', label: 'Noto Sans Bengali', css: 'sans-serif', italic: false },
]
export const cssFamily = (family: Family) => `"Bindery ${family}", ${FAMILIES.find((entry) => entry.id === family)!.css}`

export function faceFile({ family, bold, italic }: Face): string {
  const slanted = italic && FAMILIES.find((entry) => entry.id === family)!.italic
  return `${family}-${bold ? '700' : '400'}${slanted ? '-italic' : ''}.ttf`
}

export type FontLoader = (file: string) => Promise<Uint8Array>
const cache = new Map<string, Promise<Uint8Array>>()
export const loadFont: FontLoader = (file) => {
  let bytes = cache.get(file)
  if (!bytes) {
    bytes = fetch(new URL(`vendor/fonts/${file}`, document.baseURI)).then(async (response) => {
      if (!response.ok) throw new Error(`Could not load the font ${file}`)
      return new Uint8Array(await response.arrayBuffer())
    })
    bytes.catch(() => cache.delete(file))
    cache.set(file, bytes)
  }
  return bytes
}

/** Embeds each face once per document, keeping only the letters that are used. */
export class FontShelf {
  private fonts = new Map<string, Promise<PDFFont>>()
  constructor(private doc: PDFDocument, private load: FontLoader = loadFont) { doc.registerFontkit(fontkit as never) }
  get(face: Face): Promise<PDFFont> {
    const file = faceFile(face)
    let font = this.fonts.get(file)
    if (!font) {
      font = this.load(file).then((bytes) => this.doc.embedFont(bytes, { subset: true }))
      this.fonts.set(file, font)
    }
    return font
  }
}

const sets = new WeakMap<PDFFont, Set<number>>()
export function fontHas(font: PDFFont, text: string): boolean {
  let set = sets.get(font)
  if (!set) sets.set(font, (set = new Set(font.getCharacterSet())))
  return [...text].every((character) => set.has(character.codePointAt(0)!))
}

/** The bundled face closest to a font named in a PDF, such as "ABCDEF+TimesNewRomanPS-BoldMT". */
export function closestFace(name: string, flags = 0): Face {
  const n = name.replace(/^[A-Z]{6}\+/, '').toLowerCase()
  const family: Family =
    /cour|mono|consol|cousine|cmtt|typewriter|menlo/.test(n) || flags & 1 ? 'cousine'
      : /calibri|carlito/.test(n) ? 'carlito'
        : /roboto/.test(n) ? 'roboto'
          : /open.?sans/.test(n) ? 'open-sans'
            : /lora/.test(n) ? 'lora'
              : /arial|helvet|arimo|sans|verdana|tahoma|segoe|inter|cmss/.test(n) ? 'arimo'
                : /times|tinos|serif|roman|georgia|garamond|cambria|book|palat|minion|^cm|^lm|nimbusrom/.test(n) || flags & 2 ? 'tinos'
                  : 'arimo'
  return { family, bold: /bold|black|heavy|demi|cmbx|lmroman\d+-bold/.test(n) || Boolean(flags & (1 << 18)), italic: /ital|obli|cmti|cmmi/.test(n) || Boolean(flags & 64) }
}
