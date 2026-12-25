/** Reads PDF content streams: the list of drawing instructions that makes up a page. */
export type Operand =
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'str'; v: Uint8Array }
  | { t: 'arr'; v: Operand[] }
  | { t: 'raw' }

/** One instruction, and where it sits in the stream so that it can be replaced exactly. */
export interface Op { name: string; args: Operand[]; start: number; end: number }

const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0
const isDelimiter = (c: number) => c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37
const hex = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1)

export function parseContent(data: Uint8Array): Op[] {
  const ops: Op[] = []
  let at = 0
  let args: Operand[] = []
  let start = -1

  const skip = () => {
    for (; at < data.length; at++) {
      if (data[at] === 37) while (at < data.length && data[at] !== 10 && data[at] !== 13) at++
      else if (!isSpace(data[at])) return
    }
  }
  const word = () => {
    const from = at
    while (at < data.length && !isSpace(data[at]) && !isDelimiter(data[at])) at++
    return String.fromCharCode(...data.subarray(from, at))
  }

  function literal(): Uint8Array {
    const out: number[] = []
    at++
    for (let depth = 1; at < data.length; at++) {
      const c = data[at]
      if (c === 92) {
        const n = data[++at]
        const plain = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[n]
        if (plain !== undefined) out.push(plain)
        else if (n >= 48 && n <= 55) {
          let value = n - 48
          for (let i = 0; i < 2 && data[at + 1] >= 48 && data[at + 1] <= 55; i++) value = value * 8 + data[++at] - 48
          out.push(value & 255)
        } else if (n === 13) { if (data[at + 1] === 10) at++ } else if (n !== 10) out.push(n)
        continue
      }
      if (c === 40) depth++
      if (c === 41 && --depth === 0) { at++; break }
      out.push(c)
    }
    return Uint8Array.from(out)
  }

  function hexString(): Uint8Array {
    const digits: number[] = []
    for (at++; at < data.length && data[at] !== 62; at++) if (hex(data[at]) >= 0) digits.push(hex(data[at]))
    at++
    if (digits.length % 2) digits.push(0)
    return Uint8Array.from({ length: digits.length / 2 }, (_, i) => digits[i * 2] * 16 + digits[i * 2 + 1])
  }

  /** Reads one operand, or returns null at an operator or the end of an array or dictionary. */
  function operand(): Operand | null {
    skip()
    const c = data[at]
    if (c === 40) return { t: 'str', v: literal() }
    if (c === 47) {
      at++
      return { t: 'name', v: word().replace(/#([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))) }
    }
    if (c === 60 && data[at + 1] === 60) {
      at += 2
      for (;;) {
        skip()
        if (at >= data.length) break
        if (data[at] === 62) { at += 2; break }
        if (!operand()) word()
      }
      return { t: 'raw' }
    }
    if (c === 60) return { t: 'str', v: hexString() }
    if (c === 91) {
      at++
      const items: Operand[] = []
      for (;;) {
        skip()
        if (at >= data.length || data[at] === 93) { at++; break }
        const item = operand()
        if (item) items.push(item)
        else if (!word()) at++
      }
      return { t: 'arr', v: items }
    }
    if ((c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46) {
      const value = Number.parseFloat(word().replace(/^-+/, '-'))
      return { t: 'num', v: Number.isFinite(value) ? value : 0 }
    }
    return null
  }

  while (at < data.length) {
    skip()
    if (at >= data.length) break
    if (start < 0) start = at
    const value = operand()
    if (value) { args.push(value); continue }
    const name = word()
    if (!name) { at++; continue }
    if (name === 'true' || name === 'false' || name === 'null') { args.push({ t: 'raw' }); continue }
    if (name === 'BI') skipInlineImage()
    ops.push({ name, args, start, end: at })
    args = []
    start = -1
  }
  return ops

  function skipInlineImage() {
    // Binary data follows ID. It ends at an EI with white space before it and an operator after.
    while (at < data.length && !(data[at] === 73 && data[at + 1] === 68 && isSpace(data[at + 2]))) at++
    for (at += 3; at < data.length; at++) {
      if (data[at] !== 69 || data[at + 1] !== 73 || !isSpace(data[at - 1])) continue
      const next = data.subarray(at + 2, at + 12)
      if (next.every((c) => isSpace(c) || (c >= 32 && c < 127))) { at += 2; return }
    }
  }
}

/** Replaces some instructions and copies everything else byte for byte. */
export function spliceContent(data: Uint8Array, changes: { start: number; end: number; text: string }[]): Uint8Array {
  const encoder = new TextEncoder()
  const parts: Uint8Array[] = []
  let at = 0
  for (const change of [...changes].sort((a, b) => a.start - b.start)) {
    parts.push(data.subarray(at, change.start), encoder.encode(`\n${change.text}\n`))
    at = change.end
  }
  parts.push(data.subarray(at))
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) { out.set(part, offset); offset += part.length }
  return out
}

export const hexOf = (bytes: Uint8Array) => `<${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}>`
export const num = (value: number) => {
  const text = value.toFixed(5).replace(/\.?0+$/, '')
  return text === '-0' || text === '' ? '0' : text
}
