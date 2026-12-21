import { expect, type Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

type Upload = { name: string; mimeType: string; buffer: Buffer }
export const pdf = (name: string, buffer: Buffer): Upload => ({ name, mimeType: 'application/pdf', buffer })

export async function openTool(page: Page, tool: string, ...files: Upload[]) {
  await page.goto(`/#/${tool}`)
  if (files.length) await page.getByTestId('file-input').setInputFiles(files)
}

/** Presses the tool's main button, downloads the result and keeps a copy in test-results. */
export async function runTool(page: Page, action: string, name: string) {
  await page.getByRole('button', { name: action, exact: true }).click()
  await expect(page.getByRole('heading', { name: /ready/ })).toBeVisible({ timeout: 60_000 })
  const waiting = page.waitForEvent('download')
  await page.getByRole('button', { name: /^Download/ }).first().click()
  const download = await waiting
  const bytes = readFileSync(await download.path())
  mkdirSync('test-results/outputs', { recursive: true })
  writeFileSync(`test-results/outputs/${name}`, bytes)
  return { bytes, name: download.suggestedFilename() }
}

/** The text of each page, read by a separate copy of pdf.js. */
export async function textOf(bytes: Buffer, password?: string) {
  const doc = await getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 }).promise
  const pages: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const { items } = await (await doc.getPage(i)).getTextContent()
    pages.push(items.map((item) => ('str' in item ? item.str : '')).join(' '))
  }
  return pages
}
