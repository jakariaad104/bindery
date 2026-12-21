import { useEffect, useState } from 'react'
import { extractPages } from '../engine/pages'
import { UserError } from '../engine/types'
import { useDebounced, useRenderDoc } from '../state/hooks'
import type { WorkFile } from '../state/workspace'
import { PageCanvas } from './PageCanvas'

/**
 * Shows one page exactly as it will be saved, by running the real operation on it.
 * `settings` is anything that changes the outcome; the preview follows it.
 */
export function LivePreview({ file, settings, make }: {
  file: WorkFile; settings: unknown; make: (page: Uint8Array) => Promise<Uint8Array>
}) {
  const [index, setIndex] = useState(0)
  const [bytes, setBytes] = useState<Uint8Array>()
  const [error, setError] = useState('')
  const key = useDebounced(JSON.stringify([index, settings]))
  useEffect(() => {
    let live = true
    void (async () => {
      const page = await extractPages(file.bytes, [index])
      try {
        const result = await make(page)
        if (live) { setBytes(result); setError('') }
      } catch (problem) {
        if (live) { setBytes(page); setError(problem instanceof UserError ? problem.message : '') }
      }
    })()
    return () => { live = false }
    // `key` stands for everything `make` depends on.
  }, [file, key])
  const open = useRenderDoc(bytes)
  return (
    <div className="preview">
      {open ? <PageCanvas open={open} index={0} width={460} /> : <p className="mat-note">Preparing the preview…</p>}
      {error && <p className="mat-note">{error}</p>}
      {file.pages > 1 && (
        <div className="row">
          <button type="button" className="button light small" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous page</button>
          <span className="mat-note">Page {index + 1} of {file.pages}</span>
          <button type="button" className="button light small" disabled={index === file.pages - 1} onClick={() => setIndex(index + 1)}>Next page</button>
        </div>
      )}
    </div>
  )
}
