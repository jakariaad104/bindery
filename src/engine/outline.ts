import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib'
import { newPdf, openPdf } from './document'

export interface Bookmark { title: string; page: number; level: number }
const name = (key: string) => PDFName.of(key)

/** Lists a document's bookmarks in order. `level` is how deeply each is nested. */
export function readBookmarks(doc: PDFDocument): Bookmark[] {
  const { context, catalog } = doc
  const pages = new Map(doc.getPages().map((page, index) => [page.ref.toString(), index]))
  const found: Bookmark[] = []
  const seen = new Set<PDFObject>()

  function pageOf(value: PDFObject | undefined): number | undefined {
    let target = context.lookup(value)
    if (target instanceof PDFString || target instanceof PDFHexString || target instanceof PDFName) target = context.lookup(namedDestination(target.decodeText()))
    if (target instanceof PDFDict) target = target.lookup(name('D'))
    const first = target instanceof PDFArray ? target.get(0) : undefined
    return first instanceof PDFRef ? pages.get(first.toString()) : first instanceof PDFNumber ? first.asNumber() : undefined
  }
  function namedDestination(key: string): PDFObject | undefined {
    const old = catalog.lookup(name('Dests'))
    if (old instanceof PDFDict && old.get(name(key))) return old.get(name(key))
    const names = catalog.lookup(name('Names'))
    const search = (node: unknown): PDFObject | undefined => {
      if (!(node instanceof PDFDict)) return undefined
      const leaves = node.lookup(name('Names'))
      if (leaves instanceof PDFArray) {
        for (let i = 0; i + 1 < leaves.size(); i += 2) {
          const text = leaves.lookup(i)
          if ((text instanceof PDFString || text instanceof PDFHexString) && text.decodeText() === key) return leaves.get(i + 1)
        }
      }
      const kids = node.lookup(name('Kids'))
      if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) { const hit = search(kids.lookup(i)); if (hit) return hit }
      return undefined
    }
    return names instanceof PDFDict ? search(names.lookup(name('Dests'))) : undefined
  }
  function visit(node: unknown, level: number) {
    for (let entry = node; entry instanceof PDFDict && !seen.has(entry); entry = entry.lookup(name('Next'))) {
      seen.add(entry)
      const title = entry.lookup(name('Title'))
      const action = entry.lookup(name('A'))
      const page = pageOf(entry.get(name('Dest')) ?? (action instanceof PDFDict ? action.get(name('D')) : undefined))
      if (page !== undefined && (title instanceof PDFString || title instanceof PDFHexString)) found.push({ title: title.decodeText().trim(), page, level })
      visit(entry.lookup(name('First')), level + 1)
    }
  }
  const outlines = catalog.lookup(name('Outlines'))
  if (outlines instanceof PDFDict) visit(outlines.lookup(name('First')), 0)
  return found
}

export function writeBookmarks(doc: PDFDocument, bookmarks: Bookmark[]) {
  const { context, catalog } = doc
  catalog.delete(name('Outlines'))
  if (bookmarks.length === 0) return
  interface Node { ref: PDFRef; dict: PDFDict; children: Node[] }
  const root: Node = { ref: context.nextRef(), dict: context.obj({ Type: 'Outlines' }), children: [] }
  const path: Node[] = [root]
  for (const { title, page, level } of bookmarks) {
    // A bookmark can only be one step deeper than the one before it
    path.length = Math.min(path.length, Math.max(0, level) + 1)
    const target = doc.getPage(Math.min(Math.max(0, page), doc.getPageCount() - 1)).ref
    const node: Node = { ref: context.nextRef(), dict: context.obj({ Title: PDFHexString.fromText(title), Dest: [target, 'XYZ', null, null, null] }), children: [] }
    path.at(-1)!.children.push(node)
    path.push(node)
  }
  const finish = (node: Node) => {
    const { children } = node
    children.forEach((child, i) => {
      child.dict.set(name('Parent'), node.ref)
      if (i > 0) child.dict.set(name('Prev'), children[i - 1].ref)
      if (i < children.length - 1) child.dict.set(name('Next'), children[i + 1].ref)
      finish(child)
    })
    if (children.length) {
      node.dict.set(name('First'), children[0].ref)
      node.dict.set(name('Last'), children.at(-1)!.ref)
      node.dict.set(name('Count'), PDFNumber.of(children.length))
    }
    context.assign(node.ref, node.dict)
  }
  finish(root)
  catalog.set(name('Outlines'), root.ref)
  catalog.set(name('PageMode'), name('UseOutlines'))
}

export async function setBookmarks(bytes: Uint8Array, bookmarks: Bookmark[]): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  writeBookmarks(doc, bookmarks)
  return doc.save()
}

/** Merges files, keeping their bookmarks. Each file can also get a bookmark of its own. */
export async function mergeWithBookmarks(files: { name: string; bytes: Uint8Array }[], nameEach: boolean): Promise<Uint8Array> {
  const out = await newPdf()
  const bookmarks: Bookmark[] = []
  for (const file of files) {
    const source = await openPdf(file.bytes)
    const start = out.getPageCount()
    for (const page of await out.copyPages(source, source.getPageIndices())) out.addPage(page)
    if (nameEach) bookmarks.push({ title: file.name, page: start, level: 0 })
    bookmarks.push(...readBookmarks(source).map((entry) => ({ ...entry, page: entry.page + start, level: entry.level + Number(nameEach) })))
  }
  writeBookmarks(out, bookmarks)
  return out.save()
}
