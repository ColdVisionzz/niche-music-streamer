import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useLibrary } from '../lib/library'
import { albumFinder, trackKeys } from '../lib/normalise'
import { cx, timeAgo } from '../lib/format'
import type { Scrobble } from '../lib/stats'
import { Cover } from './Cover'
import s from './Library.module.css'
import lf from './Lastfm.module.css'

/** Plays a track named by the history: a search3 lookup, matched by the normalised artist and title. */
export function usePlayTrack() {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  return async (artist: string, title: string) => {
    const want = trackKeys(artist, title)
    try {
      const { song } = await client.search(`${artist} ${title}`, { artist: 0, album: 0, song: 20 })
      const hit =
        song.find((x) => trackKeys(x.artist, x.title).exact === want.exact) ??
        song.find((x) => [x.artist, x.displayAlbumArtist ?? x.artist].some((a) => trackKeys(a, x.title).base === want.base))
      if (hit) playSongs([hit])
      else notify(`“${title}” isn’t in the library`, 'error')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Search failed', 'error')
    }
  }
}

/**
 * The latest plays from a play history. Covers come from the library;
 * rows whose album isn't in the library are faint and can't be played.
 */
export function RecentScrobbles({ rows }: { rows: Scrobble[] }) {
  const playTrack = usePlayTrack()
  const { albums } = useLibrary()
  const [limit, setLimit] = useState(20)
  const [, setTick] = useState(0) // re-renders the relative times

  useEffect(() => {
    const timer = setInterval(() => !document.hidden && setTick((n) => n + 1), 60_000)
    return () => clearInterval(timer)
  }, [])

  const find = useMemo(() => albumFinder(albums ?? []), [albums])
  const shown = rows.slice(0, limit)

  return (
    <section aria-labelledby="recent-head">
      <h2 className={s.sectionLabel} id="recent-head">
        recently played
      </h2>
      {!rows.length && <p className={s.faint}>nothing played yet.</p>}
      <ol className={s.recent}>
        {shown.map((row, i) => {
          const album = find(row.artist, row.album)
          const body = (
            <>
              <Cover id={album?.coverArt} size={40} />
              <span className={s.recentText}>
                <span className={s.recentTitle}>{row.track}</span>
                <span className={s.recentSub}>
                  {row.artist}
                  {row.album && ` — ${row.album}`}
                </span>
              </span>
              <span className={s.recentWhen}>{timeAgo(row.uts)}</span>
            </>
          )
          return (
            <li key={`${row.uts}-${i}`} className={cx(!album && s.recentMissing)}>
              {album ? (
                <button className={s.recentRow} onClick={() => playTrack(row.artist, row.track)} aria-label={`Play ${row.track} by ${row.artist}`}>
                  {body}
                </button>
              ) : (
                <div className={s.recentRow} title="Not in the library">
                  {body}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {rows.length > limit && (
        <button className={cx('link-button', lf.more)} onClick={() => setLimit((n) => n + 50)}>
          show more
        </button>
      )}
    </section>
  )
}
