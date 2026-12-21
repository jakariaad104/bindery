import { degrees, PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { zlibSync } from 'fflate'

const file = async (doc: PDFDocument) => Buffer.from(await doc.save())

/** A document whose pages say "Page one marker" and so on. */
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
export async function textPdf(pages = 5) {
  const doc = await PDFDocument.create()
  doc.setAuthor('Secret Author')
  doc.setTitle('Quarterly report')
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842])
    page.drawText(`Page ${NUMBERS[i]} marker`, { x: 60, y: 760, size: 28, font: bold })
    const body = 'The bindery trims, folds and stitches printed sheets into finished books. '
    page.drawText(body.repeat(6), { x: 60, y: 710, size: 12, font, maxWidth: 470, lineHeight: 18 })
    page.drawText('Account 4471 is confidential', { x: 60, y: 400, size: 14, font })
  }
  return file(doc)
}

/** Pages turned by 0, 90, 180 and 270 degrees, each with a crop box away from 0,0. */
export async function rotatedPdf() {
  const doc = await PDFDocument.create()
  for (const angle of [0, 90, 180, 270]) {
    const page = doc.addPage([500, 700])
    page.drawText(`turned ${angle}`, { x: 200, y: 350, size: 20 })
    page.setCropBox(50, 80, 400, 560)
    page.setRotation(degrees(angle))
  }
  return file(doc)
}

export async function formPdf() {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595, 842])
  const form = doc.getForm()
  form.createTextField('Full name').addToPage(page, { x: 60, y: 700, width: 250, height: 24 })
  form.createCheckBox('Subscribe').addToPage(page, { x: 60, y: 650, width: 18, height: 18 })
  const plan = form.createDropdown('Plan')
  plan.addOptions(['Basic', 'Pro'])
  plan.addToPage(page, { x: 60, y: 600, width: 150, height: 24 })
  return file(doc)
}

/** A soft gradient with a little noise, which compresses like a photograph. */
export function photoPng(width = 1800, height = 1200) {
  const raw = new Uint8Array(height * (width * 3 + 1))
  let seed = 7
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const at = y * (width * 3 + 1) + 1 + x * 3
      raw[at] = (x / width) * 220 + (seed % 12)
      raw[at + 1] = (y / height) * 200 + (seed % 9)
      raw[at + 2] = 120 + (seed % 15)
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head[8] = 8
  head[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array()),
  ])
}

function crc(data: Uint8Array) {
  let value = ~0
  for (const byte of data) {
    value ^= byte
    for (let k = 0; k < 8; k++) value = (value >>> 1) ^ (0xedb88320 & -(value & 1))
  }
  return ~value >>> 0
}

export async function photoPdf() {
  const doc = await PDFDocument.create()
  const image = await doc.embedPng(photoPng())
  const page = doc.addPage([595, 842])
  page.drawImage(image, { x: 40, y: 400, width: 515, height: 343 })
  page.drawText('Caption stays selectable', { x: 40, y: 360, size: 16 })
  return file(doc)
}
