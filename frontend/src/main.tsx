import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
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

// Keeps covers across sign-ins. Only exists in secure contexts (HTTPS or localhost).
navigator.serviceWorker?.register('/sw.js').catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
