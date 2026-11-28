// Which albums the owner has listened to: the sidecar's listened.json.
// Toggles are optimistic and roll back if the sidecar refuses.
import type { Album } from '../api/subsonic'
import type { ListenedEntry } from '../api/niche'
import { useApp } from '../AppContext'
import { createAlbumStore, snapshotOf } from './albumState'

export const listenedStore = createAlbumStore<ListenedEntry>((niche) => niche.listened())

export function useListened() {
  const { notify } = useApp()
  const state = listenedStore.use()

  async function toggle(album: Pick<Album, 'id' | 'artist' | 'name' | 'year'>) {
    const was = listenedStore.get().albums?.[album.id]
    listenedStore.put(album.id, was ? undefined : { at: new Date().toISOString(), ...snapshotOf(album) })
    try {
      if (was) await state.niche.unmarkListened(album.id)
      else listenedStore.put(album.id, await state.niche.markListened(album.id, snapshotOf(album)))
    } catch (err) {
      listenedStore.put(album.id, was)
      notify(err instanceof Error ? `Couldn’t save listened state: ${err.message}` : 'Couldn’t save listened state', 'error')
    }
  }

  return { ...state, isListened: (id: string) => !!state.albums?.[id], toggle }
}
