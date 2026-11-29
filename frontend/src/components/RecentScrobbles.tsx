import { useEffect, useMemo, useState } from 'react'
import type { LastfmRecent, LastfmRecentTracks } from '../api/niche'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useLibrary } from '../lib/library'
import { albumFinder, trackKeys } from '../lib/normalise'
import { cx, timeAgo } from '../lib/format'
import { Cover } from './Cover'
import s from './Library.module.css'

/** Plays a track named by Last.fm: a search3 lookup, matched by the normalised artist and title. */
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
 * The latest scrobbles from the owner's Last.fm profile. Covers come from the
 * library, since Last.fm images are blocked by the CSP; rows whose album isn't in the
 * library are faint and can't be played. Refreshes every minute while the page is visible.
 */
export function RecentScrobbles() {
  const { niche } = useApp()
  const playTrack = usePlayTrack()
  const { albums } = useLibrary()
  const [limit, setLimit] = useState(50)
  const [data, setData] = useState<LastfmRecentTracks | Error>()
  const [, setTick] = useState(0) // re-renders the relative times

  useEffect(() => {
    let live = true
    const load = () => {
      if (document.hidden) return
      niche.lastfmRecent(limit).then(
        (d) => live && setData(d),
        (e: Error) => live && setData(e),
      )
      setTick((n) => n + 1)
    }
    load()
    const timer = setInterval(load, 60_000)
    document.addEventListener('visibilitychange', load)
    return () => {
      live = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [niche, limit])

  const find = useMemo(() => albumFinder(albums ?? []), [albums])

  const play = (row: LastfmRecent) => playTrack(row.artist, row.name)

  const rows = data && !(data instanceof Error) ? data.tracks : []
  const problem =
    data instanceof Error
      ? `Can’t load recent scrobbles: ${data.message}`
      : data && !data.configured
        ? 'Last.fm is not configured on the server (LASTFM_APIKEY, LASTFM_USER), so recent scrobbles can’t be shown.'
        : data?.error
          ? `Last.fm is not reachable right now (${data.error}).`
          : undefined

  return (
    <section aria-labelledby="recent-head">
      <h2 className={s.sectionLabel} id="recent-head">
        recently scrobbled
      </h2>
      {problem && <p className={s.faint}>{problem}</p>}
      {!data && <p className={s.faint}>Loading…</p>}
      <ol className={s.recent}>
        {rows.map((row, i) => {
          const album = find(row.artist, row.album)
          const body = (
            <>
              <Cover id={album?.coverArt} size={40} />
              <span className={s.recentText}>
                <span className={s.recentTitle}>{row.name}</span>
                <span className={s.recentSub}>
                  {row.artist}
                  {row.album && ` — ${row.album}`}
                </span>
              </span>
              <span className={cx(s.recentWhen, row.nowPlaying && s.recentNow)}>{timeAgo(row.date)}</span>
            </>
          )
          return (
            <li key={`${row.date ?? 'now'}-${i}`} className={cx(!album && s.recentMissing)}>
              {album ? (
                <button className={s.recentRow} onClick={() => play(row)} aria-label={`Play ${row.name} by ${row.artist}`}>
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
      {rows.length >= limit && limit < 200 && (
        <button className={cx('link-button', s.recentMore)} onClick={() => setLimit((n) => Math.min(200, n + 50))}>
          show more
        </button>
      )}
    </section>
  )
}
