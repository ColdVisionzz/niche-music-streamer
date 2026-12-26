// Who you blend with (server/blends.ts): asked for when home or the blend page opens.
import { useEffect, useSyncExternalStore } from 'react'
import type { BlendPage, NicheClient } from '../api/niche'
import { useApp } from '../AppContext'

let page: BlendPage | undefined
let error: Error | undefined
let current: NicheClient | null = null
let asked = 0
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
const tell = () => subscribers.forEach((cb) => cb())

let latest = 0
/** Runs a call and takes over its answer; an earlier one that comes late is dropped. */
export async function updateBlends(call: (niche: NicheClient) => Promise<BlendPage>) {
  const niche = current
  if (!niche) return
  const n = ++latest
  try {
    const next = await call(niche)
    if (niche === current && n === latest) (page = next), (error = undefined), tell()
  } catch (err) {
    if (niche === current && n === latest && !page) (error = err as Error), tell()
    throw err
  }
}

export function resetBlends() {
  current = null
  page = error = undefined
  asked = 0
  tell()
}

const load = () => {
  asked = Date.now()
  updateBlends((n) => n.blends()).catch(() => {}) // the last answer stands, or `error` shows
}

export function useBlends() {
  const { niche } = useApp()
  useEffect(() => {
    if (current !== niche) resetBlends(), (current = niche)
    if (Date.now() - asked > 5000) load()
  }, [niche])
  const p = useSyncExternalStore(subscribe, () => page)
  const e = useSyncExternalStore(subscribe, () => error)
  return { blends: p?.blends, people: p?.people, error: e, retry: load }
}
