import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { photoPdf, photoPng, textPdf } from '../fixtures'
import { openTool, pdf, runTool, textOf } from './helpers'

/** Ignores spaces, which pdf.js reports wherever the font changes. */
const tight = (text: string) => text.replace(/\s+/g, '')
const sample = (name: string) => pdf(`${name}.pdf`, readFileSync(`tests/samples/${name}.pdf`))

test.beforeEach(({ page }) => { page.on('pageerror', (error) => { throw error }) })

/** Clicks existing text by its position in the page's list of lines. */
const line = (page: Page, id: number, layer = 1) => page.getByTestId(`layer-${layer}`).locator(`[data-line="${id}"]`)

test('text that is already there can be retyped', async ({ page }) => {
  await openTool(page, 'edit', sample('chrome'))
  await line(page, 0).click()
  const box = page.getByLabel('Edit text')
  await expect(box).toHaveValue('Invoice number 2047')
  await box.fill('Invoice number 3180, paid')
  await box.press('Enter')
  await expect(box).toHaveCount(0)
  const [text] = await textOf((await runTool(page, 'Save changes', 'retype.pdf')).bytes)
  expect(tight(text)).toContain('Invoicenumber3180,paid')
  expect(text).not.toContain('2047')
})

test('a paragraph rewraps, and text can be restyled, undone and deleted', async ({ page }) => {
  await openTool(page, 'edit', sample('office'))
  await line(page, 1).click()
  await page.keyboard.press('Escape')
  await page.getByRole('radio', { name: 'Paragraph' }).check()
  await page.getByRole('button', { name: 'Change the words' }).click()
  const box = page.getByLabel('Edit text')
  await box.fill((await box.inputValue()).replace('trims,', 'gathers, trims, carefully presses,'))
  await box.press('Enter')
  await page.getByLabel('Color').fill('#0f7343')
  await line(page, 4).click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Delete')
  await expect(line(page, 4)).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(line(page, 4)).toHaveCount(1)
  await page.getByRole('button', { name: 'Redo' }).click()
  const [text] = await textOf((await runTool(page, 'Save changes', 'paragraph.pdf')).bytes)
  expect(text.replace(/\s+/g, ' ')).toContain('gathers, trims, carefully presses, folds')
  expect(text).not.toContain('Total due')
})

test('text moves by dragging', async ({ page }) => {
  await openTool(page, 'edit', sample('chrome'))
  const before = (await line(page, 0).boundingBox())!
  await page.mouse.move(before.x + 40, before.y + 10)
  await page.mouse.down()
  await page.mouse.move(before.x + 140, before.y + 60, { steps: 5 })
  await page.mouse.up()
  const after = (await line(page, 0).boundingBox())!
  expect(after.x - before.x).toBeCloseTo(100, -1)
  await expect(page.getByLabel('Edit text')).toHaveCount(0)
  await runTool(page, 'Save changes', 'moved.pdf')
})

test('find and replace covers every page, and undo reverses it', async ({ page }) => {
  await openTool(page, 'edit', pdf('report.pdf', await textPdf(4)))
  await page.getByLabel('Find', { exact: true }).fill('account 4471')
  await page.getByLabel('Replace with').fill('Client 9')
  await page.getByRole('button', { name: 'Replace all' }).click()
  await expect(page.getByText('Replaced 4 times')).toBeVisible()
  const pages = await textOf((await runTool(page, 'Save changes', 'replace.pdf')).bytes)
  expect(pages.every((text) => tight(text).includes('Client9isconfidential') && !text.includes('4471'))).toBe(true)
})

test('images can be resized, replaced and deleted', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1400 })
  await openTool(page, 'edit', pdf('photo.pdf', await photoPdf()))
  const image = page.getByTestId('layer-1').locator('[data-image]')
  await image.click()
  const before = (await image.boundingBox())!
  const handle = (await page.locator('[data-handle]').boundingBox())!
  await page.mouse.move(handle.x + 6, handle.y + 6)
  await page.mouse.down()
  await page.mouse.move(handle.x - 194, handle.y - 100, { steps: 4 })
  await page.mouse.up()
  expect((await image.boundingBox())!.width).toBeCloseTo(before.width - 200, -1)
  await page.getByTestId('image-input').setInputFiles({ name: 'new.png', mimeType: 'image/png', buffer: photoPng(60, 40) })
  await expect(image).toHaveCount(0)
  await expect(page.getByTestId('layer-1').locator('image')).toHaveCount(1)
  await runTool(page, 'Save changes', 'image.pdf')
})

test('links, comments and marks on text are added', async ({ page }) => {
  await openTool(page, 'edit', sample('chrome'))
  await expect(page.locator('.link-area')).toHaveCount(1) // The link already in the file
  const target = (await line(page, 0).boundingBox())!
  const across = async () => {
    await page.mouse.move(target.x - 5, target.y + 8)
    await page.mouse.down()
    await page.mouse.move(target.x + target.width + 5, target.y + 20, { steps: 4 })
    await page.mouse.up()
  }
  await page.getByRole('button', { name: 'Underline' }).click()
  await across()
  await page.getByRole('button', { name: 'Link', exact: true }).click()
  await across()
  await page.getByLabel('Address').fill('javascript:alert(1)')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('alert')).toContainText('no valid address')
  await page.getByLabel('Address').fill('example.org')
  await page.getByRole('button', { name: 'Comment' }).click()
  await page.getByTestId('layer-1').click({ position: { x: 500, y: 300 } })
  await page.getByLabel('Comment', { exact: true }).last().fill('Please check')
  const { bytes } = await runTool(page, 'Save changes', 'links.pdf')
  expect(bytes.length).toBeGreaterThan(10_000)
})

test('a form is built and then filled in', async ({ page }) => {
  await openTool(page, 'form-builder', pdf('blank.pdf', await textPdf(1)))
  await page.getByRole('button', { name: 'Text', exact: true }).click()
  await page.getByTestId('layer-1').click({ position: { x: 100, y: 350 } })
  await page.getByLabel('Field name').fill('Full name')
  await page.getByRole('button', { name: 'Checkbox' }).click()
  await page.getByTestId('layer-1').click({ position: { x: 100, y: 400 } })
  await runTool(page, 'Save form', 'built-form.pdf')
  await page.getByLabel('Keep working on this file').selectOption('forms')
  await page.getByLabel('Full name').fill('Ada')
  await page.getByLabel('Checkbox 1').check()
  await page.getByLabel(/Lock the answers/).check()
  expect((await textOf((await runTool(page, 'Save form', 'filled-form.pdf')).bytes))[0]).toContain('Ada')
})
