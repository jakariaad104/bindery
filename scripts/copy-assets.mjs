// Copies the runtime files that pdf.js and Tesseract load on demand into
// public/vendor, so the site never has to fetch anything from a CDN.
import { cpSync, mkdirSync, rmSync } from 'node:fs'

const out = 'public/vendor'
rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/tesseract`, { recursive: true })

for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `${out}/pdfjs/${dir}`, { recursive: true })
}

cpSync('node_modules/tesseract.js/dist/worker.min.js', `${out}/tesseract/worker.min.js`)
for (const variant of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
  const file = `tesseract-core-${variant}.wasm.js`
  cpSync(`node_modules/tesseract.js-core/${file}`, `${out}/tesseract/${file}`)
}
cpSync(
  'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
  `${out}/tesseract/eng.traineddata.gz`,
)
