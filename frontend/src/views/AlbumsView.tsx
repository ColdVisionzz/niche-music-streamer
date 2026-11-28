import { useCallback, useState } from 'react'
import type { AlbumListType } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePagedList } from '../lib/useAsync'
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
  const [sort, setSort] = useState<AlbumListType>(() => (localStorage.getItem('liner.albumSort') as AlbumListType) || 'newest')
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
                localStorage.setItem('liner.albumSort', key)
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
  const fetchPage = useCallback((offset: number) => client.getAlbumList(sort, 60, offset), [client, sort])
  const { items, done, error, sentinel, retry } = usePagedList(fetchPage, 60)
  return (
    <>
      <AlbumGrid albums={items} />
      <Status error={error} onRetry={retry} loading={!done && !error} empty={done && !items.length ? 'No albums yet. Check that MUSIC_DIR points at your collection and the scan has finished.' : undefined} />
      <div ref={sentinel} />
    </>
  )
}
