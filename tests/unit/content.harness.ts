import { PDFDocument } from '@cantoo/pdf-lib'
import { readFileSync } from 'node:fs'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { decodeText } from '../../src/engine/content/decode'
import { readPage } from '../../src/engine/content/page'
import { applyContentEdits, removeUnused, type ImageEdit, type TextEdit } from '../../src/engine/content/rewrite'
import { FontShelf } from '../../src/engine/fonts'

export const sample = (name: string) => new Uint8Array(readFileSync(`tests/samples/${name}.pdf`))
const load = async (file: string) => new Uint8Array(readFileSync(`public/vendor/fonts/${file}`))

export async function open(source: Uint8Array, index = 0) {
  const bytes = Uint8Array.from(source) // pdf.js refuses Node's Buffer
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  const render = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const page = doc.getPage(index)
  return { doc, page, content: readPage(doc, page, await decodeText(await render.getPage(index + 1), OPS.showText)) }
}

export async function edit(bytes: Uint8Array, make: (lines: { id: number; text: string }[]) => TextEdit[], images: ImageEdit[] = [], index = 0) {
  const { doc, page, content } = await open(bytes, index)
  await applyContentEdits(doc, page, content, new FontShelf(doc, load), make(content.lines), images)
  await doc.flush()
  removeUnused(doc)
  return doc.save()
}

export const change = (from: string, to: string, extra: Partial<TextEdit> = {}) => (lines: { id: number; text: string }[]): TextEdit[] => {
  const line = lines.find((entry) => entry.text.includes(from))
  if (!line) throw new Error(`No line contains "${from}" in ${JSON.stringify(lines.map((entry) => entry.text))}`)
  return [{ lines: [line.id], text: line.text.replace(from, to), ...extra }]
}
