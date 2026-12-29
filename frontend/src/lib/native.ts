// The Android app (android/) shows this same frontend in a WebView and hands it `NicheNative`, a
// message port. Here is everything the page says over it: downloads the app fetches in the
// background, the lock screen's controls, and what a WebView lacks (sharing, the clipboard).
// The desktop app (desktop/) speaks it too, and has more to say: lib/desktop.ts.
// In a browser `native` is undefined, and nothing here runs.

import { contrast, parseHex } from './theme'

/** Bumped when the app and the page would no longer understand each other. Must match BRIDGE in android/…/WebFiles.kt. */
export const BRIDGE = 1
/** Where the app shows the page before it knows the server. Must match SETUP in android/…/MainActivity.kt. */
export const SETUP_HOST = 'niche.invalid'

interface Port {
  postMessage(message: string): void
  addEventListener(type: 'message', cb: (e: { data: string }) => void): void
  /** Only the desktop app has this: what it tells the page about itself (lib/desktop.ts). */
  desktop?: { server: string | null }
}

/** A song for the app to fetch; the page hands over the whole list, in order. */
export interface NativeDownload {
  id: string
  title: string
  url: string
  /** Its cover at the sizes the page asks for, kept beside it. */
  covers: string[]
}

type FromApp =
  | { t: 'reply'; id: number; value?: unknown; error?: string }
  | { t: 'action'; action: MediaSessionAction; seekTime?: number; seekOffset?: number }
  | { t: 'keyboard'; open: boolean }
  | { t: 'progress'; id: string; part: number }
  | { t: 'done'; id: string; bytes: number }
  | { t: 'failed'; id: string; why: 'refused' | 'network' | 'full' }

export class NativeDownloadError extends Error {
  constructor(readonly why: 'refused' | 'network' | 'full') {
    super(why)
  }
}

export function connectNative(port: Port) {
  let nextId = 1
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const actions = new Map<MediaSessionAction, MediaSessionActionHandler>()
  /** What became of each song handed over, for whoever asks after it. */
  const outcomes = new Map<string, number | NativeDownloadError>()
  const parts = new Map<string, number>()
  const watchers = new Set<() => void>()
  const listeners = new Map<string, Set<(m: object) => void>>()

  const tell = (t: string, body: object = {}) => port.postMessage(JSON.stringify({ t, ...body }))
  const ask = <T>(t: string, body: object = {}) =>
    new Promise<T>((resolve, reject) => {
      const id = nextId++
      waiting.set(id, { resolve: resolve as (v: unknown) => void, reject })
      tell(t, { ...body, id })
    })

  port.addEventListener('message', (e) => {
    const m = JSON.parse(e.data) as FromApp
    if (m.t === 'reply') {
      const w = waiting.get(m.id)
      waiting.delete(m.id)
      if (m.error !== undefined) w?.reject(new Error(m.error))
      else w?.resolve(m.value)
    } else if (m.t === 'action') actions.get(m.action)?.({ action: m.action, seekTime: m.seekTime ?? undefined, seekOffset: m.seekOffset })
    // The page ends at the keyboard's edge; the bars at its foot (Shell, PlayerBar) stay behind the keyboard, as in a browser.
    else if (m.t === 'keyboard') document.documentElement.toggleAttribute('data-keyboard', m.open)
    else if (listeners.has(m.t)) listeners.get(m.t)!.forEach((cb) => cb(m))
    else if (m.t === 'progress' || m.t === 'done' || m.t === 'failed') {
      if (m.t === 'progress') parts.set(m.id, m.part)
      else outcomes.set(m.id, m.t === 'done' ? m.bytes : new NativeDownloadError(m.why))
      watchers.forEach((cb) => cb())
    }
  })

  return {
    tell,
    /** Hears one kind of message that isn't for this file. The way to stop. */
    on(t: string, cb: (m: object) => void) {
      const all = listeners.get(t) ?? new Set()
      listeners.set(t, all.add(cb))
      return () => void all.delete(cb)
    },
    actions,
    /** The songs on this device, by id, with their size in bytes. */
    downloads: () => ask<Record<string, number>>('downloads'),
    /** Replaces the list of songs to fetch. The app works through it, open or not. */
    fetch(songs: NativeDownload[]) {
      for (const s of songs) {
        outcomes.delete(s.id)
        parts.delete(s.id)
      }
      tell('fetch', { songs })
    },
    /** Resolves with a song's size once it is here. */
    arrived: (id: string, onPart: (part: number) => void, signal: AbortSignal) =>
      new Promise<number>((resolve, reject) => {
        let told = 0
        const look = () => {
          const o = outcomes.get(id)
          const part = parts.get(id) ?? 0
          if (o === undefined && !signal.aborted) return part !== told ? onPart((told = part)) : undefined
          watchers.delete(look)
          signal.removeEventListener('abort', look)
          if (typeof o === 'number') resolve(o)
          else reject(o ?? new DOMException('', 'AbortError'))
        }
        watchers.add(look)
        signal.addEventListener('abort', look)
        look()
      }),
    drop: (ids: string[]) => ask<null>('drop', { ids }),
    /** Deletes every song and cover that isn't in these lists. */
    prune: (songs: string[], covers: string[]) => tell('prune', { songs, covers }),
    /** Sign-out: every song, cover and unfinished download goes. */
    clear: () => tell('clear'),
    /** Checks an address and opens the app there; rejects with why not. */
    connect: (address: string) => ask<null>('connect', { address }),
    /** Back to the question which server. */
    changeServer: () => tell('changeServer'),
  }
}

export type Native = ReturnType<typeof connectNative>

const port = (globalThis as { NicheNative?: Port }).NicheNative
export const native: Native | undefined = port && connectNative(port)
/** The page is to ask which server, not to show one. */
export const isSetup = () => (port?.desktop ? !port.desktop.server : !!native && location.host === SETUP_HOST)

/** Gives the page the browser features a WebView doesn't have. Before the first render. */
export function installNative(n: Native) {
  installMediaSession(n)
  // A desktop's webview has a clipboard, and saves a picture as a browser does.
  if (!port?.desktop) installWebView(n)
}

function installWebView(n: Native) {
  installShare(n)
  // A WebView refuses the clipboard's own permission, and over http there is none.
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => n.tell('copy', { text }) } })
}

let paint = () => {}
let over: string | undefined

/**
 * The status and navigation bars take the page's colour, in every frame of a fade (lib/fade.ts): in the apps,
 * and in a browser that colours its own by the page. Before the first render.
 */
export function installBars(n?: Native) {
  const root = document.documentElement
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  let last = ''
  let was: boolean | undefined
  paint = () => {
    const bg = over || document.body.style.getPropertyValue('--bg')
    if (!bg || bg === last) return
    last = bg
    if (meta) meta.content = bg
    const light = over ? contrast(parseHex(over), [0, 0, 0]) > contrast(parseHex(over), [255, 255, 255]) : root.style.getPropertyValue('color-scheme') === 'light'
    // A desktop's title bar is only light or dark.
    if (!port?.desktop || light !== was) n?.tell('bars', { color: bg, light })
    was = light
  }
  new MutationObserver(() => paint()).observe(document.body, { attributes: true, attributeFilter: ['style'] })
  paint()
}
/** The bars' colour while something with its own colours covers the page; without one, the page's again. */
export function paintBars(color?: string) {
  over = color
  paint()
}

function installMediaSession(n: Native) {
  let metadata: MediaMetadata | null = null
  let playbackState: MediaSessionPlaybackState = 'none'
  let position = { at: 0, duration: 0, position: 0, rate: 0 }
  const session = {
    get metadata() {
      return metadata
    },
    set metadata(m: MediaMetadata | null) {
      metadata = m
      n.tell('metadata', m ? { title: m.title, artist: m.artist, album: m.album, artwork: m.artwork[0]?.src } : {})
    },
    get playbackState() {
      return playbackState
    },
    set playbackState(s: MediaSessionPlaybackState) {
      if (s === playbackState) return
      playbackState = s
      n.tell('playback', { state: s })
    },
    setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
      if (handler) n.actions.set(action, handler)
      else n.actions.delete(action)
    },
    setPositionState(s?: MediaPositionState) {
      const next = { at: performance.now(), duration: s?.duration ?? 0, position: s?.position ?? 0, rate: s?.playbackRate ?? 1 }
      // The player says so four times a second; the system counts on by itself, so only a jump is news.
      const expected = position.position + (playbackState === 'playing' ? ((next.at - position.at) / 1000) * position.rate : 0)
      if (next.duration === position.duration && next.rate === position.rate && Math.abs(next.position - expected) < 1) return
      position = next
      n.tell('position', { duration: next.duration, position: next.position, rate: next.rate })
    },
  }
  Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: session })
  const g = globalThis as { MediaMetadata?: unknown }
  g.MediaMetadata ??= class {
    title = ''
    artist = ''
    album = ''
    artwork: MediaImage[] = []
    constructor(init: MediaMetadataInit = {}) {
      Object.assign(this, init)
    }
  }
}

function installShare(n: Native) {
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d?: ShareData) => d?.files?.length === 1 })
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: async (d: ShareData) => {
      const file = d.files![0]!
      const url = await new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(r.result as string)
        r.onerror = () => reject(r.error)
        r.readAsDataURL(file)
      })
      n.tell('share', { name: file.name, type: file.type, data: url.slice(url.indexOf(',') + 1) })
    },
  })
}
