import { expect, test } from '@playwright/test'
import { formPdf, photoPdf, photoPng, rotatedPdf, textPdf } from '../fixtures'
import { openTool, pdf, runTool, textOf } from './helpers'

const report = async (pages = 5) => pdf('report.pdf', await textPdf(pages))
const png = { name: 'photo.png', mimeType: 'image/png', buffer: photoPng(600, 400) }

// Any script error or request to another site fails the test.
test.beforeEach(({ page, baseURL }) => {
  page.on('pageerror', (error) => { throw error })
  page.on('request', (request) => {
    const url = request.url()
    if (url.startsWith('http') && !url.startsWith(baseURL!)) throw new Error(`Unexpected request to ${url}`)
  })
})

test('merge joins files in order', async ({ page }) => {
  await openTool(page, 'merge', await report(2), pdf('b.pdf', await rotatedPdf()))
  const pages = await textOf((await runTool(page, 'Merge files', 'merge.pdf')).bytes)
  expect(pages).toHaveLength(6)
  expect(pages[2]).toContain('turned 0')
})

test('split makes one file per range', async ({ page }) => {
  await openTool(page, 'split', await report())
  await page.getByLabel('Page ranges', { exact: true }).fill('1-2, 3-5')
  const result = await runTool(page, 'Split file', 'split.zip')
  expect(result.name).toBe('report.zip')
  await expect(page.getByText('2 files are ready')).toBeVisible()
})

test('split explains a page that does not exist', async ({ page }) => {
  await openTool(page, 'split', await report())
  await page.getByLabel('Page ranges', { exact: true }).fill('1-9')
  await page.getByRole('button', { name: 'Split file' }).click()
  await expect(page.getByRole('alert')).toContainText('Page 9 doesn\'t exist')
})

test('organize deletes, copies and reorders with the keyboard', async ({ page }) => {
  await openTool(page, 'organize', await report(3))
  await page.getByRole('button', { name: 'Delete page 2' }).click()
  await page.getByRole('button', { name: 'Insert a blank page after page 3' }).click()
  const handle = page.getByRole('button', { name: 'Move page 1' })
  await handle.focus()
  await page.keyboard.press('Space')
  await page.waitForTimeout(200)
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(200)
  await page.keyboard.press('Space')
  await page.waitForTimeout(300)
  const pages = await textOf((await runTool(page, 'Save new order', 'organize.pdf')).bytes)
  expect(pages[0]).toContain('three')
  expect(pages[1]).toContain('one')
  expect(pages[2].trim()).toBe('')
})

test('organize reorders by dragging', async ({ page }) => {
  await openTool(page, 'organize', await report(3))
  await page.getByRole('button', { name: 'Move page 3' }).dragTo(page.getByRole('button', { name: 'Move page 1' }), { steps: 12 })
  await page.waitForTimeout(300)
  const pages = await textOf((await runTool(page, 'Save new order', 'drag.pdf')).bytes)
  expect(pages[0]).toContain('three')
})

test('extract and delete use the pages that were clicked', async ({ page }) => {
  await openTool(page, 'extract', await report())
  await page.getByRole('button', { name: 'Page 2', exact: true }).click()
  await page.getByRole('button', { name: 'Page 4', exact: true }).click()
  await expect(page.getByLabel('Pages to keep')).toHaveValue('2, 4')
  expect(await textOf((await runTool(page, 'Extract pages', 'extract.pdf')).bytes)).toHaveLength(2)
  await page.goto('/#/delete')
  await page.getByRole('button', { name: 'Page 1', exact: true }).click()
  const pages = await textOf((await runTool(page, 'Delete 1 page', 'delete.pdf')).bytes)
  expect(pages).toHaveLength(4)
  expect(pages[0]).toContain('two')
})

test('rotate, crop and pages per sheet save a file', async ({ page }) => {
  await openTool(page, 'rotate', await report(2))
  await runTool(page, 'Rotate pages', 'rotate.pdf')
  await page.goto('/#/crop')
  await runTool(page, 'Crop pages', 'crop.pdf')
  await page.goto('/#/sheet')
  expect(await textOf((await runTool(page, 'Make sheets', 'sheet.pdf')).bytes)).toHaveLength(1)
})

test('pages per sheet keeps turned pages upright', async ({ page }) => {
  await openTool(page, 'sheet', pdf('turned.pdf', await rotatedPdf()))
  await page.getByRole('radio', { name: '4' }).check()
  await page.waitForTimeout(800)
  const dark = await page.locator('.sheet canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    let count = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] < 128) count++
    return count / (data.length / 4)
  })
  expect(dark).toBeGreaterThan(0.0005)
  expect(dark).toBeLessThan(0.05)
  await runTool(page, 'Make sheets', 'sheet-turned.pdf')
})

test('watermark and page numbers land on turned pages', async ({ page }) => {
  await openTool(page, 'watermark', pdf('turned.pdf', await rotatedPdf()))
  expect((await textOf((await runTool(page, 'Add watermark', 'watermark.pdf')).bytes)).every((text) => text.includes('DRAFT'))).toBe(true)
  await page.goto('/#/numbers')
  await page.getByLabel('Text', { exact: true }).fill('Page {n} of {total}')
  await page.getByLabel('Position').selectOption('top-right')
  const pages = await textOf((await runTool(page, 'Add page numbers', 'numbers.pdf')).bytes)
  expect(pages[2]).toContain('Page 3 of 4')
})

test('watermark accepts any language', async ({ page }) => {
  await openTool(page, 'watermark', await report(1))
  await page.getByRole('textbox', { name: 'Text' }).fill('খসড়া 草稿')
  const pages = await textOf((await runTool(page, 'Add watermark', 'watermark-bengali.pdf')).bytes)
  expect(pages[0]).not.toContain('?')
})

test('edit adds text, drawings and highlights', async ({ page }) => {
  await openTool(page, 'edit', pdf('turned.pdf', await rotatedPdf()))
  const layer = page.getByTestId('layer-2')
  await layer.scrollIntoViewIfNeeded()
  const box = (await layer.boundingBox())!
  const drag = async (x1: number, y1: number, x2: number, y2: number) => {
    await page.mouse.move(box.x + x1, box.y + y1)
    await page.mouse.down()
    await page.mouse.move(box.x + (x1 + x2) / 2, box.y + (y1 + y2) / 2 + 10, { steps: 5 })
    await page.mouse.move(box.x + x2, box.y + y2, { steps: 5 })
    await page.mouse.up()
  }
  await page.getByRole('button', { name: 'Add text', exact: true }).click()
  await page.mouse.click(box.x + 60, box.y + 60)
  await page.getByLabel('Text', { exact: true }).last().fill('Added note')
  await page.getByRole('button', { name: 'Highlight' }).click()
  await drag(60, 200, 260, 230)
  await page.getByRole('button', { name: 'Draw' }).click()
  await drag(300, 100, 480, 160)
  await page.getByRole('button', { name: 'Oval' }).click()
  await drag(400, 250, 560, 340)
  await expect(layer.locator('[data-item]')).toHaveCount(4)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(layer.locator('[data-item]')).toHaveCount(3)
  await page.getByRole('button', { name: 'Redo' }).click()
  const pages = await textOf((await runTool(page, 'Save changes', 'edit.pdf')).bytes)
  expect(pages[1]).toContain('Added note')
  expect(pages[0]).not.toContain('Added note')
})

test('edit moves and deletes with the keyboard', async ({ page }) => {
  await openTool(page, 'edit', await report(1))
  const layer = page.getByTestId('layer-1')
  await page.getByRole('button', { name: 'Box', exact: true }).click()
  const box = (await layer.boundingBox())!
  await page.mouse.move(box.x + 100, box.y + 100)
  await page.mouse.down()
  await page.mouse.move(box.x + 200, box.y + 180, { steps: 4 })
  await page.mouse.up()
  const shape = layer.locator('[data-item]')
  const before = Number(await shape.getAttribute('x'))
  await page.locator('body').press('ArrowRight')
  expect(Number(await shape.getAttribute('x'))).toBeCloseTo(before + 1)
  await page.locator('body').press('Delete')
  await expect(shape).toHaveCount(0)
})

test('sign places a drawn signature', async ({ page }) => {
  await openTool(page, 'sign', await report(1))
  const pad = (await page.getByTestId('signature-pad').boundingBox())!
  await page.mouse.move(pad.x + 30, pad.y + 80)
  await page.mouse.down()
  for (const [x, y] of [[60, 30], [90, 90], [130, 40], [180, 80], [230, 50]]) await page.mouse.move(pad.x + x, pad.y + y, { steps: 4 })
  await page.mouse.up()
  await page.getByRole('button', { name: 'Place signature' }).click()
  await page.getByTestId('layer-1').click({ position: { x: 300, y: 300 } })
  await expect(page.getByTestId('layer-1').locator('image')).toHaveCount(1)
  await runTool(page, 'Save signed PDF', 'sign.pdf')
})

test('forms are filled and can be flattened', async ({ page }) => {
  await openTool(page, 'forms', pdf('form.pdf', await formPdf()))
  await page.getByLabel('Full name').fill('Ada Lovelace')
  await page.getByLabel('Subscribe').check()
  await page.getByLabel('Plan').selectOption('Pro')
  await page.getByLabel(/Lock the answers/).check()
  const pages = await textOf((await runTool(page, 'Save form', 'form.pdf')).bytes)
  expect(pages[0]).toContain('Ada Lovelace')
  await page.goto('/#/flatten')
  await runTool(page, 'Flatten form', 'flatten.pdf')
})

test('redacted text is gone from the file', async ({ page }) => {
  await openTool(page, 'redact', await report(2))
  await page.setViewportSize({ width: 1280, height: 1400 }) // Keeps the whole page on screen
  const layer = page.getByTestId('layer-1')
  const box = (await layer.boundingBox())!
  const scale = box.width / 595
  await page.mouse.move(box.x + 50 * scale, box.y + (842 - 420) * scale)
  await page.mouse.down()
  await page.mouse.move(box.x + 300 * scale, box.y + (842 - 392) * scale, { steps: 5 })
  await page.mouse.up()
  const { bytes } = await runTool(page, 'Redact permanently', 'redact.pdf')
  expect((await textOf(bytes)).join('').trim()).toBe('')
  expect(bytes.includes('Secret Author')).toBe(false)
})

test('images become a PDF, and pages become images', async ({ page }) => {
  await openTool(page, 'images-to-pdf', png, { ...png, name: 'second.png' })
  expect(await textOf((await runTool(page, 'Make PDF', 'images.pdf')).bytes)).toHaveLength(2)
  await openTool(page, 'pdf-to-images', await report(1))
  const { bytes, name } = await runTool(page, 'Save as images', 'page.jpg')
  expect(name).toBe('report-1.jpg')
  expect([...bytes.subarray(0, 2)]).toEqual([0xff, 0xd8])
})

test('text comes out as Word and plain text, and goes back in', async ({ page }) => {
  await openTool(page, 'pdf-to-word', await report(2))
  expect((await runTool(page, 'Convert to Word', 'word.docx')).name).toBe('report.docx')
  await page.goto('/#/pdf-to-text')
  await expect(page.getByLabel('Text from the PDF')).toHaveValue(/Page two marker/)
  expect((await runTool(page, 'Save as text file', 'text.txt')).bytes.toString()).toContain('Page one marker')
  await page.goto('/#/text-to-pdf')
  await page.getByLabel('Your text').fill('Hello there\n\nবাংলা লেখা\n\n' + 'Some longer words to wrap. '.repeat(200))
  const pages = await textOf((await runTool(page, 'Make PDF', 'from-text.pdf')).bytes)
  expect(pages.length).toBeGreaterThan(1)
  expect(pages[0]).toContain('Hello there')
  expect(pages[0]).not.toContain('?')
})

test('compress shrinks photos and keeps the text', async ({ page }) => {
  const original = await photoPdf()
  await openTool(page, 'compress', pdf('photo.pdf', original))
  const { bytes } = await runTool(page, 'Compress file', 'compress.pdf')
  expect(bytes.length).toBeLessThan(original.length / 4)
  expect((await textOf(bytes))[0]).toContain('Caption stays selectable')
})

test('a scan becomes searchable', async ({ page }) => {
  await openTool(page, 'grayscale', await report(1))
  const scan = (await runTool(page, 'Make grayscale', 'scan.pdf')).bytes
  expect((await textOf(scan)).join('').trim()).toBe('')
  await page.goto('about:blank')
  await openTool(page, 'searchable', pdf('scan.pdf', scan))
  const { bytes } = await runTool(page, 'Recognize text', 'searchable.pdf')
  expect((await textOf(bytes))[0]).toMatch(/confidential/)
})

test('a password locks the file, and the right one opens it', async ({ page }) => {
  await openTool(page, 'protect', await report(1))
  await page.getByLabel('Password', { exact: true }).fill('correct horse')
  await page.getByLabel('Repeat password').fill('correct horsE')
  await page.getByRole('button', { name: 'Add password' }).click()
  await expect(page.getByRole('alert')).toContainText('don’t match')
  await page.getByLabel('Repeat password').fill('correct horse')
  const { bytes } = await runTool(page, 'Add password', 'protect.pdf')
  await expect(textOf(bytes)).rejects.toThrow()
  expect(await textOf(bytes, 'correct horse')).toHaveLength(1)

  await page.goto('about:blank')
  await openTool(page, 'unlock', pdf('locked.pdf', bytes))
  await page.getByLabel('Password').fill('nope')
  await page.getByRole('button', { name: 'Open file' }).click()
  await expect(page.getByRole('alert')).toContainText('didn\'t open')
  await page.getByLabel('Password').fill('correct horse')
  await page.getByRole('button', { name: 'Open file' }).click()
  expect(await textOf((await runTool(page, 'Save without password', 'unlock.pdf')).bytes)).toHaveLength(1)
})

test('document details can be removed', async ({ page }) => {
  await openTool(page, 'details', await report(1))
  await expect(page.getByLabel('Author')).toHaveValue('Secret Author')
  await page.getByRole('radio', { name: 'Remove them all' }).check()
  await runTool(page, 'Remove details', 'details.pdf')
})

test('results flow into the next tool', async ({ page }) => {
  await openTool(page, 'rotate', await report(2))
  await runTool(page, 'Rotate pages', 'chain.pdf')
  await page.getByLabel('Keep working on this file').selectOption('compress')
  await expect(page.getByRole('heading', { name: 'Compress PDF' })).toBeVisible()
  await expect(page.getByText('report-rotated.pdf')).toBeVisible()
})

test('no screen is wider than a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openTool(page, 'merge', await report(2))
  for (const tool of ['', 'merge', 'organize', 'edit', 'sign', 'redact', 'watermark', 'crop', 'sheet', 'pdf-to-text', 'compress', 'details']) {
    await page.goto(`/#/${tool}`)
    await page.waitForTimeout(400)
    expect(await page.evaluate(() => document.documentElement.scrollWidth), tool || 'home').toBe(390)
  }
})

test('files that are not PDFs are explained', async ({ page }) => {
  await openTool(page, 'merge', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') })
  await expect(page.getByRole('alert')).toContainText('notes.txt wasn’t added'.replace('’', "'"))
})
