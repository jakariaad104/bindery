import { strToU8, zipSync } from 'fflate'

export interface Cell { text: string; x: number; y: number; width: number; height: number }

/** Rebuilds rows and columns from where pieces of text sit on a page. */
export function toTable(cells: Cell[]): string[][] {
  const rows: Cell[][] = []
  for (const cell of [...cells].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const middle = cell.y + cell.height / 2
    const row = rows.findLast((entry) => middle > entry[0].y && middle < entry[0].y + entry[0].height)
    if (row) row.push(cell)
    else rows.push([cell])
  }
  // A bullet and its text are one cell, not two
  for (const row of rows) {
    if (row.length === 2 && row[0].text.length === 1 && !/[\p{L}\p{N}]/u.test(row[0].text)) row.splice(0, 2, { ...row[1], text: `• ${row[1].text}`, x: row[0].x, width: row[1].x + row[1].width - row[0].x })
  }
  // Columns are the stretches of the page that cells share. Titles, alone on their row, would bridge them.
  const spans: [number, number][] = []
  for (const cell of rows.filter((row) => row.length > 1).flat()) {
    let [from, to] = [cell.x, cell.x + cell.width]
    for (let i = spans.length - 1; i >= 0; i--) {
      if (spans[i][0] > to || spans[i][1] < from) continue
      from = Math.min(from, spans[i][0])
      to = Math.max(to, spans[i][1])
      spans.splice(i, 1)
    }
    spans.push([from, to])
  }
  spans.sort((a, b) => a[0] - b[0])
  if (spans.length === 0) return rows.map((row) => [row.map((cell) => cell.text).join(' ')])
  return rows.map((row) => {
    const line: string[] = Array.from({ length: spans.length }, () => '')
    for (const cell of row) {
      const distance = ([from, to]: [number, number]) => (cell.x > to ? cell.x - to : cell.x + cell.width < from ? from - cell.x - cell.width : 0)
      const column = row.length === 1 && cell.x < spans[0][1] ? 0 : spans.reduce((best, span, i) => (distance(span) < distance(spans[best]) ? i : best), 0)
      line[column] = line[column] ? `${line[column]} ${cell.text}` : cell.text
    }
    return line
  })
}

/** Reads "1,234.50", "-3" or "(20)" as numbers. Anything ambiguous stays as text, such as codes with leading zeros. */
export function asNumber(text: string): number | null {
  const value = text.trim()
  const match = /^(\()?([-−+]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\))?$/.exec(value)
  if (!match || Boolean(match[1]) !== Boolean(match[5]) || /^0\d/.test(match[3]) || match[3].replaceAll(',', '').length > 15) return null
  const size = Number(match[3].replaceAll(',', '') + (match[4] ?? ''))
  return match[1] || match[2] === '-' || match[2] === '−' ? -size : size
}

const escapeXml = (text: string) => text.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!).replace(/[^\P{Cc}\t\n\r]/gu, '')
const columnName = (index: number): string => (index >= 26 ? columnName(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26))

/** Writes an Excel workbook with one sheet for each table. */
export function toXlsx(sheets: { name: string; rows: string[][] }[]): Uint8Array {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${office}"><sheets>${sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
  }
  sheets.forEach(({ rows }, i) => {
    const widths = rows.reduce<number[]>((all, row) => { row.forEach((text, c) => { all[c] = Math.min(60, Math.max(all[c] ?? 8, text.length + 2)) }); return all }, [])
    const body = rows.map((row, r) => `<row r="${r + 1}">${row.map((text, c) => {
      if (!text) return ''
      const at = `${columnName(c)}${r + 1}`
      const value = asNumber(text)
      return value === null ? `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>` : `<c r="${at}"><v>${value}</v></c>`
    }).join('')}</row>`).join('')
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet xmlns="${main}">${widths.length ? `<cols>${widths.map((width, c) => `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${body}</sheetData></worksheet>`
  })
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(head + xml)])))
}

/** Quotes as needed, and stops cells from running as formulas when the file is opened in a spreadsheet. */
export function toCsv(rows: string[][]): string {
  return rows.map((row) => row.map((text) => {
    const safe = /^[=+\-@\t\r]/.test(text) && asNumber(text) === null ? `'${text}` : text
    return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
  }).join(',')).join('\r\n')
}
