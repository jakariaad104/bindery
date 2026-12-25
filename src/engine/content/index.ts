import { OPS } from 'pdfjs-dist'
import type { PDFDocument } from '@cantoo/pdf-lib'
import { openPdf } from '../document'
import { FontShelf } from '../fonts'
import { withRenderDoc, type RenderDoc } from '../render'
import { decodeText } from './decode'
import { readPage, type PageContent } from './page'
import { applyContentEdits, removeUnused, type ImageEdit, type TextEdit } from './rewrite'

export interface PageEdits { text: TextEdit[]; images: ImageEdit[] }

export async function readPageContent(doc: PDFDocument, render: RenderDoc, index: number): Promise<PageContent> {
  return readPage(doc, doc.getPage(index), await decodeText(await render.getPage(index + 1), OPS.showText))
}

/** Applies edits to existing text and images. Keys are zero-based page numbers. */
export async function editContent(bytes: Uint8Array, edits: Map<number, PageEdits>): Promise<Uint8Array> {
  if ([...edits.values()].every((entry) => !entry.text.length && !entry.images.length)) return bytes
  const doc = await openPdf(bytes)
  const shelf = new FontShelf(doc)
  await withRenderDoc(bytes, async (render) => {
    for (const [index, { text, images }] of edits) {
      await applyContentEdits(doc, doc.getPage(index), await readPageContent(doc, render, index), shelf, text, images)
    }
  })
  // Embedded fonts are only written during save, so finish them before looking for unused objects.
  await doc.flush()
  removeUnused(doc)
  return doc.save()
}
