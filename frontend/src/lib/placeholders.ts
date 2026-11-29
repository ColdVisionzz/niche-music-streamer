// Blurred stand-ins for covers while they load (server/placeholders.ts): one small JSON file
// per sign-in, kept in IndexedDB so the next visit has them before the server answers.
import { useEffect, useSyncExternalStore } from 'react'
import type { NicheClient } from '../api/niche'
import { useApp } from '../AppContext'
import { idbGet, idbSet } from './idb'

const KEY = 'placeholders'
let covers: Record<string, string> = {}
let loadedFor: NicheClient | null = null
let builtFor: NicheClient | null = null
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
const set = (next: Record<string, string>) => {
  covers = next
  subscribers.forEach((cb) => cb())
}

async function load(niche: NicheClient) {
  loadedFor = niche
  const cached = await idbGet<Record<string, string>>(KEY)
  if (cached && loadedFor === niche && !Object.keys(covers).length) set(cached)
  try {
    const file = await niche.placeholders()
    if (loadedFor !== niche) return
    set({ ...covers, ...file.covers })
    void idbSet(KEY, file.covers)
  } catch {
    /* no placeholders: covers just fade in */
  }
}

/** The data URI to show while cover `id` loads, if there is one. */
export function usePlaceholder(id: string | undefined): string | undefined {
  const { niche } = useApp()
  useEffect(() => {
    if (loadedFor !== niche) void load(niche)
  }, [niche])
  return useSyncExternalStore(subscribe, () => (id && covers[id]) || undefined)
}

const idle = () => new Promise((r) => (window.requestIdleCallback ?? setTimeout)(r))

/** Admins only, once per sign-in: the sidecar makes placeholders for new covers, a batch per call, in idle time. */
export async function buildPlaceholders(niche: NicheClient, ids: string[]) {
  if (builtFor === niche) return
  builtFor = niche
  for (;;) {
    await idle()
    if (builtFor !== niche) return
    const res = await niche.buildPlaceholders(ids).catch(() => null)
    const added = res ? Object.keys(res.covers).length : 0
    if (added) {
      set({ ...covers, ...res!.covers })
      void idbSet(KEY, covers)
    }
    if (!res?.remaining || !added) return
  }
}

export function resetPlaceholders() {
  loadedFor = builtFor = null
  set({})
}
