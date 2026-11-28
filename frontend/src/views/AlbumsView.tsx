import { useCallback, useEffect, useState } from 'react'
import type { AlbumListType } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePagedList } from '../lib/useAsync'
import { mark, measure } from '../lib/perf'
import { AlbumGrid } from '../components/AlbumGrid'
import { Status } from '../components/Status'
import s from '../components/Library.module.css'

const SORTS: Array<[AlbumListType, string]> = [
  ['newest', 'Recently added'],
  ['alphabeticalByName', 'A–Z'],
  ['alphabeticalByArtist', 'By artist'],
  ['frequent', 'Most played'],
  ['random', 'Random'],
]

export function AlbumsView() {
  const [sort, setSort] = useState<AlbumListType>(() => (localStorage.getItem('niche.albumSort') as AlbumListType) || 'newest')
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>Albums</h1>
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
      <AlbumPages key={sort} sort={sort} />
    </section>
  )
}

function AlbumPages({ sort }: { sort: AlbumListType }) {
  const { client } = useApp()
  useState(() => mark('grid:enter')) // once, on mount, before the first render
  const fetchPage = useCallback(
    (offset: number) =>
      client.getAlbumList(sort, 60, offset).then((page) => {
        if (offset === 0) measure('grid: enter → album JSON', 'grid:enter')
        return page
      }),
    [client, sort],
  )
  const { items, done, error, sentinel, retry } = usePagedList(fetchPage, 60)
  const shown = items.length > 0
  useEffect(() => {
    if (!shown) return
    measure('grid: enter → grid rendered', 'grid:enter')
    // Time the covers that are on screen once the first page has rendered.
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
      <AlbumGrid albums={items} />
      <Status error={error} onRetry={retry} loading={!done && !error} empty={done && !items.length ? 'No albums yet. Check that MUSIC_DIR points at your collection and the scan has finished.' : undefined} />
      <div ref={sentinel} />
    </>
  )
}
