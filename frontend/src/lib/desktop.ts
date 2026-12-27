// The desktop app (desktop/) shows this same frontend in the system's webview. It speaks the port of
// lib/native.ts, and a little more: it plays the sound itself (player/nativeAudio.ts), keeps the
// sign-in, and is the page's own address, so the server's is another. Undefined everywhere else.
import type { Credentials } from '../api/subsonic'
import { native } from './native'

/** Bumped when the desktop app and the page would no longer understand each other. Must match DESKTOP in desktop/app/src/web.rs. */
export const DESKTOP = 1

export interface DesktopInfo {
  /** The server's origin, unless none was chosen yet. */
  server: string | null
  /** Who stayed signed in. */
  session: Credentials | null
  version: string
}

const info = (globalThis as { NicheNative?: { desktop?: DesktopInfo } }).NicheNative?.desktop
export const desktopApp = info && native ? { ...info, port: native } : undefined

/** Where the web app is, for links to send to others: in the desktop app not where this page is. */
export const webOrigin = () => desktopApp?.server ?? location.origin
/** The server's name, to show. */
export const serverHost = () => webOrigin().replace(/^https?:\/\//, '')
