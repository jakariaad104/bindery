import { PDFDict, PDFInvalidObject, PDFName, PDFRawStream } from '@cantoo/pdf-lib'
import { openPdf } from './document'
import { UserError } from './types'

export interface ProtectOptions {
  password: string
  allowPrinting: boolean
  allowCopying: boolean
  allowEditing: boolean
}

/** Encrypts a PDF with AES-256. Permissions are requests that PDF readers choose to honour. */
export async function protectPdf(bytes: Uint8Array, options: ProtectOptions): Promise<Uint8Array> {
  if (!options.password) throw new UserError('Enter a password.')
  const doc = await openPdf(bytes)
  const restricted = !(options.allowPrinting && options.allowCopying && options.allowEditing)
  doc.encrypt({
    userPassword: options.password,
    // With limits in place, the everyday password must not also grant owner rights.
    ownerPassword: restricted ? crypto.randomUUID() + crypto.randomUUID() : options.password,
    permissions: {
      printing: options.allowPrinting ? 'highResolution' : false,
      copying: options.allowCopying,
      modifying: options.allowEditing,
      annotating: options.allowEditing,
      fillingForms: options.allowEditing,
      documentAssembly: options.allowEditing,
      contentAccessibility: true,
    },
  })
  return doc.save()
}

export async function decryptPdf(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const doc = await openPdf(bytes, password)
  // The old encryption record and index streams stay behind as unused objects. Some
  // readers, pdf-lib included, find them and still treat the file as encrypted.
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    const type = object instanceof PDFRawStream ? object.dict.get(PDFName.of('Type')) : undefined
    const isIndex = type === PDFName.of('XRef') || type === PDFName.of('ObjStm')
    const isEncryption = object instanceof PDFDict && object.has(PDFName.of('StmF')) && object.has(PDFName.of('StrF'))
    if (object instanceof PDFInvalidObject || isIndex || isEncryption) doc.context.delete(ref)
  }
  return doc.save()
}

export interface Metadata { title: string; author: string; subject: string; keywords: string }

export async function readMetadata(bytes: Uint8Array): Promise<Metadata & { creator: string; producer: string; created: string }> {
  const doc = await openPdf(bytes)
  const safe = <T>(read: () => T | undefined) => {
    try { return read() } catch { return undefined }
  }
  return {
    title: safe(() => doc.getTitle()) ?? '',
    author: safe(() => doc.getAuthor()) ?? '',
    subject: safe(() => doc.getSubject()) ?? '',
    keywords: safe(() => doc.getKeywords()) ?? '',
    creator: safe(() => doc.getCreator()) ?? '',
    producer: safe(() => doc.getProducer()) ?? '',
    created: safe(() => doc.getCreationDate())?.toLocaleString() ?? '',
  }
}

export async function writeMetadata(bytes: Uint8Array, meta: Metadata): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  doc.setTitle(meta.title)
  doc.setAuthor(meta.author)
  doc.setSubject(meta.subject)
  doc.setKeywords(meta.keywords.split(',').map((word) => word.trim()).filter(Boolean))
  doc.setModificationDate(new Date())
  // The XMP packet repeats these fields, and would now contradict them.
  dropXmp(doc)
  return doc.save()
}

/** Removes the document properties and XMP packet: author, software and dates. */
export async function stripMetadata(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await openPdf(bytes)
  dropXmp(doc)
  const info = doc.context.trailerInfo.Info
  if (info) {
    const dict = doc.context.lookup(info) as { keys?: () => PDFName[]; delete?: (key: PDFName) => void } | undefined
    for (const key of dict?.keys?.() ?? []) dict?.delete?.(key)
  }
  return doc.save()
}

function dropXmp(doc: Awaited<ReturnType<typeof openPdf>>) {
  const key = PDFName.of('Metadata')
  const ref = doc.catalog.get(key)
  doc.catalog.delete(key)
  // Deleting the object too, or the old packet would stay readable in the file.
  if (ref && 'objectNumber' in ref) doc.context.delete(ref as never)
}
