import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import { useLibrary } from '../lib/library'
import { albumFinder, creditedArtists, trackKeys } from '../lib/normalise'
import { rowOf, useMenu } from '../lib/useMenu'
import { cx, timeAgo } from '../lib/format'
import type { Scrobble } from '../lib/stats'
import { Cover } from './Cover'
import { playOne } from './Radio'
import s from './Library.module.css'
import lf from './Lastfm.module.css'

/** Finds a track named by the history: a search3 lookup, matched by the normalised artist and title, then by any artist credited. Says so when it isn't there. */
export function useFindTrack() {
  const { client, notify } = useApp()
  return async (artist: string, title: string) => {
    const want = trackKeys(artist, title)
    const credits = creditedArtists(artist)
    const any = new Set(credits.map((a) => trackKeys(a, title).base))
    try {
      // The library may credit fewer artists than the history, and search wants every word: the whole credit first.
      for (const a of credits) {
        const { song } = await client.search(`${a} ${title}`, { artist: 0, album: 0, song: 20 })
        const by = (x: (typeof song)[number]) => [x.artist, x.displayAlbumArtist ?? x.artist]
        const hit =
          song.find((x) => trackKeys(x.artist, x.title).exact === want.exact) ??
          song.find((x) => by(x).some((b) => trackKeys(b, x.title).base === want.base)) ??
          song.find((x) => by(x).flatMap(creditedArtists).some((b) => any.has(trackKeys(b, x.title).base)))
        if (hit) return hit
      }
      notify(`“${title}” isn’t in the library`, 'error')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'search failed', 'error')
    }
  }
}

/** Plays a track named by the history. */
export function usePlayTrack() {
  const find = useFindTrack()
  return async (artist: string, title: string) => {
    const song = await find(artist, title)
    if (song) playOne(song)
  }
}

/**
 * The latest plays from a play history. Covers come from the library;
 * rows whose album isn't in the library are faint and can't be played.
 */
export function RecentScrobbles({ rows }: { rows: Scrobble[] }) {
  const playTrack = usePlayTrack()
  const findTrack = useFindTrack()
  const { albums } = useLibrary()
  const [limit, setLimit] = useState(20)
  const [, setTick] = useState(0) // re-renders the relative times

  useEffect(() => {
    const timer = setInterval(() => !document.hidden && setTick((n) => n + 1), 60_000)
    return () => clearInterval(timer)
  }, [])

  const find = useMemo(() => albumFinder(albums ?? []), [albums])
  const shown = rows.slice(0, limit)
  const menu = useMenu((el) => {
    const row = shown[rowOf(el)]
    return row && find(row.artist, row.album) ? { find: () => findTrack(row.artist, row.track) } : undefined
  })

  return (
    <section aria-labelledby="recent-head">
      <h2 className="section-title" id="recent-head">
        recently played
      </h2>
      {!rows.length && <p className={s.faint}>nothing played yet.</p>}
      <ol className={s.recent} {...menu}>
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
            <li key={`${row.uts}-${i}`} data-i={i} className={cx(!album && s.recentMissing)}>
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
        <button className={cx('btn', lf.more)} onClick={() => setLimit((n) => n + 50)}>
          show more
        </button>
      )}
    </section>
  )
}
