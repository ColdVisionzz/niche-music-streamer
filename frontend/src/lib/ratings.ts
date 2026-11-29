// Album ratings from 0.5 to 5 stars in half steps: the sidecar's ratings.json.
// Navidrome's own setRating takes whole stars only, so it is not used.
import type { Album } from '../api/subsonic'
import type { RatingEntry } from '../api/niche'
import { useApp } from '../AppContext'
import { createAlbumStore, snapshotOf } from './albumState'

export const ratingsStore = createAlbumStore<RatingEntry>((niche) => niche.ratings())

export function useRatings() {
  const { notify } = useApp()
  const state = ratingsStore.use()

  async function rate(album: Pick<Album, 'id' | 'artist' | 'name' | 'year'>, rating: number) {
    const was = ratingsStore.get().albums?.[album.id]
    ratingsStore.put(album.id, rating ? { rating, at: new Date().toISOString(), ...snapshotOf(album) } : undefined)
    try {
      await state.niche.setRating(album.id, rating, snapshotOf(album))
    } catch (err) {
      ratingsStore.put(album.id, was)
      notify(err instanceof Error ? `Couldn’t save the rating: ${err.message}` : 'Couldn’t save the rating', 'error')
    }
  }

  return { ...state, ratingOf: (id: string) => state.albums?.[id]?.rating ?? 0, rate }
}

/**
 * Only releases with 2 or more tracks can be rated or show a rating. The rule
 * uses the track count, not the MusicBrainz release type, which is sparse and inconsistent here.
 * Ratings already stored on singles stay in ratings.json; they are hidden, not deleted.
 */
export const isRatable = (album: Pick<Album, 'songCount'>) => album.songCount >= 2

const clamp = (v: number) => Math.min(5, Math.max(0, v))

/** "★★★½☆" */
export function starGlyphs(rating: number): string {
  return Array.from({ length: 5 }, (_, i) => (rating >= i + 1 ? '★' : rating >= i + 0.5 ? '½' : '☆')).join('')
}

/**
 * The rating after a click or tap on star `index` (0-4).
 * Pointer: the left half of a star means .5, and clicking the current value clears it.
 * Touch: a tap chooses the star, and tapping it again toggles the half.
 */
export function ratingFromPress(current: number, index: number, leftHalf: boolean, touch: boolean): number {
  const full = index + 1
  if (touch) return current === full ? full - 0.5 : full
  const next = leftHalf ? full - 0.5 : full
  return next === current ? 0 : next
}

/** Keyboard, following the ARIA slider pattern: arrows step by 0.5; Home, End, and Delete to clear. */
export function ratingFromKey(current: number, key: string): number | undefined {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return clamp(current + 0.5)
    case 'ArrowLeft':
    case 'ArrowDown':
      return clamp(current - 0.5)
    case 'Home':
    case 'Delete':
    case 'Backspace':
    case '0':
      return 0
    case 'End':
      return 5
    default:
      return /^[1-5]$/.test(key) ? Number(key) : undefined
  }
}
