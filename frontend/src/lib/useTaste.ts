import { useMemo } from 'react'
import type { Song } from '../api/subsonic'
import { useLibrary } from './library'
import type { Scrobble } from './stats'
import { tasteFor, type Taste } from './taste'

/**
 * Who belongs with whom in this library, from these plays; undefined until there is an album list
 * and the caller is `ready` (the history has answered, one way or the other).
 * `songs` is left out where they are not loaded anyway: the albums' credits and the plays do then.
 */
export function useTaste(rows: Scrobble[] | undefined, songs?: Song[], ready = true): Taste | undefined {
  const { albums } = useLibrary()
  return useMemo(() => (albums && ready ? tasteFor(albums, songs, rows) : undefined), [albums, songs, rows, ready])
}
