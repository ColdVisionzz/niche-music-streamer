import { useEffect, useState } from 'react'
import type { SearchResult } from '../api/subsonic'
import { useApp } from '../AppContext'
import { href } from '../lib/router'
import { AlbumGrid } from '../components/AlbumGrid'
import { TrackList } from '../components/TrackList'
import { Status } from '../components/Status'
import s from '../components/Library.module.css'

export function SearchView() {
  const { client } = useApp()
  const [query, setQuery] = useState(() => sessionStorage.getItem('liner.q') ?? '')
  const [result, setResult] = useState<SearchResult | null>(null)
  const [error, setError] = useState<Error>()

  useEffect(() => {
    sessionStorage.setItem('liner.q', query)
    const q = query.trim()
    if (!q) return setResult(null)
    let live = true
    // Debounce: wait for a pause in typing before asking the server.
    const t = setTimeout(() => {
      client.search(q).then(
        (r) => live && (setResult(r), setError(undefined)),
        (e: Error) => live && setError(e),
      )
    }, 180)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [client, query])

  const empty = result && !result.artist.length && !result.album.length && !result.song.length

  return (
    <section>
      <header className={s.searchHead}>
        <input
          id="search-input"
          className={s.searchInput}
          type="search"
          placeholder="Search your library"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search"
        />
        <p className={s.hint}>
          Press <kbd>/</kbd> anywhere to search, <kbd>Esc</kbd> to leave the field.
        </p>
      </header>
      <Status error={error} empty={empty ? `Nothing matches “${query.trim()}”.` : undefined} />
      {result && result.artist.length > 0 && (
        <section>
          <h2 className={s.sectionLabel}>Artists</h2>
          <ul className={s.chips}>
            {result.artist.map((a) => (
              <li key={a.id}>
                <a href={href('artist', a.id)}>{a.name}</a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {result && result.album.length > 0 && (
        <section>
          <h2 className={s.sectionLabel}>Albums</h2>
          <AlbumGrid albums={result.album} />
        </section>
      )}
      {result && result.song.length > 0 && (
        <section>
          <h2 className={s.sectionLabel}>Songs</h2>
          <TrackList songs={result.song} />
        </section>
      )}
    </section>
  )
}
