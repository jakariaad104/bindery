import { createContext, use, useCallback, useMemo, useState, type ReactNode } from 'react'
import { PDF_TYPE, type OutputFile } from '../engine/types'

export type FileKind = 'pdf' | 'image'
export interface WorkFile {
  id: string
  name: string
  type: string
  kind: FileKind
  bytes: Uint8Array
  pages: number
  locked: boolean
  /** The original was damaged, and its pages were saved as pictures. */
  recovered?: boolean
}

interface Workspace {
  files: WorkFile[]
  /** Problems from the last batch of added files, one sentence each. */
  problems: string[]
  add: (files: Iterable<File>) => Promise<void>
  replaceWith: (outputs: OutputFile[]) => Promise<void>
  remove: (id: string) => void
  reorder: (ids: string[]) => void
  unlock: (id: string, password: string) => Promise<void>
  clear: () => void
}

const Context = createContext<Workspace | null>(null)

async function readFile(name: string, type: string, bytes: Uint8Array): Promise<WorkFile> {
  const base = { id: crypto.randomUUID(), name, bytes, pages: 1, locked: false }
  // Some systems leave the type blank, so check for the PDF signature too.
  const header = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  if (type === PDF_TYPE || header.includes('%PDF-')) {
    const { openPdf, PasswordNeeded } = await import('../engine/document')
    try {
      const doc = await openPdf(bytes)
      return { ...base, type: PDF_TYPE, kind: 'pdf', pages: doc.getPageCount() }
    } catch (error) {
      if (error instanceof PasswordNeeded) return { ...base, type: PDF_TYPE, kind: 'pdf', pages: 0, locked: true }
      return { ...base, ...(await recover(bytes)), type: PDF_TYPE, kind: 'pdf', recovered: true }
    }
  }
  if (type.startsWith('image/')) return { ...base, type, kind: 'image' }
  throw new Error('It is not a PDF or an image.')
}

/** Saves what can still be drawn of a file too damaged to edit, as pictures of its pages. */
async function recover(bytes: Uint8Array): Promise<{ bytes: Uint8Array; pages: number }> {
  try {
    const { rasterizePdf } = await import('../engine/raster')
    const { openPdf } = await import('../engine/document')
    const saved = await rasterizePdf(bytes, { dpi: 200, quality: 0.88 })
    return { bytes: saved, pages: (await openPdf(saved)).getPageCount() }
  } catch {
    throw new Error('It is too damaged to read, or not really a PDF.')
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [files, setFiles] = useState<WorkFile[]>([])
  const [problems, setProblems] = useState<string[]>([])

  const add = useCallback(async (incoming: Iterable<File>) => {
    const added: WorkFile[] = []
    const failed: string[] = []
    for (const file of incoming) {
      try {
        const read = await readFile(file.name, file.type, new Uint8Array(await file.arrayBuffer()))
        added.push(read)
        if (read.recovered) failed.push(`${file.name} was damaged. Its pages were recovered as pictures, so their text can’t be edited.`)
      } catch (error) {
        failed.push(`${file.name} wasn't added. ${error instanceof Error ? error.message : ''}`)
      }
    }
    setFiles((current) => [...current, ...added])
    setProblems(failed)
  }, [])

  const replaceWith = useCallback(async (outputs: OutputFile[]) => {
    setFiles(await Promise.all(outputs.map((file) => readFile(file.name, file.type, file.bytes))))
    setProblems([])
  }, [])

  const unlock = useCallback(async (id: string, password: string) => {
    const file = files.find((entry) => entry.id === id)
    if (!file) return
    const { decryptPdf } = await import('../engine/security')
    const { openPdf } = await import('../engine/document')
    const bytes = await decryptPdf(file.bytes, password)
    const pages = (await openPdf(bytes)).getPageCount()
    setFiles((current) => current.map((entry) => (entry.id === id ? { ...entry, bytes, pages, locked: false } : entry)))
  }, [files])

  const value = useMemo<Workspace>(() => ({
    files, problems, add, replaceWith, unlock,
    remove: (id) => setFiles((current) => current.filter((file) => file.id !== id)),
    reorder: (ids) => setFiles((current) => {
      const moved = ids.flatMap((id) => current.find((file) => file.id === id) ?? [])
      return [...moved, ...current.filter((file) => !ids.includes(file.id))]
    }),
    clear: () => { setFiles([]); setProblems([]) },
  }), [files, problems, add, replaceWith, unlock])

  return <Context value={value}>{children}</Context>
}

export function useWorkspace(): Workspace {
  const workspace = use(Context)
  if (!workspace) throw new Error('useWorkspace must be used inside WorkspaceProvider')
  return workspace
}
