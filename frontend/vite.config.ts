import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { DESKTOP } from './src/lib/desktop'
import { BRIDGE } from './src/lib/native'

// No @types/node here; this is the one place that reads the environment.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env

const built = new Date().toISOString()

/** What every module's source says, by its path from here. */
const sources = new Map<string, string>()
let root = ''
/** The same for two builds of the same source, whenever and wherever they were made. */
async function sourceHash(assets: string[]) {
  const all = [...sources].map(([id, code]) => id + '\0' + code).concat(assets).sort().join('\0')
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(all)))
  return [...hash.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// In dev, proxy the Subsonic API to the running Caddy so the origin matches production.
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'sources',
      enforce: 'pre',
      apply: 'build',
      configResolved: (c) => void (root = c.root),
      transform(code, id) {
        sources.set(id.replace(root, ''), code.replaceAll('\r\n', '\n'))
      },
    },
    {
      // The files the app needs to open offline (src/lib/offline.ts). Not the .woff fonts: every browser with a service worker takes .woff2.
      name: 'shell-list',
      async generateBundle(_, bundle) {
        const files = [...Object.keys(bundle).filter((f) => f.startsWith('assets/') && !f.endsWith('.woff')), 'favicon.svg', 'manifest.webmanifest', 'icons/192.png']
        // The apps take over a newer build from their server by this (android/…/WebFiles.kt, desktop/app/src/web.rs).
        const source = await sourceHash(Object.keys(bundle).filter((f) => !/\.(js|css)$/.test(f)))
        this.emitFile({ type: 'asset', fileName: 'shell.json', source: JSON.stringify({ files: files.map((f) => '/' + f), built, source, bridge: BRIDGE, desktop: DESKTOP }) })
      },
    },
  ],
  // Shown on the admin tab. GIT_COMMIT comes from the Dockerfile's build arg.
  define: {
    __BUILD_TIME__: JSON.stringify(built),
    __GIT_COMMIT__: JSON.stringify(env.GIT_COMMIT || 'unknown'),
  },
  // The CSP allows fonts from 'self' only, so small font subsets must not be inlined as data: URLs.
  build: { assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined) },
  server: {
    proxy: { '/rest': 'http://localhost:8080' },
  },
})
