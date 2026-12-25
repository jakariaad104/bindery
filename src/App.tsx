import { lazy, Suspense, useEffect } from 'react'
import { DropAnywhere } from './components/Dropzone'
import { Home } from './components/Home'
import { useHash } from './state/hooks'
import { findTool } from './tools/registry'

const ToolPage = lazy(() => import('./components/ToolPage'))

export function App() {
  const tool = findTool(useHash())
  useEffect(() => {
    document.title = tool ? `${tool.name} | Bindery` : 'Bindery: PDF tools that keep your files private'
    scrollTo(0, 0)
  }, [tool])

  return (
    <>
      <a className="skip" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</a>
      <header className="site-header">
        <a href="#/" className="brand"><img src="./icon.svg" alt="" width={28} height={28} /> Bindery</a>
        {tool && <a href="#/">All tools</a>}
      </header>
      <main id="main" tabIndex={-1}>
        {tool ? <Suspense fallback={<p className="loading">Opening {tool.name}…</p>}><ToolPage key={tool.id} tool={tool} /></Suspense> : <Home />}
      </main>
      <footer className="site-footer">
        <p>Bindery works on your files inside this browser tab. They aren’t uploaded, and closing the tab clears them. After your first visit it also works offline, and your browser can install it as an app.</p>
      </footer>
      <DropAnywhere />
    </>
  )
}
