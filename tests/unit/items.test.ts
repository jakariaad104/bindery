import { PDFDocument, PDFSignature } from '@cantoo/pdf-lib'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { applyItems, linkUrl, readLinks, type Item } from '../../src/engine/annotate'
import { readForm } from '../../src/engine/forms'
import { rotatedPdf, textPdf } from '../fixtures'
import { sample } from './content.harness'

const load = async (file: string) => new Uint8Array(readFileSync(`public/vendor/fonts/${file}`))
const at = { id: 'x', page: 0, x: 60, y: 90, w: 120, h: 24 }

it.each([
  ['example.com/a', 'https://example.com/a'], ['me@example.com', 'mailto:me@example.com'], ['+880 1711-000000', 'tel:+8801711000000'],
  ['http://a.b', 'http://a.b'], ['javascript:alert(1)', null], ['file:///etc/passwd', null], ['hello there', null], ['', null],
])('turns %j into a safe link', (text, url) => expect(linkUrl(text)).toBe(url))

it.each([0, 1, 2, 3])('adds links and reads them back in the same place (page %i)', async (page) => {
  const to = { url: 'https://example.com' }
  const bytes = await applyItems(await rotatedPdf(), [{ ...at, page, kind: 'link', to }], { load })
  const [link] = readLinks(await PDFDocument.load(bytes))
  expect(link.to).toEqual(to)
  for (const key of ['x', 'y', 'w', 'h'] as const) expect(link[key]).toBeCloseTo(at[key], 3)
})

it('edits and removes links that were already there', async () => {
  const [link] = readLinks(await PDFDocument.load(sample('chrome')))
  expect(link.to).toEqual({ url: 'https://example.com/' })
  const changed = await applyItems(sample('chrome'), [{ ...link, id: 'a', kind: 'link', to: { page: 0 } }], { replaceLinks: true, load })
  expect(readLinks(await PDFDocument.load(changed)).map((entry) => entry.to)).toEqual([{ page: 0 }])
  expect(readLinks(await PDFDocument.load(await applyItems(changed, [], { replaceLinks: true, load })))).toEqual([])
})

it.each([0, 1])('builds a form that can be filled in (page %i)', async (page) => {
  const field = (kind: string, name: string, options: string[] = []) => ({ ...at, page, kind: 'field', field: kind, name, options }) as Item
  const bytes = await applyItems(await rotatedPdf(), [
    field('text', 'Name'), field('text', 'Name'), field('multiline', 'Notes'), field('check', 'Agree'),
    field('radio', 'Size', ['Small']), field('radio', 'Size', ['Large']), field('choice', 'City', ['Dhaka', 'Sylhet']), field('signature', 'Signed'),
  ], { load })
  const form = await readForm(bytes)
  expect(form.map((entry) => entry.name)).toEqual(['Name', 'Name 2', 'Notes', 'Agree', 'Size', 'City'])
  expect(form[4].options).toEqual(['Small', 'Large'])
  expect(form[5].options).toEqual(['Dhaka', 'Sylhet'])
  expect((await PDFDocument.load(bytes)).getForm().getFields().some((entry) => entry instanceof PDFSignature)).toBe(true)
})

it('adds text, comments and arrows', async () => {
  const bytes = await applyItems(await textPdf(1), [
    { ...at, kind: 'text', text: 'Žluťoučký\nবাংলা', size: 14, color: '#112233', font: 'lora', bold: true, italic: true },
    { ...at, kind: 'note', text: 'Check this – আবার', color: '#ffc62e' },
    { ...at, kind: 'line', x2: 200, y2: 200, color: '#000000', width: 2, arrow: true },
    { ...at, kind: 'rect', color: '#000000', width: 1, inside: '#eeeeee' },
  ], { load })
  expect((await PDFDocument.load(bytes)).getPage(0).node.Annots()?.size()).toBe(1)
})
