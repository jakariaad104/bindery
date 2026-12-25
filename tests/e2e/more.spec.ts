import { expect, test } from '@playwright/test'
import { strFromU8, unzipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { formPdf, photoPdf, photoPng, textPdf } from '../fixtures'
import { openTool, pdf, runTool, textOf } from './helpers'

const report = async (pages = 4, name = 'report.pdf') => pdf(name, await textPdf(pages))
const png = { name: 'photo.png', mimeType: 'image/png', buffer: photoPng(600, 400) }
test.beforeEach(({ page, baseURL }) => {
  page.on('pageerror', (error) => { throw error })
  page.on('request', (request) => { if (request.url().startsWith('http') && !request.url().startsWith(baseURL!)) throw new Error(`Unexpected request to ${request.url()}`) })
})

test('merge takes images too, and adds bookmarks that split can use', async ({ page }) => {
  await openTool(page, 'merge', await report(2), png)
  await page.getByLabel('Add a bookmark for each file').check()
  expect(await textOf((await runTool(page, 'Merge files', 'merge-mixed.pdf')).bytes)).toHaveLength(3)
  await page.getByLabel('Keep working on this file').selectOption('split')
  await page.getByRole('radio', { name: /By bookmarks/ }).check()
  await page.getByRole('button', { name: 'Split file' }).click()
  await expect(page.getByText('merged-2 photo.pdf')).toBeVisible()
})

test('split by text and by size', async ({ page }) => {
  await openTool(page, 'split', await report())
  await page.getByRole('radio', { name: /By text/ }).check()
  await page.getByLabel('Start a new file at').fill('page THREE')
  await page.getByRole('button', { name: 'Split file' }).click()
  await expect(page.getByText('2 files are ready')).toBeVisible()
  await page.goto('about:blank')
  await openTool(page, 'split', pdf('photo.pdf', await photoPdf()))
  await page.getByRole('radio', { name: /By file size/ }).check()
  await page.getByLabel('Largest size').fill('1')
  await runTool(page, 'Split file', 'by-size.pdf')
})

for (const [tool, action, pages] of [['resize', 'Resize pages', 2], ['half', 'Cut pages in half', 4], ['flip', 'Flip pages', 2], ['straighten', 'Straighten pages', 2], ['repair', 'Rebuild file', 2], ['clean', 'Remove markup', 2]] as const) {
  test(`${tool} keeps every page`, async ({ page }) => {
    await openTool(page, tool, await report(2))
    expect(await textOf((await runTool(page, action, `${tool}.pdf`)).bytes)).toHaveLength(pages)
  })
}

test('mix, Bates numbers, rename and batch work on several files', async ({ page }) => {
  await openTool(page, 'mix', await report(2, 'fronts.pdf'), await report(2, 'backs.pdf'))
  expect(await textOf((await runTool(page, 'Mix files', 'mix.pdf')).bytes)).toHaveLength(4)
  await page.goto('/#/bates')
  await expect(page.getByText('DOC-000001 to DOC-000004')).toBeVisible()
  const bates = unzipSync((await runTool(page, 'Add Bates numbers', 'bates.zip')).bytes)
  expect((await textOf(Buffer.from(bates['backs-bates.pdf'])))[1]).toContain('DOC-000004')
  await page.goto('/#/rename')
  await expect(page.getByRole('textbox', { name: 'fronts.pdf' })).toHaveValue('Page one marker')
  expect(Object.keys(unzipSync((await runTool(page, 'Rename files', 'rename.zip')).bytes))).toEqual(['Page one marker.pdf', 'Page one marker (2).pdf'])
  await page.goto('/#/batch')
  await page.getByLabel('Add page numbers').check()
  await page.getByLabel('Add a password').check()
  await page.getByLabel('Password', { exact: true }).fill('secret')
  const batch = unzipSync((await runTool(page, 'Process 2 files', 'batch.zip')).bytes)
  expect(await textOf(Buffer.from(batch['fronts-done.pdf']), 'secret')).toHaveLength(2)
})

test('bookmarks are edited', async ({ page }) => {
  await openTool(page, 'bookmarks', await report())
  await page.getByRole('button', { name: 'Add bookmark' }).click()
  await page.getByLabel('Title of bookmark 1').fill('Intro')
  await page.getByRole('button', { name: 'Add bookmark' }).click()
  await page.getByLabel('Title of bookmark 2').fill('Details')
  await page.getByLabel('Page of bookmark 2').fill('3')
  await page.getByLabel('Move bookmark 2 in a level').click()
  await runTool(page, 'Save bookmarks', 'bookmarks.pdf')
})

test('an image watermark is stamped', async ({ page }) => {
  await openTool(page, 'watermark', await report(1))
  await page.getByRole('radio', { name: 'Image' }).check()
  await page.getByLabel('Picture or logo').setInputFiles(png)
  await runTool(page, 'Add watermark', 'watermark-image.pdf')
})

test('converts to Excel, PowerPoint and images', async ({ page }) => {
  await openTool(page, 'pdf-to-excel', pdf('table.pdf', readFileSync('tests/samples/table.pdf')))
  const sheet = strFromU8(unzipSync((await runTool(page, 'Convert to Excel', 'table.xlsx')).bytes)['xl/worksheets/sheet1.xml'])
  expect(sheet).toContain('<v>1250.5</v>')
  await page.goto('/#/pdf-to-powerpoint')
  const deck = unzipSync((await runTool(page, 'Convert to PowerPoint', 'table.pptx')).bytes)
  expect(strFromU8(deck['ppt/slides/slide1.xml'])).toContain('Notebook')
  await openTool(page, 'extract-images', pdf('photo.pdf', await photoPdf()))
  const { bytes } = await runTool(page, 'Extract images', 'extracted.png')
  expect(bytes.readUInt32BE(16)).toBe(1800) // Full width, from the PNG header
})

test('Word and web pages become PDFs', async ({ page }) => {
  await openTool(page, 'word-to-pdf')
  await page.getByTestId('document-input').setInputFiles('tests/samples/letter.docx')
  await expect(page.getByText('letter.docx')).toBeVisible()
  const text = (await textOf((await runTool(page, 'Make PDF', 'word.pdf')).bytes)).join(' ')
  expect(text.replace(/\s+/g, '')).toContain('Notebook')
  await page.goto('/#/word-to-pdf')
  await page.reload()
  await page.getByTestId('document-input').setInputFiles({ name: 'old.doc', mimeType: 'application/msword', buffer: Buffer.from('x') })
  await expect(page.getByRole('alert')).toContainText('save it as .docx first')
})

test('a damaged file is recovered or explained', async ({ page }) => {
  const good = await textPdf(1)
  await openTool(page, 'repair', pdf('cut-short.pdf', good.subarray(0, good.length - 200)), pdf('junk.pdf', Buffer.from('%PDF-1.7 nothing')))
  await expect(page.getByRole('alert')).toContainText('junk.pdf wasn\'t added')
  await runTool(page, 'Rebuild file', 'recovered.pdf')
})

test('the app opens and edits without a connection', async ({ page, context }) => {
  await page.goto('/')
  // Everything the app needs has been stored once nothing on the list is missing.
  await expect.poll(() => page.evaluate(async () => {
    const files = await (await fetch('./offline.json')).json() as string[]
    const stored = (await (await caches.open('bindery-1')).keys()).map((entry) => entry.url)
    return files.filter((file) => !stored.some((url) => url.endsWith(file))).length
  }), { timeout: 30_000 }).toBe(0)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('link', { name: /^Flatten form/ }).click()
  await page.getByTestId('file-input').setInputFiles(pdf('form.pdf', await formPdf()))
  await runTool(page, 'Flatten form', 'offline.pdf')
})
