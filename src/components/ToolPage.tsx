import { Plus } from 'lucide-react'
import { Suspense, useState } from 'react'
import { useWorkspace, type WorkFile } from '../state/workspace'
import type { Tool } from '../tools/registry'
import { Dropzone, Problems, useFilePicker } from './Dropzone'
import { TextField } from './fields'

const NO_FILE = { id: 'none', name: 'document.pdf', type: '', kind: 'pdf', bytes: new Uint8Array(), pages: 0, locked: false } satisfies WorkFile

export default function ToolPage({ tool }: { tool: Tool }) {
  const { files } = useWorkspace()
  const [chosen, setChosen] = useState('')
  const usable = files.filter((file) => file.kind === tool.accepts || (tool.mixed && file.kind === 'image'))
  const file = usable.find((entry) => entry.id === chosen) ?? usable.at(-1) // The newest, which is the one just added
  const locked = tool.many ? usable.find((entry) => entry.locked) : file?.locked ? file : undefined
  const picker = useFilePicker(tool.mixed ? 'any' : tool.accepts ?? 'any')

  return (
    <div className="tool">
      <div className="tool-head">
        <div>
          <h1>{tool.name}</h1>
          <p>{tool.about}</p>
        </div>
        {tool.accepts && file && (
          <div className="row">
            {!tool.many && usable.length > 1 && (
              <select aria-label="File to work on" value={file.id} onChange={(event) => setChosen(event.target.value)}>
                {usable.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
              </select>
            )}
            {!tool.many && usable.length === 1 && <span className="file-name">{file.name}</span>}
            {picker.element}
            <button className="button small" onClick={async () => { setChosen(''); picker.open() }}>
              <Plus aria-hidden /> Add {tool.accepts === 'image' ? 'images' : 'files'}
            </button>
          </div>
        )}
      </div>
      <Problems />
      {tool.accepts && !file ? <div className="mat empty"><Dropzone kind={tool.mixed ? 'any' : tool.accepts} /></div>
        : locked ? <div className="mat empty"><UnlockCard key={locked.id} file={locked} /></div>
          : (
            <Suspense fallback={<p className="loading">Opening {tool.name}…</p>}>
              <tool.component key={tool.many ? 'many' : file?.id} files={usable} file={file ?? NO_FILE} />
            </Suspense>
          )}
    </div>
  )
}

function UnlockCard({ file }: { file: WorkFile }) {
  const { unlock, remove } = useWorkspace()
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  return (
    <form className="dropzone" onSubmit={async (event) => {
      event.preventDefault()
      try {
        await unlock(file.id, password)
      } catch (problem) {
        setError(problem instanceof Error ? problem.message : 'The file couldn’t be opened.')
      }
    }}>
      <p>{file.name} has a password</p>
      <TextField label="Password" type="password" value={password} onChange={setPassword} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="button primary">Open file</button>
        <button type="button" className="button quiet" onClick={() => remove(file.id)}>Remove it</button>
      </div>
    </form>
  )
}
