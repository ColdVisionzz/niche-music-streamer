import { useApp } from '../AppContext'
import { useAsync } from '../lib/useAsync'
import { href } from '../lib/router'
import { plural } from '../lib/format'
import { Status } from '../components/Status'
import { Cover } from '../components/Cover'
import s from '../components/Library.module.css'

// An index like the back of a book: big letter, then names set in the display face.
export function ArtistsView() {
  const { client } = useApp()
  const { data, error, loading, reload } = useAsync(() => client.getArtists(), [client])
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>artists</h1>
        {data && (
          <nav className={s.letters} aria-label="Jump to letter">
            {data.map((ix) => (
              <a key={ix.name} href={`#/artists`} onClick={(e) => (e.preventDefault(), document.getElementById(`ix-${ix.name}`)?.scrollIntoView({ behavior: 'smooth' }))}>
                {ix.name}
              </a>
            ))}
          </nav>
        )}
      </header>
      <Status error={error} loading={loading && !data} onRetry={reload} empty={data && !data.length ? 'No artists yet.' : undefined} />
      {data?.map((ix) => (
        <section key={ix.name} id={`ix-${ix.name}`} className={s.indexGroup}>
          <h2 className={s.indexLetter}>{ix.name}</h2>
          <ul className={s.indexList}>
            {ix.artist.map((a) => (
              <li key={a.id}>
                <a href={href('artist', a.id)}>
                  {/* Navidrome's own artist image through getCoverArt (the CSP blocks third-party URLs). Decorative: the name is the link text. */}
                  <Cover id={a.coverArt ?? `ar-${a.id}`} size={40} className={s.artistThumb} />
                  <span className={s.indexName}>{a.name}</span>
                  <span className={s.faint}>{plural(a.albumCount, 'album')}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  )
}
