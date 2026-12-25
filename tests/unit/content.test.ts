import { PDFDocument } from '@cantoo/pdf-lib'
import { describe, expect, it } from 'vitest'
import { parseContent, spliceContent } from '../../src/engine/content/lexer'
import { compareWords } from '../../src/engine/content/rewrite'
import { closestFace } from '../../src/engine/fonts'
import { photoPdf, rotatedPdf, textPdf } from '../fixtures'
import { change, edit, open, sample } from './content.harness'

const texts = async (bytes: Uint8Array, index = 0) => (await open(bytes, index)).content.lines.map((line) => line.text)
const bytesOf = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))

describe('reading instructions', () => {
  it('handles strings, arrays, dictionaries and comments', () => {
    const ops = parseContent(bytesOf('% note\n/F1 12 Tf [(a\\)b\\101) -20.5 <4142>] TJ /X <</A [1 2] /B (>>)>> BDC .5 -.25 Td'))
    expect(ops.map((op) => op.name)).toEqual(['Tf', 'TJ', 'BDC', 'Td'])
    expect(ops[1].args[0]).toMatchObject({ t: 'arr', v: [{ v: bytesOf('a)bA') }, { v: -20.5 }, { v: bytesOf('AB') }] })
    expect(ops[3].args).toEqual([{ t: 'num', v: 0.5 }, { t: 'num', v: -0.25 }])
  })
  it('skips the binary data of an inline image', () => {
    const ops = parseContent(bytesOf('q BI /W 1 /H 1 ID \x00(EI\xff\x01 EI Q (after) Tj'))
    expect(ops.map((op) => op.name)).toEqual(['q', 'BI', 'Q', 'Tj'])
  })
  it('replaces an instruction without touching its neighbours', () => {
    const data = bytesOf('1 g (old) Tj 0 g')
    const op = parseContent(data)[1]
    expect(new TextDecoder().decode(spliceContent(data, [{ ...op, text: '(new) Tj' }]))).toBe('1 g \n(new) Tj\n 0 g')
  })
})

describe.each(['chrome', 'latex', 'office'])('a PDF made by %s', (name) => {
  it('is unchanged by an edit that changes nothing', async () => {
    const before = (await open(sample(name))).content.lines
    const after = (await open(await edit(sample(name), (lines) => lines.map((line) => ({ lines: [line.id], text: line.text }))))).content.lines
    expect(after.map((line) => line.text)).toEqual(before.map((line) => line.text))
    after.forEach((line, i) => {
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(line.box[key] - before[i].box[key])).toBeLessThan(0.15)
    })
  })
  it('loses deleted text completely, and keeps the rest in place', async () => {
    const before = (await open(sample(name))).content.lines
    const target = before.find((line) => line.text.startsWith('Total due'))!
    const bytes = await edit(sample(name), () => [{ lines: [target.id], text: '' }])
    const after = (await open(bytes)).content.lines
    expect(after.map((line) => line.text)).toEqual(before.filter((line) => line !== target).map((line) => line.text))
    expect(after.at(-1)!.box.x).toBeCloseTo(before.filter((line) => line !== target).at(-1)!.box.x, 1)
  })
})

describe('editing text', () => {
  it('reuses the original font for letters it has, and a close match for the rest', async () => {
    const { content } = await open(await edit(sample('chrome'), change('2047', '4702 Zürich')))
    expect(content.lines[0].text).toBe('Invoice number 4702 Zürich')
    const fonts = content.lines[0].glyphs.map((glyph) => glyph.show.state.font!.name.replace(/^\w+\+/, ''))
    expect(new Set(fonts.slice(0, 19))).toEqual(new Set(['LiberationSerif-Bold']))
    expect(fonts.at(-1)).toContain('Tinos')
  })
  it('keeps bold words bold when text on both sides changes', async () => {
    const { content } = await open(sample('office'))
    const lines = content.lines.slice(1, 4)
    const text = lines.map((line) => line.text).join(' ').replace('trims', 'cuts').replace('several', 'three')
    const after = (await open(await edit(sample('office'), () => [{ lines: lines.map((line) => line.id), text }]))).content
    const bold = after.lines.flatMap((line) => line.glyphs).filter((glyph) => glyph.show.state.font!.name.includes('Serif-Bold')).map((glyph) => glyph.text).join('')
    expect(bold).toContain('printed sheets')
  })
  it('wraps a longer paragraph inside its original width', async () => {
    const { content } = await open(sample('office'))
    const lines = content.lines.slice(1, 4)
    const text = `${lines.map((line) => line.text).join(' ')} ${'It goes on for a while longer. '.repeat(5)}`
    const after = (await open(await edit(sample('office'), () => [{ lines: lines.map((line) => line.id), text }]))).content.lines
    expect(after.length).toBeGreaterThan(content.lines.length)
    const right = lines[0].box.x + lines[0].box.width
    for (const line of after.slice(1, -1)) expect(line.box.x + line.box.width).toBeLessThan(right + 8)
  })
  it('changes size, color and position', async () => {
    const before = (await open(sample('office'))).content.lines.at(-1)!
    const after = (await open(await edit(sample('office'), change('Friday', 'Friday', { style: { size: 24, color: '#cc0000' }, dx: 30, dy: 40 })))).content.lines.at(-1)!
    expect(after.size).toBeCloseTo(24, 0)
    expect(after.color).toBe('#cc0000')
    expect(after.box.x - before.box.x).toBeCloseTo(30, 0)
    expect(after.box.width / before.box.width).toBeCloseTo(24 / before.size, 1)
  })
  it.each([0, 1, 2, 3])('works on turned pages (%i)', async (index) => {
    const before = (await open(await rotatedPdf(), index)).content.lines[0]
    const after = (await open(await edit(await rotatedPdf(), change('turned', 'moved', { dx: 10, dy: 20 }), [], index), index)).content.lines[0]
    expect(after.text).toBe(before.text.replace('turned', 'moved'))
    expect(after.box.x - before.box.x + (after.box.y - before.box.y)).toBeCloseTo(30, -1)
  })
  it('writes Bengali', async () => {
    const bytes = await edit(sample('chrome'), change('Our site', 'আমাদের সাইট'))
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1)
    expect((await open(bytes)).content.lines.at(-1)!.glyphs[0].show.state.font!.name).toContain('Bengali')
  })
  it('explains letters it cannot write', async () => {
    await expect(edit(sample('chrome'), change('Our site', '漢字'))).rejects.toThrow('isn’t in the fonts')
  })
  it('leaves nothing of the old text in the file', async () => {
    const bytes = await edit(await textPdf(1), change('4471', '0000'))
    expect((await texts(bytes)).join(' ')).toContain('Account 0000')
    const doc = await PDFDocument.load(bytes)
    const all = doc.context.enumerateIndirectObjects().flatMap(([, object]) => ('getContents' in object ? [object] : []))
    expect(all.length).toBeLessThan(12)
  })
})

describe('editing images', () => {
  it('moves, resizes and deletes them', async () => {
    const original = await photoPdf()
    const [image] = (await open(original)).content.images
    expect(image.box).toMatchObject({ x: 40, width: 515, height: 343 })
    const box = { x: 100, y: 50, width: 200, height: 133 }
    const [moved] = (await open(await edit(original, () => [], [{ image: 0, box }]))).content.images
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(moved.box[key]).toBeCloseTo(box[key], 1)
    const gone = await edit(original, () => [], [{ image: 0, box: null }])
    expect((await open(gone)).content.images).toHaveLength(0)
  })
})

it('compares text word by word', () => {
  expect(compareWords('a big red car', 'a small red car went')).toEqual([
    { removed: 0, added: '', kept: 2 }, { removed: 3, added: 'small', kept: 8 }, { removed: 0, added: ' went', kept: 0 },
  ])
})

it('recognizes common font names', () => {
  expect(closestFace('ABCDEF+TimesNewRomanPS-BoldItalicMT')).toEqual({ family: 'tinos', bold: true, italic: true })
  expect(closestFace('Calibri-Light')).toEqual({ family: 'carlito', bold: false, italic: false })
  expect(closestFace('CourierNewPSMT').family).toBe('cousine')
})
