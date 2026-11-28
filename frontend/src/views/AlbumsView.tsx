import { useEffect, useMemo, useState } from 'react'
import { useLibrary } from '../lib/library'
import { sortAlbums, type AlbumSort } from '../lib/sort'
import { mark, measure } from '../lib/perf'
import { AlbumGrid } from '../components/AlbumGrid'
import { Status } from '../components/Status'
import s from '../components/Library.module.css'

const SORTS: Array<[AlbumSort, string]> = [
  ['artist', 'Album artist'],
  ['played', 'Most played'],
  ['random', 'Random'],
  ['newest', 'Recently added'],
  ['title', 'A–Z'],
]

// Values saved by earlier versions, which used the Subsonic list types as keys.
const OLD_SORTS: Record<string, AlbumSort> = { alphabeticalByArtist: 'artist', frequent: 'played', alphabeticalByName: 'title' }

function storedSort(): AlbumSort {
  const v = localStorage.getItem('niche.albumSort') ?? ''
  return SORTS.find(([key]) => key === v)?.[0] ?? OLD_SORTS[v] ?? 'artist'
}

export function AlbumsView() {
  const [sort, setSort] = useState(storedSort)
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>albums</h1>
        <div className={s.segmented} role="group" aria-label="Sort albums">
          {SORTS.map(([key, label]) => (
            <button
              key={key}
              aria-pressed={sort === key}
              onClick={() => {
                localStorage.setItem('niche.albumSort', key)
                setSort(key)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </header>
      <SortedAlbums key={sort} sort={sort} />
    </section>
  )
}

function SortedAlbums({ sort }: { sort: AlbumSort }) {
  useState(() => mark('grid:enter')) // once, on mount, before the first render
  const { albums, error, retry } = useLibrary()
  const sorted = useMemo(() => albums && sortAlbums(albums, sort), [albums, sort])
  const shown = !!sorted?.length
  useEffect(() => {
    if (!shown) return
    measure('grid: enter → grid rendered', 'grid:enter')
    // Time the covers that are on screen once the grid has rendered.
    const onScreen = [...document.querySelectorAll<HTMLImageElement>('main img.cover')].filter((img) => {
      const r = img.getBoundingClientRect()
      return r.bottom > 0 && r.top < innerHeight
    })
    if (!onScreen.length) return
    const loads = onScreen.map((img) => img.decode().catch(() => {}))
    void Promise.race(loads).then(() => measure('grid: enter → first cover', 'grid:enter'))
    void Promise.all(loads).then(() => measure('grid: enter → visible covers', 'grid:enter'))
  }, [shown])
  return (
    <>
      {sorted && <AlbumGrid albums={sorted} />}
      <Status
        error={sorted ? undefined : error}
        onRetry={retry}
        loading={!sorted && !error}
        empty={sorted && !sorted.length ? 'No albums yet. Check that MUSIC_DIR points at your collection and the scan has finished.' : undefined}
      />
    </>
  )
}
