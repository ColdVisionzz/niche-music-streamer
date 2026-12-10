import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// No @types/node here; this is the one place that reads the environment.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env

// In dev, proxy the Subsonic API to the running Caddy so the origin matches production.
export default defineConfig({
  plugins: [react()],
  // Shown on the admin tab. GIT_COMMIT comes from the Dockerfile's build arg.
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __GIT_COMMIT__: JSON.stringify(env.GIT_COMMIT || 'unknown'),
  },
  // The CSP allows fonts from 'self' only, so small font subsets must not be inlined as data: URLs.
  build: { assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined) },
  server: {
    proxy: { '/rest': 'http://localhost:8080' },
  },
})
