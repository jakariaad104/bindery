// Copies the files that are loaded on demand (pdf.js, Tesseract and fonts) into
// public/vendor, so the site never has to fetch anything from another server.
import { copyFileSync, cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs'

const out = 'public/vendor'
rmSync(out, { recursive: true, force: true })
for (const dir of ['tesseract', 'fonts']) mkdirSync(`${out}/${dir}`, { recursive: true })

for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `${out}/pdfjs/${dir}`, { recursive: true })
}

copyFileSync('node_modules/tesseract.js/dist/worker.min.js', `${out}/tesseract/worker.min.js`)
for (const variant of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
  const file = `tesseract-core-${variant}.wasm.js`
  copyFileSync(`node_modules/tesseract.js-core/${file}`, `${out}/tesseract/${file}`)
}
for (const language of readdirSync('node_modules/@tesseract.js-data')) {
  const file = `${language}.traineddata.gz`
  copyFileSync(`node_modules/@tesseract.js-data/${language}/4.0.0_best_int/${file}`, `${out}/tesseract/${file}`)
}

const families = { 'noto-sans-bengali': 'bengali' }
for (const family of ['arimo', 'tinos', 'cousine', 'carlito', 'roboto', 'open-sans', 'lora', 'caveat', 'noto-sans-bengali']) {
  const base = `node_modules/@expo-google-fonts/${family}`
  // The fonts' license asks for a copy to travel with them
  copyFileSync(`${base}/LICENSE_FONT`, `${out}/fonts/${families[family] ?? family}-LICENSE.txt`)
  for (const folder of readdirSync(base)) {
    const [, weight, italic] = /^(400|700)[A-Za-z]+?(_Italic)?$/.exec(folder) ?? []
    if (!weight) continue
    const file = readdirSync(`${base}/${folder}`).find((entry) => entry.endsWith('.ttf'))
    copyFileSync(`${base}/${folder}/${file}`, `${out}/fonts/${families[family] ?? family}-${weight}${italic ? '-italic' : ''}.ttf`)
  }
}
