// React.lazy for the views that load on demand, surviving a deploy: a tab
// opened before it asks for a chunk the server no longer has, gets index.html, and the import
// fails. A reload picks up the new build. At most once per 10 s, so a chunk that really is broken
// can't loop; and never while music plays: the page's error boundary offers the reload instead.
import { lazy as reactLazy } from 'react'

const KEY = 'niche.chunkReload'

export const lazy: typeof reactLazy = (load) =>
  reactLazy(() =>
    load().catch((err: unknown) => {
      let reload = false
      try {
        const playing = [...document.querySelectorAll('audio')].some((a) => !a.paused)
        reload = !playing && Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) > 10_000
        if (reload) sessionStorage.setItem(KEY, String(Date.now()))
      } catch {} // no sessionStorage, no guard against a loop: no reload
      if (!reload) throw err
      location.reload()
      return new Promise<never>(() => {}) // Suspense keeps its fallback until the page goes
    }),
  )
