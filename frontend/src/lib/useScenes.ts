import { useDeferredValue, useMemo } from 'react'
import { useLibrary } from './library'
import { usePlayHistory } from './scrobbles'
import { scenesByAlbum, type Taste } from './taste'
import { useTaste } from './useTaste'

/**
 * The scenes (lib/scenes.ts) as a filter, by album and by artist: undefined until they are `wanted`,
 * as working them out takes a moment, and until the play history has answered.
 */
export function useScenes(wanted: boolean): { ofAlbum: (id: string) => string[]; ofArtist: (name: string) => string[] } | undefined {
  const { albums } = useLibrary()
  const history = usePlayHistory()
  // Behind the draw that asked: the panel opens at once.
  const now = useDeferredValue(wanted, false)
  const rows = useDeferredValue(history.rows)
  const taste: Taste | undefined = useTaste(rows, undefined, now && !!(rows || history.error))
  return useMemo(() => {
    if (!taste || !albums) return undefined
    const by = scenesByAlbum(taste, albums)
    return { ofAlbum: (id) => by.get(id) ?? [], ofArtist: (name) => taste.scenesOf(name).map(([x]) => x) }
  }, [taste, albums])
}
