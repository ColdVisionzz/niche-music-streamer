import type { Album, Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { useLongPress } from './useLongPress'

/** What a row stands for: a song, an album, or a song still to be looked up in the library. */
export type MenuFor = { song: Song } | { album: Album } | { find: () => Promise<Song | undefined> }

/**
 * Right-click and long press open the menu of the song or album under them, as handlers to spread
 * on a row or on a list of rows. `of` gets the element pressed; undefined leaves the browser's menu.
 */
export function useMenu(of: (el: Element) => MenuFor | undefined) {
  const { openActions, openAlbum } = useApp()
  return useLongPress((el) => {
    const what = of(el)
    if (!what) return false
    if ('album' in what) openAlbum(what.album)
    else if ('song' in what) openActions([what.song], what.song.title)
    else {
      // Looked up first: not over another page, if that took a while.
      const page = location.hash
      void what.find().then((song) => song && location.hash === page && openActions([song], song.title))
    }
    return true
  })
}

/** The `data-i` of the row an element is in: which of a list's rows was pressed. */
export const rowOf = (el: Element) => Number(el.closest<HTMLElement>('[data-i]')?.dataset.i ?? NaN)
