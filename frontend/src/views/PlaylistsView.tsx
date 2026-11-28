import { useEffect, useMemo, useState, type FormEvent } from 'react'
import type { LastfmRecent, LastfmRecentTracks } from '../api/niche'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useAsync } from '../lib/useAsync'
import { useLibrary } from '../lib/library'
import { albumFinder, trackKeys } from '../lib/normalise'
import { href } from '../lib/router'
import { cx, formatDuration, plural, timeAgo } from '../lib/format'
import { Cover } from '../components/Cover'
import { Status } from '../components/Status'
import s from '../components/Library.module.css'

export function PlaylistsView() {
  const { client, notify } = useApp()
  const { data, error, loading, reload } = useAsync(() => client.getPlaylists(), [client])
  const [name, setName] = useState('')

  async function create(e: FormEvent) {
    e.preventDefault()
    try {
      await client.createPlaylist(name.trim())
      setName('')
      reload()
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create playlist', 'error')
    }
  }

  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>playlists</h1>
        <form className={s.inlineForm} onSubmit={create}>
          <input placeholder="New playlist" value={name} onChange={(e) => setName(e.target.value)} aria-label="New playlist name" />
          <button className="btn" disabled={!name.trim()}>
            Create
          </button>
        </form>
      </header>
      <Status error={error} loading={loading && !data} onRetry={reload} empty={data && !data.length ? 'No playlists yet. Create one here, or use “…” on any track.' : undefined} />
      <ul className={s.rows}>
        {data?.map((pl) => (
          <li key={pl.id}>
            <a href={href('playlist', pl.id)} className={s.row}>
              <Cover id={pl.coverArt} size={64} className={s.rowArt} />
              <span className={s.rowName}>{pl.name}</span>
              <span className={s.faint}>
                {plural(pl.songCount, 'track')} · {formatDuration(pl.duration)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      <RecentScrobbles />
    </section>
  )
}

/**
 * The latest scrobbles from the owner's Last.fm profile. Covers come from the
 * library, since Last.fm images are blocked by the CSP; rows whose album isn't in the
 * library are faint and can't be played. Refreshes every minute while the page is visible.
 */
function RecentScrobbles() {
  const { niche, client, notify } = useApp()
  const { playList } = usePlayer()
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

  async function play(row: LastfmRecent) {
    const want = trackKeys(row.artist, row.name)
    try {
      const { song } = await client.search(`${row.artist} ${row.name}`, { artist: 0, album: 0, song: 20 })
      const hit =
        song.find((x) => trackKeys(x.artist, x.title).exact === want.exact) ??
        song.find((x) => [x.artist, x.displayAlbumArtist ?? x.artist].some((a) => trackKeys(a, x.title).base === want.base))
      if (hit) playList([hit])
      else notify(`“${row.name}” isn’t in the library`, 'error')
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Search failed', 'error')
    }
  }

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
