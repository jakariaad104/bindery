/** Reads the EXIF orientation of a JPEG. Phones store most portrait photos sideways. */
export function jpegOrientation(bytes: Uint8Array): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 2
  while (offset + 10 < view.byteLength) {
    const marker = view.getUint16(offset)
    if (marker === 0xffda || marker >> 8 !== 0xff) break
    if (marker === 0xffe1 && view.getUint32(offset + 4) === 0x45786966) {
      const tiff = offset + 10
      if (tiff + 8 > view.byteLength) break
      const little = view.getUint16(tiff) === 0x4949
      const dir = tiff + view.getUint32(tiff + 4, little)
      if (dir + 2 > view.byteLength) break
      const entries = view.getUint16(dir, little)
      for (let i = 0; i < entries && dir + 14 + i * 12 <= view.byteLength; i++) {
        const entry = dir + 2 + i * 12
        if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little) || 1
      }
      break
    }
    offset += 2 + view.getUint16(offset + 2)
  }
  return 1
}

/** Wraps text to a width, breaking inside words only when a single word is too long. */
export function wrapText(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    for (const word of paragraph.split(/(?<= )/)) {
      if (measure((line + word).trimEnd()) <= width) {
        line += word
        continue
      }
      if (line.trim()) lines.push(line.trimEnd())
      line = word
      while (measure(line.trimEnd()) > width) {
        const letters = [...line]
        let count = letters.length - 1
        while (count > 1 && measure(letters.slice(0, count).join('')) > width) count--
        count = Math.max(1, count)
        if (letters.length <= 1) break
        lines.push(letters.slice(0, count).join(''))
        line = letters.slice(count).join('')
      }
    }
    lines.push(line.trimEnd())
  }
  return lines
}
