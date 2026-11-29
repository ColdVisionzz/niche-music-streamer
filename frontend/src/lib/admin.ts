// Whether the signed-in user is a Navidrome admin, loaded once per sign-in.
// Only a convenience for the navigation: the sidecar checks admin rights on every
// /niche/admin request itself.
import { useEffect, useSyncExternalStore } from 'react'
import type { Client } from '../api/subsonic'
import { useApp } from '../AppContext'

let admin: boolean | undefined
let loadedFor: Client | null = null
const subscribers = new Set<() => void>()

function load(client: Client) {
  loadedFor = client
  client.getUser(client.credentials.username).then(
    (u) => loadedFor === client && ((admin = u.adminRole === true), subscribers.forEach((cb) => cb())),
    () => {
      if (loadedFor === client) loadedFor = null // try again on the next mount
    },
  )
}

/** undefined while loading. */
export function useIsAdmin(): boolean | undefined {
  const { client } = useApp()
  useEffect(() => {
    if (loadedFor !== client) load(client)
  }, [client])
  return useSyncExternalStore(
    (cb) => {
      subscribers.add(cb)
      return () => subscribers.delete(cb)
    },
    () => admin,
  )
}

export function resetAdmin() {
  loadedFor = null
  admin = undefined
}
