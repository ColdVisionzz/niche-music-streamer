// The app around the page (native.ts) has something newer: itself, or these screens. It says so in
// the background; this keeps it for the notice (components/Toasts.tsx). In a browser there is never one.
import { native, type Native } from './native'

export interface Update {
  /** The app itself; the server's newer screens, already here; or the one asked for went wrong. */
  kind: 'app' | 'page' | 'failed'
  version?: string
  /** It is here and only needs a restart. Without it the app opens where to get it. */
  restart?: boolean
}

/** What the notice says and what its button is called; without a button there is nothing to do about it. */
export function updateText(u: Update, asked: boolean): { message: string; button?: string } {
  if (u.kind === 'failed') return { message: 'the update didn’t work. niche tries again later' }
  if (u.kind === 'page') return { message: 'niche has new screens', button: 'reload' }
  if (u.restart) return asked ? { message: `updating to niche ${u.version}…` } : { message: `niche ${u.version} is ready`, button: 'restart' }
  return { message: `niche ${u.version} is out`, button: 'get it' }
}

export function createUpdates(app: Pick<Native, 'on' | 'tell'> | undefined) {
  let now: { update: Update; asked: boolean } | null = null
  const watchers = new Set<() => void>()
  const set = (next: typeof now) => {
    now = next
    watchers.forEach((cb) => cb())
  }
  app?.on('update', (m) => {
    const { kind, version, restart } = m as Update
    if (kind === 'app' || kind === 'page' || kind === 'failed') set({ update: { kind, version, restart }, asked: false })
  })
  // One found before this page was there to hear it. An app from before updates doesn't know the question.
  app?.tell('updates')
  return {
    get: () => now,
    subscribe(cb: () => void) {
      watchers.add(cb)
      return () => void watchers.delete(cb)
    },
    /** Yes: the app restarts, reloads the page, or opens the download. */
    take() {
      if (!now) return
      app?.tell('update')
      set(now.update.restart ? { ...now, asked: true } : null)
    },
    /** Not now. It is offered again when the page next starts. */
    later: () => set(null),
  }
}

export const updates = createUpdates(native)
