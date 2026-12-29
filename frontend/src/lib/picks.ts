// Staff picks: albums an admin chose to show off, in the sidecar's picks.json. Everyone sees them
// (on home, and a pin beside them in every list of albums); only admins change them, from the album page.
import type { Album } from '../api/subsonic'
import type { PickEntry } from '../api/niche'
import { useApp } from '../AppContext'
import { createAlbumStore, snapshotOf } from './albumState'

export const picksStore = createAlbumStore<PickEntry>((niche) => niche.picks())

export function usePicks() {
  const { notify } = useApp()
  const state = picksStore.use()

  async function toggle(album: Pick<Album, 'id' | 'artist' | 'name' | 'year'>) {
    const was = picksStore.get().albums?.[album.id]
    picksStore.put(album.id, was ? undefined : { at: new Date().toISOString(), ...snapshotOf(album) })
    try {
      await (was ? state.niche.removePick(album.id) : state.niche.addPick(album.id, snapshotOf(album)))
    } catch (err) {
      picksStore.put(album.id, was)
      notify(err instanceof Error ? `Couldn’t change the staff picks: ${err.message}` : 'Couldn’t change the staff picks', 'error')
    }
  }

  return { ...state, isPicked: (id: string) => !!state.albums?.[id], toggle }
}
