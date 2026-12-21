import { Check, Download, FolderDown } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PDF_TYPE, UserError, type OutputFile, type Progress } from '../engine/types'
import { download, downloadZip, formatSize } from '../state/download'
import { useWorkspace } from '../state/workspace'
import { TOOLS } from '../tools/registry'

interface Props {
  /** What sits on the cutting mat: pages, files or a preview. */
  stage: ReactNode
  /** Settings shown beside it. */
  children?: ReactNode
  action: string
  disabled?: boolean
  run: (progress: Progress) => Promise<OutputFile[]>
  /** An extra sentence about the result, such as how much space was saved. */
  describe?: (files: OutputFile[]) => ReactNode
}

type State =
  | { step: 'ready'; error?: string }
  | { step: 'working'; fraction: number; label?: string }
  | { step: 'done'; files: OutputFile[] }

/** The layout every tool shares: work on the mat, settings beside it, then the result. */
export function Workbench({ stage, children, action, disabled, run, describe }: Props) {
  const [state, setState] = useState<State>({ step: 'ready' })
  const mounted = useRef(true)
  const result = useRef<HTMLDivElement>(null)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (state.step === 'done') result.current?.focus()
  }, [state.step])

  async function start() {
    setState({ step: 'working', fraction: 0 })
    try {
      const files = await run((fraction, label) => {
        if (mounted.current) setState((current) => ({ step: 'working', fraction, label: label ?? (current.step === 'working' ? current.label : undefined) }))
      })
      if (mounted.current) setState({ step: 'done', files })
    } catch (error) {
      if (!(error instanceof UserError)) console.error(error)
      const message = error instanceof UserError ? error.message : 'Something in this file couldn’t be processed. Your original is unchanged.'
      if (mounted.current) setState({ step: 'ready', error: message })
    }
  }

  return (
    <div className="workbench">
      <div className="mat stage" inert={state.step === 'working'}>{stage}</div>
      <aside className="panel" aria-label="Settings">
        {state.step === 'done' ? (
          <div className="result" ref={result} tabIndex={-1}>
            <Result files={state.files} note={describe?.(state.files)} />
            <button className="button quiet" onClick={() => setState({ step: 'ready' })}>Change settings</button>
          </div>
        ) : (
          <form onSubmit={(event) => { event.preventDefault(); void start() }}>
            <fieldset className="bare" disabled={state.step === 'working'}>
              {children}
              <button className="button primary" disabled={disabled}>{state.step === 'working' ? 'Working…' : action}</button>
            </fieldset>
            <div role="status">
              {state.step === 'working' && (
                <>
                  <progress value={state.fraction || undefined} max={1} />
                  {state.label && <p className="hint">{state.label}</p>}
                </>
              )}
            </div>
            {state.step === 'ready' && state.error && <p className="error" role="alert">{state.error}</p>}
          </form>
        )}
      </aside>
    </div>
  )
}

function Result({ files, note }: { files: OutputFile[]; note?: ReactNode }) {
  const { replaceWith } = useWorkspace()
  const pdfs = files.every((file) => file.type === PDF_TYPE)
  const several = files.length > 1
  const next = TOOLS.filter((tool) => tool.accepts === 'pdf' && (!several || tool.many))
  return (
    <>
      <h2><Check aria-hidden /> {several ? `${files.length} files are ready` : 'Your file is ready'}</h2>
      {note && <p>{note}</p>}
      {several && (
        <button className="button primary" onClick={() => void downloadZip(files)}><FolderDown aria-hidden /> Download all as ZIP</button>
      )}
      <ul className="outputs">
        {files.map((file) => (
          <li key={file.name}>
            <span><strong>{file.name}</strong> {formatSize(file.bytes.length)}</span>
            <button className={several ? 'button small' : 'button primary'} aria-label={`Download ${file.name}`} onClick={() => download(file)}>
              <Download aria-hidden /> Download
            </button>
          </li>
        ))}
      </ul>
      {pdfs && (
        <div className="field">
          <label htmlFor="next-tool">Keep working on {several ? 'these files' : 'this file'}</label>
          <select id="next-tool" value="" onChange={(event) => {
            const id = event.target.value
            void replaceWith(files).then(() => { location.hash = `/${id}` })
          }}>
            <option value="" disabled>Choose the next tool</option>
            {next.map((tool) => <option key={tool.id} value={tool.id}>{tool.name}</option>)}
          </select>
        </div>
      )}
    </>
  )
}
