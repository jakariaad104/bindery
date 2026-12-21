import { FilePlus2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useWorkspace, type FileKind } from '../state/workspace'

const ACCEPT: Record<FileKind | 'any', string> = { pdf: '.pdf,application/pdf', image: 'image/*', any: '.pdf,application/pdf,image/*' }

export function useFilePicker(kind: FileKind | 'any', multiple = true) {
  const { add } = useWorkspace()
  const input = useRef<HTMLInputElement>(null)
  return {
    open: () => input.current?.click(),
    element: (
      <input ref={input} type="file" hidden data-testid="file-input" multiple={multiple} accept={ACCEPT[kind]}
        onChange={(event) => {
          void add([...(event.target.files ?? [])])
          event.target.value = '' // Lets the same file be picked again
        }} />
    ),
  }
}

/** Accepts files dropped anywhere in the window. */
export function DropAnywhere() {
  const { add } = useWorkspace()
  const [over, setOver] = useState(false)
  useEffect(() => {
    let depth = 0
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files')
    const enter = (event: DragEvent) => { if (hasFiles(event)) { depth++; setOver(true) } }
    const leave = (event: DragEvent) => { if (hasFiles(event) && --depth <= 0) { depth = 0; setOver(false) } }
    const move = (event: DragEvent) => { if (hasFiles(event)) event.preventDefault() }
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth = 0
      setOver(false)
      void add([...event.dataTransfer!.files])
    }
    addEventListener('dragenter', enter)
    addEventListener('dragleave', leave)
    addEventListener('dragover', move)
    addEventListener('drop', drop)
    return () => {
      removeEventListener('dragenter', enter)
      removeEventListener('dragleave', leave)
      removeEventListener('dragover', move)
      removeEventListener('drop', drop)
    }
  }, [add])
  return over ? <div className="drop-anywhere">Drop to add your files</div> : null
}

export function Dropzone({ kind, multiple = true }: { kind: FileKind | 'any'; multiple?: boolean }) {
  const picker = useFilePicker(kind, multiple)
  const noun = kind === 'image' ? 'images' : multiple ? 'PDFs' : 'a PDF'
  return (
    <div className="dropzone">
      {picker.element}
      <FilePlus2 aria-hidden size={36} strokeWidth={1.4} />
      <p>Drop {noun} here</p>
      <button type="button" className="button primary" onClick={picker.open}>Choose {kind === 'image' ? 'images' : multiple ? 'files' : 'a file'}</button>
    </div>
  )
}

export function Problems() {
  const { problems } = useWorkspace()
  if (problems.length === 0) return null
  return <div className="error" role="alert">{problems.map((text) => <p key={text}>{text}</p>)}</div>
}
