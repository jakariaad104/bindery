import { Search, X } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { useWorkspace } from '../state/workspace'
import { GROUPS } from '../tools/registry'
import { Dropzone, Problems, useFilePicker } from './Dropzone'

// The PDF engine is large, so it loads once there is a file to show.
const FileThumb = lazy(async () => ({ default: (await import('./FileThumb')).FileThumb }))

export function Home() {
  const { files, clear } = useWorkspace()
  const [query, setQuery] = useState('')
  const picker = useFilePicker('any')
  const kinds = new Set(files.map((file) => file.kind))
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const groups = GROUPS.map((group) => ({
    ...group,
    tools: group.tools.filter((tool) => {
      const text = `${tool.name} ${tool.about}`.toLowerCase()
      const fits = files.length === 0 || (tool.accepts !== null && (kinds.has(tool.accepts) || (tool.mixed && kinds.has('image'))))
      return fits && words.every((word) => text.includes(word))
    }),
  })).filter((group) => group.tools.length > 0)

  return (
    <>
      <section className="mat hero">
        <div>
          {files.length === 0 ? (
            <>
              <h1>Do anything with a PDF, without uploading it</h1>
              <p>Edit the text, sign, merge, convert and protect. It’s free, with no sign-up and no limits, because all the work happens on your own device.</p>
            </>
          ) : (
            <>
              <h1>{files.length === 1 ? 'Your file is on the table' : `${files.length} files on the table`}</h1>
              <p>Pick a tool below to get started.</p>
              <div className="row">
                {picker.element}
                <button className="button light" onClick={picker.open}>Add more files</button>
                <button className="button ghost" onClick={clear}><X aria-hidden /> Clear</button>
              </div>
            </>
          )}
          <Problems />
        </div>
        {files.length === 0
          ? <Dropzone kind="any" />
          : <ul className="spread">{files.slice(0, 4).map((file) => <li key={file.id}><Suspense><FileThumb file={file} width={150} /></Suspense><span>{file.name}</span></li>)}</ul>}
      </section>

      <section className="index" aria-label="Tools">
        <label className="search">
          <Search aria-hidden size={18} />
          <input type="search" placeholder="Find a tool" aria-label="Find a tool" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        {groups.length === 0 && <p>No tool matches “{query}”. Try a word like “merge” or “sign”.</p>}
        <div className="groups">
          {groups.map((group) => (
            <section key={group.name}>
              <h2>{group.name}</h2>
              <ul>
                {group.tools.map((tool) => (
                  <li key={tool.id}>
                    <a href={`#/${tool.id}`}>
                      <tool.icon aria-hidden size={22} strokeWidth={1.6} />
                      <span><strong>{tool.name}</strong>{tool.about}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </section>
    </>
  )
}
