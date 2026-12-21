import { zip } from 'fflate'
import { baseName, type OutputFile } from '../engine/types'

export function download(file: OutputFile) {
  const url = URL.createObjectURL(new Blob([file.bytes], { type: file.type }))
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export async function downloadZip(files: OutputFile[]) {
  // The contents are already compressed, so storing them is much faster.
  const entries = Object.fromEntries(files.map((file) => [file.name, file.bytes]))
  const bytes = await new Promise<Uint8Array>((resolve, reject) =>
    zip(entries, { level: 0 }, (error, data) => (error ? reject(error) : resolve(data))))
  const name = `${baseName(files[0].name).replace(/-\d+$/, '')}.zip`
  download({ name, bytes: bytes as Uint8Array<ArrayBuffer>, type: 'application/zip' })
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
