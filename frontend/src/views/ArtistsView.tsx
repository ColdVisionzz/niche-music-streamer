import { useMemo } from 'react'
import { useArtistIndex, type LibraryArtist } from '../lib/library'
import { href } from '../lib/router'
import { plural } from '../lib/format'
import { Status } from '../components/Status'
import { Cover } from '../components/Cover'
import s from '../components/Library.module.css'

const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const jump = (letter: string, smooth: boolean) => document.getElementById(`ix-${letter}`)?.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant' })

// An index like the back of a book: big letter, then names set in the display face. Drawn from
// the cached album list (useArtistIndex), so it shows on the first frame without getArtists.
export function ArtistsView() {
  const { index, error, retry } = useArtistIndex()
  const groups = useMemo(() => {
    const out = new Map<string, LibraryArtist[]>()
    for (const a of index?.values() ?? []) out.set(a.letter, [...(out.get(a.letter) ?? []), a])
    return out
  }, [index])
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>artists</h1>
      </header>
      {index && (
        // Wide screens: a strip under the title that sticks while scrolling. Phones: a column down the
        // right edge, as in a phone's contacts, that a finger can also slide along.
        <nav
          className={s.letters}
          aria-label="Jump to letter"
          onPointerMove={(e) => {
            if (e.pointerType !== 'touch') return
            const l = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-letter]')?.dataset.letter
            if (l) jump(l, false)
          }}
        >
          {LETTERS.map((l) =>
            groups.has(l) ? (
              <a key={l} href="#/artists" data-letter={l} onClick={(e) => (e.preventDefault(), jump(l, true))}>
                {l}
              </a>
            ) : (
              <span key={l} aria-hidden="true">
                {l}
              </span>
            ),
          )}
        </nav>
      )}
      <Status error={index ? undefined : error} loading={!index && !error} onRetry={retry} empty={index && !index.size ? 'No artists yet.' : undefined} />
      {[...groups].map(([letter, artists]) => (
        <section key={letter} id={`ix-${letter}`} className={s.indexGroup}>
          <h2 className={s.indexLetter}>{letter}</h2>
          <ul className={s.indexList}>
            {artists.map((a) => (
              <li key={a.id}>
                <a href={href('artist', a.id)}>
                  {/* The newest album's cover, at the grid size the library warm-up cached: an artist
                      image would be one cold fetch per row. Decorative: the name is the link text. */}
                  <Cover id={a.albums[0]!.coverArt} size={40} className={s.artistThumb} />
                  <span className={s.indexText}>
                    <span className={s.indexName}>{a.name}</span>
                    <span>{plural(a.albums.length, 'album')}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  )
}
