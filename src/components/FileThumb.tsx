import { useEffect, useState } from 'react'
import { useRenderDoc } from '../state/hooks'
import type { WorkFile } from '../state/workspace'
import { PageCanvas } from './PageCanvas'

export function FileThumb({ file, width }: { file: WorkFile; width: number }) {
  return file.kind === 'image' ? <ImageThumb file={file} width={width} /> : <PdfThumb file={file} width={width} />
}

function PdfThumb({ file, width }: { file: WorkFile; width: number }) {
  const open = useRenderDoc(file.locked ? undefined : file.bytes)
  return open
    ? <PageCanvas open={open} index={0} width={width} />
    : <div className="sheet blank" style={{ width, aspectRatio: '1 / 1.414' }}>{file.locked ? 'Locked' : ''}</div>
}

function ImageThumb({ file, width }: { file: WorkFile; width: number }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.type }))
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return <img className="sheet" src={url || undefined} alt="" style={{ width }} />
}
