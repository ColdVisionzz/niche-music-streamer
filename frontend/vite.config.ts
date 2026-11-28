import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In dev, proxy the Subsonic API to the running Caddy so the origin matches production.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '/rest': 'http://localhost:8080' },
  },
})
