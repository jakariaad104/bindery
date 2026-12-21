export interface OutputFile {
  name: string
  bytes: Uint8Array<ArrayBuffer>
  type: string
}

/** Reports work done as a fraction from 0 to 1, with an optional label. */
export type Progress = (fraction: number, label?: string) => void

/** An error whose message is written for the person using the app. */
export class UserError extends Error {}

export const PDF_TYPE = 'application/pdf'

export const pdfFile = (name: string, bytes: Uint8Array): OutputFile => ({
  name,
  bytes: bytes as Uint8Array<ArrayBuffer>,
  type: PDF_TYPE,
})

export const baseName = (name: string) => name.replace(/\.[^.]+$/, '')
