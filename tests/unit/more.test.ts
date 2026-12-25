import { PDFDocument } from '@cantoo/pdf-lib'
import { strFromU8, unzipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { flowToPdf, type Block } from '../../src/engine/flow'
import { mergeWithBookmarks, readBookmarks, setBookmarks } from '../../src/engine/outline'
import { asNumber, toCsv, toTable, toXlsx } from '../../src/engine/table'
import { alternatePages, findTilt, flipPages, resizePages, splitInHalf } from '../../src/engine/transform'
import { rotatedPdf, textPdf } from '../fixtures'
import { open } from './content.harness'

const load = async (file: string) => new Uint8Array(readFileSync(`public/vendor/fonts/${file}`))
const texts = async (bytes: Uint8Array, index = 0) => (await open(bytes, index)).content.lines.map((line) => line.text)

describe('changing pages', () => {
  it.each([0, 1, 2, 3])('resizes to A4 without losing anything (page %i)', async (index) => {
    const bytes = await resizePages(await rotatedPdf(), [0, 1, 2, 3], 'a4', 20)
    const { content, page } = await open(bytes, index)
    expect([page.getWidth(), page.getHeight()].map(Math.round)).toEqual([595, 842])
    expect(content.lines[0].text).toBe(`turned ${index * 90}`)
    expect(content.lines[0].size).toBeGreaterThan(24)
    expect(Math.abs(content.lines[0].angle)).toBe([0, 90, 180, 90][index])
  })
  it('flips so that text runs backwards', async () => {
    const before = (await open(await textPdf(1))).content.lines[0]
    const after = (await open(await flipPages(await textPdf(1), [0], 'horizontal'))).content.lines[0]
    expect(after.box.x + after.box.width).toBeCloseTo(595 - before.box.x, 0)
  })
  it('cuts pages in half as they are seen', async () => {
    const doc = await PDFDocument.load(await splitInHalf(await rotatedPdf(), 'vertical', false))
    expect(doc.getPageCount()).toBe(8)
    expect(doc.getPage(0).getCropBox()).toEqual({ x: 50, y: 80, width: 200, height: 560 })
    expect(doc.getPage(2).getCropBox()).toEqual({ x: 50, y: 80, width: 400, height: 280 })
  })
  it('alternates between two scans, with the backs in reverse', async () => {
    const bytes = await alternatePages([await textPdf(2), await textPdf(3)], true)
    const first = await Promise.all([0, 1, 2, 3, 4].map(async (i) => (await texts(bytes, i))[0]))
    expect(first).toEqual(['Page one marker', 'Page three marker', 'Page two marker', 'Page two marker', 'Page one marker'])
  })
  it.each([-4.2, 0, 2.5])('measures a tilt of %d degrees', (tilt) => {
    const [width, height] = [600, 800]
    const gray = new Uint8Array(width * height).fill(255)
    for (let line = 100; line < 700; line += 24) {
      for (let x = 60; x < 540; x++) {
        if (x % 9 > 5) continue
        const y = Math.round(line + (x - 300) * Math.tan((tilt * Math.PI) / 180))
        for (let k = 0; k < 8; k++) gray[(y + k) * width + x] = 0
      }
    }
    expect(findTilt(gray, width, height)).toBeCloseTo(tilt, 0)
  })
})

describe('bookmarks', () => {
  const list = [{ title: 'Start', page: 0, level: 0 }, { title: 'Détails – বাংলা', page: 1, level: 1 }, { title: 'End', page: 2, level: 0 }]
  it('are written and read back', async () => {
    expect(readBookmarks(await PDFDocument.load(await setBookmarks(await textPdf(3), list)))).toEqual(list)
  })
  it('survive a merge', async () => {
    const marked = await setBookmarks(await textPdf(3), list)
    const doc = await PDFDocument.load(await mergeWithBookmarks([{ name: 'One', bytes: await textPdf(2) }, { name: 'Two', bytes: marked }], true))
    expect(readBookmarks(doc).map((entry) => [entry.title, entry.page, entry.level])).toEqual([['One', 0, 0], ['Two', 2, 0], ['Start', 2, 1], ['Détails – বাংলা', 3, 2], ['End', 4, 1]])
  })
})

describe('tables', () => {
  const cell = (text: string, x: number, y: number, width = 40) => ({ text, x, y, width, height: 10 })
  it('are rebuilt from positions, with gaps where cells are empty', () => {
    expect(toTable([
      cell('Yearly sales report for everyone', 10, 0, 300), cell('Item', 10, 30), cell('Price', 150, 30), cell('Stock', 250, 31),
      cell('Pen', 10, 50, 20), cell('1.50', 160, 50, 30), cell('Ink', 10, 70, 20), cell('12', 262, 70, 20),
    ])).toEqual([['Yearly sales report for everyone', '', ''], ['Item', 'Price', 'Stock'], ['Pen', '1.50', ''], ['Ink', '', '12']])
  })
  it.each([['1,234.50', 1234.5], ['-3', -3], ['(20)', -20], ['007', null], ['12-3', null], ['1,23', null], ['$5', null], ['0.5', 0.5]])('reads %j', (text, value) => {
    expect(asNumber(text)).toBe(value)
  })
  it('become a workbook and safe CSV', () => {
    const files = unzipSync(toXlsx([{ name: 'A/B', rows: [['<b>', '12', '']] }]))
    expect(strFromU8(files['xl/worksheets/sheet1.xml'])).toContain('&lt;b&gt;</t></is></c><c r="B1"><v>12</v></c>')
    expect(toCsv([['a,b', '=1+1', '-4', 'say "hi"']])).toBe('"a,b",\'=1+1,-4,"say ""hi"""')
  })
})

it('lays out headings, lists, tables and links over several pages', async () => {
  const text = (value: string, extra = {}): Block => ({ kind: 'text', runs: [{ text: value }], size: 11, before: 0, after: 6, indent: 0, ...extra })
  const bytes = await flowToPdf([
    { ...text('Heading', { size: 22, before: 10 }), runs: [{ text: 'Heading', bold: true }] } as Block,
    text('First point', { indent: 20, marker: '1.' }), text('বাংলা and Русский together'),
    { ...text(''), runs: [{ text: 'site', link: 'https://example.com' }] } as Block,
    { kind: 'table', rows: Array.from({ length: 60 }, (_, i) => ({ header: i === 0, cells: [[text(`Row ${i}`)], [text('Some words in a wider cell')]] })) },
    text('Last words '.repeat(200)),
  ], { paper: 'a4', family: 'tinos', load })
  const doc = await PDFDocument.load(bytes)
  expect(doc.getPageCount()).toBeGreaterThan(2)
  expect(doc.getPage(0).node.Annots()?.size()).toBe(1)
  const first = await texts(bytes)
  expect(first[0]).toBe('Heading')
  expect(first.join(' ')).toContain('Row 1')
  expect((await texts(bytes, doc.getPageCount() - 1)).at(-1)).toContain('words')
})
