import { PDFDocument } from '@cantoo/pdf-lib'
import { describe, expect, it } from 'vitest'
import { applyItems } from '../../src/engine/annotate'
import { jpegOrientation, wrapText } from '../../src/engine/convert.pure'
import { openPdf, PasswordNeeded } from '../../src/engine/document'
import { fillForm, readForm } from '../../src/engine/forms'
import { arrangePages, cropPages, extractPages, mergePdfs, pagesPerSheet, rotatePages, splitPdf } from '../../src/engine/pages'
import { decryptPdf, protectPdf, readMetadata, stripMetadata, writeMetadata } from '../../src/engine/security'
import { addPageNumbers, addWatermark } from '../../src/engine/stamp'
import { toLines, toParagraphs } from '../../src/engine/textLayout'
import { formPdf, rotatedPdf, textPdf } from '../fixtures'

const count = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPageCount()

describe('arranging pages', () => {
  it('merges, splits and extracts', async () => {
    expect(await count(await mergePdfs([await textPdf(3), await textPdf(2)]))).toBe(5)
    const parts = await splitPdf(await textPdf(5), [[0], [1, 2], [3, 4]])
    expect(await Promise.all(parts.map(count))).toEqual([1, 2, 2])
    await expect(extractPages(await textPdf(1), [])).rejects.toThrow('Select at least one page')
  })
  it('reorders, repeats, turns and inserts blank pages', async () => {
    const bytes = await arrangePages(await textPdf(3), [
      { source: 2, rotate: 90 }, { source: null, rotate: 0 }, { source: 0, rotate: -90 }, { source: 0, rotate: 0 },
    ])
    const pages = (await PDFDocument.load(bytes)).getPages()
    expect(pages.map((page) => page.getRotation().angle)).toEqual([90, 0, 270, 0])
  })
  it('adds to the rotation a page already has', async () => {
    const doc = await PDFDocument.load(await rotatePages(await rotatedPdf(), [0, 1, 3], 90))
    expect(doc.getPages().map((page) => page.getRotation().angle)).toEqual([90, 180, 180, 0])
  })
  it('crops the side the reader sees on turned pages', async () => {
    const doc = await PDFDocument.load(await cropPages(await rotatedPdf(), [0, 1], { top: 100, right: 0, bottom: 0, left: 0 }))
    expect(doc.getPage(0).getCropBox()).toEqual({ x: 50, y: 80, width: 400, height: 460 })
    // Turned 90 degrees clockwise, the visual top is the page's left edge.
    expect(doc.getPage(1).getCropBox()).toEqual({ x: 150, y: 80, width: 300, height: 560 })
  })
  it('refuses margins that leave nothing', async () => {
    await expect(cropPages(await textPdf(1), [0], { top: 500, right: 0, bottom: 500, left: 0 })).rejects.toThrow('leave nothing')
  })
  it('puts several pages on each sheet', async () => {
    expect(await count(await pagesPerSheet(await textPdf(5), 4, true))).toBe(2)
  })
})

describe('protecting files', () => {
  it('needs the right password afterwards', async () => {
    const locked = await protectPdf(await textPdf(1), { password: 'open sesame', allowPrinting: true, allowCopying: false, allowEditing: true })
    await expect(openPdf(locked)).rejects.toBeInstanceOf(PasswordNeeded)
    await expect(decryptPdf(locked, 'wrong')).rejects.toThrow("didn't open")
    expect(await count(await decryptPdf(locked, 'open sesame'))).toBe(1)
  })
  it('edits and removes document details', async () => {
    const edited = await writeMetadata(await textPdf(1), { title: 'New', author: 'Ann', subject: '', keywords: 'a, b' })
    expect(await readMetadata(edited)).toMatchObject({ title: 'New', author: 'Ann' })
    const clean = await stripMetadata(await textPdf(1))
    expect(await readMetadata(clean)).toMatchObject({ title: '', author: '', creator: '', producer: '' })
  })
  it('explains files it cannot read', async () => {
    await expect(openPdf(new TextEncoder().encode('not a pdf'))).rejects.toThrow("can't be read")
  })
})

describe('marking pages', () => {
  it('stamps, numbers and annotates turned pages', async () => {
    const file = await rotatedPdf()
    const all = [0, 1, 2, 3]
    const style = { font: 'sans', size: 20, color: '#c4321f' } as const
    expect(await count(await addWatermark(file, all, { ...style, text: 'DRAFT', opacity: 0.3, angle: 45, tiled: true }))).toBe(4)
    expect(await count(await addPageNumbers(file, all, { ...style, template: 'Page {n} of {total}', position: 'top-right', start: 1, margin: 20 }))).toBe(4)
    const out = await applyItems(file, [
      { id: 'a', page: 1, kind: 'text', x: 10, y: 10, text: 'Two\nlines', bold: true, ...style },
      { id: 'b', page: 2, kind: 'ink', points: [[1, 1], [20, 30], [40, 10]], color: '#000000', width: 2 },
      { id: 'c', page: 3, kind: 'highlight', x: 5, y: 5, w: 90, h: 20, color: '#ffd400', width: 0 },
    ])
    expect(await count(out)).toBe(4)
  })
})

describe('forms', () => {
  it('reads, fills and flattens fields', async () => {
    const file = await formPdf()
    expect((await readForm(file)).map((field) => field.kind)).toEqual(['text', 'check', 'choice'])
    const filled = await fillForm(file, { 'Full name': 'Ada Lovelace', Subscribe: true, Plan: 'Pro' }, false)
    expect((await readForm(filled)).map((field) => field.value)).toEqual(['Ada Lovelace', true, 'Pro'])
    expect(await readForm(await fillForm(filled, {}, true))).toEqual([])
    await expect(fillForm(file, { 'Full name': 'আদা' }, false)).rejects.toThrow('Western European')
  })
})

describe('text', () => {
  const piece = (str: string, x: number, y: number, width: number, eol = false, size = 10) => ({ str, x, y, width, size, eol })
  it('rebuilds lines and spaces from fragments', () => {
    const lines = toLines([piece('Hel', 0, 100, 15), piece('lo', 15, 100, 10), piece('world', 30, 100, 25, true), piece('Next', 0, 88, 20)])
    expect(lines.map((line) => line.text)).toEqual(['Hello world', 'Next'])
  })
  it('joins full lines into paragraphs and mends split words', () => {
    const lines = toLines([
      piece('Title', 0, 130, 40, true, 20), piece('A long line that ends in hyphen-', 0, 100, 200, true),
      piece('ation and stops.', 0, 88, 90, true), piece('A new one.', 0, 76, 60, true),
    ])
    expect(toParagraphs(lines).map((p) => p.text)).toEqual(['Title', 'A long line that ends in hyphenation and stops.', 'A new one.'])
  })
  it('wraps at spaces, and inside words only when it must', () => {
    expect(wrapText('one two three\n\nabcdefghijkl', 7, (text) => text.length)).toEqual(['one two', 'three', '', 'abcdefg', 'hijkl'])
  })
  it('reads the camera rotation of a JPEG', () => {
    const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2, ...exif]))).toBe(6)
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 0]))).toBe(1)
  })
})
