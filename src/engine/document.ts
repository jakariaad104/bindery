import { EncryptedPDFError, PDFDocument } from '@cantoo/pdf-lib'
import { UserError } from './types'

export class PasswordNeeded extends UserError {}

/** Opens a PDF for editing, turning library errors into ones people can act on. */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PDFDocument> {
  try {
    const doc = await PDFDocument.load(bytes, { password, updateMetadata: false })
    doc.getPageCount()
    return doc
  } catch (error) {
    if (error instanceof EncryptedPDFError) throw new PasswordNeeded('This file needs a password.')
    if (error instanceof Error && /password/i.test(error.message)) {
      throw new PasswordNeeded("That password didn't open the file. Check it and try again.")
    }
    throw new UserError("This file can't be read. It may be damaged, or not a PDF.")
  }
}

export async function newPdf(): Promise<PDFDocument> {
  const doc = await PDFDocument.create()
  doc.setCreator('Bindery')
  return doc
}
