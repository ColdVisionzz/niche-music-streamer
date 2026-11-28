import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/instrument-serif/400.css'
import '@fontsource/instrument-serif/400-italic.css'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import './styles/global.css'
import { App } from './App'
import { migrateLegacyKeys } from './session'

for (const store of [localStorage, sessionStorage]) {
  try {
    migrateLegacyKeys(store)
  } catch {
    /* storage unavailable */
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
