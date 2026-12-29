import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/700.css'
import './styles/global.css'
import { App } from './App'
import { installFeel } from './lib/feel'
import { paintIdle } from './lib/theme'
import { desktopApp } from './lib/desktop'
import { installBars, installNative, isSetup, native } from './lib/native'
import { migrateLegacyKeys } from './session'
import { ServerView } from './views/ServerView'

for (const store of [localStorage, sessionStorage]) {
  try {
    migrateLegacyKeys(store)
  } catch {
    /* storage unavailable */
  }
}

// The palette chosen on this device, before the first render.
paintIdle()

if (native) installNative(native)
installBars(native)
installFeel()

// Keeps covers across sign-ins. Only exists in secure contexts (HTTPS or localhost).
if (!isSetup() && !desktopApp) navigator.serviceWorker?.register('/sw.js').catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isSetup() ? <ServerView /> : <App />}
  </StrictMode>,
)
