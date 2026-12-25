import '@fontsource-variable/archivo/wdth.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { WorkspaceProvider } from './state/workspace'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorkspaceProvider>
      <App />
    </WorkspaceProvider>
  </StrictMode>,
)

// Keeps a copy of the app on the device, so it opens without a connection.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', async () => {
    try {
      await navigator.serviceWorker.register('./sw.js')
      const { active } = await navigator.serviceWorker.ready
      active?.postMessage({ files: await (await fetch('./offline.json', { cache: 'no-cache' })).json() })
    } catch { /* The app works the same without it, as long as there is a connection. */ }
  })
}
