import { drawVisual } from './geometry'
import { openPdf } from './document'
import { renderPage, releaseCanvas, withRenderDoc } from './render'
import { UserError, type Progress } from './types'

export const LANGUAGES = [
  ['eng', 'English'], ['ben', 'Bengali'], ['hin', 'Hindi'], ['ara', 'Arabic'], ['spa', 'Spanish'], ['fra', 'French'],
  ['deu', 'German'], ['por', 'Portuguese'], ['rus', 'Russian'], ['ind', 'Indonesian'],
] as const
export type Language = (typeof LANGUAGES)[number][0]

const DPI = 200

/**
 * Adds an invisible, selectable text layer to scanned pages. The pages look the same.
 * Everything Tesseract needs is served with the site, so pages never leave the device.
 */
export async function makeSearchable(bytes: Uint8Array, language: Language, skipTextPages: boolean, progress?: Progress): Promise<{ bytes: Uint8Array; recognized: number }> {
  progress?.(0, 'Loading text recognition')
  const { createWorker, OEM } = await import('tesseract.js')
  const path = new URL('vendor/tesseract', document.baseURI).href
  let pageStart = 0
  let pageShare = 0
  const worker = await createWorker(language, OEM.LSTM_ONLY, {
    workerPath: `${path}/worker.min.js`,
    corePath: path,
    langPath: path,
    workerBlobURL: false,
    logger: (event) => {
      if (event.status === 'recognizing text') progress?.(pageStart + event.progress * pageShare)
    },
  })
  try {
    await worker.setParameters({ user_defined_dpi: String(DPI) })
    const out = await openPdf(bytes)
    let recognized = 0
    await withRenderDoc(bytes, async (doc) => {
      pageShare = 1 / doc.numPages
      for (let i = 0; i < doc.numPages; i++) {
        pageStart = i / doc.numPages
        progress?.(pageStart, `Reading page ${i + 1} of ${doc.numPages}`)
        const source = await doc.getPage(i + 1)
        if (skipTextPages && (await source.getTextContent()).items.some((item) => 'str' in item && item.str.trim())) continue
        const { canvas } = await renderPage(source, DPI / 72)
        const { data } = await worker.recognize(canvas, { pdfTextOnly: true }, { text: true, pdf: true })
        releaseCanvas(canvas)
        if (!data.pdf || !data.text.trim()) continue
        const [layer] = await out.embedPdf(new Uint8Array(data.pdf))
        const page = out.getPage(i)
        drawVisual(page, ({ width, height }) => page.drawPage(layer, { x: 0, y: 0, width, height }))
        recognized++
      }
    })
    if (recognized === 0) {
      throw new UserError(skipTextPages
        ? 'No scanned text was found. Pages that already have selectable text were skipped.'
        : 'No text was recognized. Text recognition works best on clear, upright scans in the language you choose.')
    }
    return { bytes: await out.save(), recognized }
  } finally {
    await worker.terminate()
  }
}
