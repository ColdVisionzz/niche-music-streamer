import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import type { Album, AlbumInfo, Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useAsync } from '../lib/useAsync'
import { cleanLink, cx, formatDuration, formatListened, formatPlays, formatRating, plainBiography, plural } from '../lib/format'
import { peopleOf } from '../lib/people'
import { newestFirst, useArtistIndex, useLibrary } from '../lib/library'
import { listenedSeconds, useAlbumPlays, useTrackPlays } from '../lib/playcounts'
import { Credit } from '../components/Credit'
import { Cover } from '../components/Cover'
import { TrackList } from '../components/TrackList'
import { isRatable, useRatings } from '../lib/ratings'
import { Stars } from '../components/Stars'
import { useIsAdmin } from '../lib/admin'
import { usePicks } from '../lib/picks'
import { Missing } from '../components/Status'
import { startRadio } from '../components/Radio'
import { LaterButton } from '../components/Later'
import { KeepButton } from '../components/Keep'
import { similarAlbums } from '../lib/radio'
import { useTaste } from '../lib/useTaste'
import { usePlayHistory } from '../lib/scrobbles'
import { AlbumStrip } from '../components/AlbumStrip'
import strip from '../components/AlbumStrip.module.css'
import * as I from '../components/Icons'
import s from '../components/Library.module.css'

// What Last.fm said about each album this session, so Back to an album draws it at once.
const infos = new Map<string, AlbumInfo>()

export function AlbumView({ id }: { id: string }) {
  const { client, openAlbum } = useApp()
  const { playSongs, warm } = usePlayer()
  const ratings = useRatings()
  // Only admins may change ratings (the sidecar enforces it); others see the text below.
  const isAdmin = useIsAdmin()
  const picks = usePicks()
  const { albums } = useLibrary()
  const plays = useAlbumPlays(albums)
  const { data: album, error, loading, reload } = useAsync(() => client.getAlbum(id), [client, id])
  // Separate, so the tracks don't wait for Navidrome to ask Last.fm. A failure just hides the notes.
  const info = useAsync(() => client.getAlbumInfo2(id).then((i) => (infos.set(id, i), i)), [client, id])
  const about = info.data ?? infos.get(id)
  const [notesOpen, setNotesOpen] = useState(false)
  // Whether the clamp cut the notes; measured while clamped, as on the artist page.
  const [notesCut, setNotesCut] = useState(false)


  // Opening an album most likely means playing it: fetch the start of its first track now.
  useEffect(() => {
    if (album?.song[0]) warm(album.song[0])
  }, [album, warm])

  // Enter plays the album. A text field, an open dialog and a keyboard-focused control keep
  // Enter for themselves; a control that only has focus from a mouse click doesn't. A heading or
  // the page focused after navigation (tabindex -1) isn't a control.
  useEffect(() => {
    if (!album) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const el = e.target instanceof HTMLElement ? e.target : null
      if (document.querySelector('dialog[open]') || el?.closest('input, textarea, select, [contenteditable]')) return
      if (el?.matches(':focus-visible') && el.closest('a, button, [tabindex]:not([tabindex="-1"])')) return
      e.preventDefault()
      playSongs(album.song)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [album, playSongs])

  if (!album) return <Missing what="album" error={error} loading={loading} onRetry={reload} />

  // Multi-disc albums restart track numbers; insert a disc label between groups.
  const discs = [...new Set(album.song.map((x) => x.discNumber ?? 1))]
  const notes = plainBiography(about?.notes)
  const lastFm = cleanLink(about?.lastFmUrl)
  const musicBrainz = about?.musicBrainzId && /^[0-9a-f-]{36}$/i.test(about.musicBrainzId) ? `https://musicbrainz.org/release/${about.musicBrainzId}` : undefined

  return (
    <article>
      <header className={s.hero}>
        <Cover id={album.coverArt} size={320} className={s.heroArt} alt={`Cover of ${album.name}`} />
        <div className={s.heroText}>
          <p className="label">album{picks.isPicked(album.id) ? ' · staff pick' : ''}</p>
          <h1 className={cx(s.heroTitle, album.name.length > 28 && s.heroTitleLong)}>{album.name}</h1>
          <p className={cx('dots', s.heroMeta)}>
            <span className={s.heroBy}><Credit of={album} /></span>
            {album.year ? <span>{album.year}</span> : null}
            {album.genre ? <span>{album.genre.toLowerCase()}</span> : null}
            <span>{plural(album.songCount, 'track')}</span>
            <span>{formatDuration(album.duration)}</span>
          </p>
          {ratings.albums && (
            <div className={s.heroRating}>
              {isRatable(album) && isAdmin && <Stars value={ratings.ratingOf(album.id)} onChange={(v) => ratings.rate(album, v)} label={`Rating for ${album.name}`} />}
              <span className="dots">
                {[isRatable(album) && formatRating(ratings.ratingOf(album.id)), formatPlays(plays?.(album.id))]
                  .filter(Boolean)
                  .map((x, i) => (
                    <span key={i}>{x}</span>
                  ))}
                <Listened songs={album.song} />
              </span>
            </div>
          )}
        </div>
      </header>
      {/* Spotify's row: the round play button, then quieter icon buttons. On a phone the play button moves to the right edge. */}
      <div className={s.actionRow}>
        <button className="play-button" aria-label={`Play ${album.name}`} title="play · enter" onClick={() => playSongs(album.song)}>
          <I.Play />
        </button>
        {album.song[0] && (
          <button className="icon-button" aria-label="Start radio from this album" title="radio" onClick={() => startRadio({ name: album.name, songs: [album.song[0]!], albumIds: [album.id] })}>
            <I.Radio />
          </button>
        )}
        {isAdmin && picks.albums && (
          <button
            className={cx('icon-button', picks.isPicked(album.id) && 'is-on')}
            aria-pressed={picks.isPicked(album.id)}
            aria-label="Staff pick"
            title={picks.isPicked(album.id) ? 'remove from staff picks' : 'add to staff picks'}
            onClick={() => picks.toggle(album)}
          >
            <I.Pin filled={picks.isPicked(album.id)} />
          </button>
        )}
        <LaterButton album={album} />
        <KeepButton of={album} />
        <button className="icon-button" aria-label="More actions for this album" aria-haspopup="dialog" title="more" onClick={() => openAlbum(album)}>
          <I.More />
        </button>
      </div>
      {discs.length > 1 ? (
        discs.map((d) => (
          <section key={d}>
            <h2 className={s.discLabel}>disc {d}</h2>
            <TrackList songs={album.song.filter((x) => (x.discNumber ?? 1) === d)} queue={album.song} numbered />
          </section>
        ))
      ) : (
        <TrackList songs={album.song} numbered />
      )}
      <Next album={album} plays={plays} />
      {notes && (
        <section aria-label={`About ${album.name}`}>
          <h2 className={cx('section-title', s.shelfTitle)}>about</h2>
          <div className={s.artistText}>
            <p ref={(el) => void (el && !notesOpen && setNotesCut(el.scrollHeight > el.clientHeight + 1))} className={cx(s.artistBio, s.albumNotes, !notesOpen && s.artistBioClamped)}>
              {notes}
            </p>
            <p className={s.artistLinks}>
              {notesCut && (
                <button className="link-button" aria-expanded={notesOpen} onClick={() => setNotesOpen(!notesOpen)}>
                  {notesOpen ? 'less' : 'more'}
                </button>
              )}
              {lastFm && (
                <a href={lastFm} target="_blank" rel="noopener noreferrer">
                  last.fm ↗
                </a>
              )}
              {musicBrainz && (
                <a href={musicBrainz} target="_blank" rel="noopener noreferrer">
                  musicbrainz ↗
                </a>
              )}
            </p>
          </div>
        </section>
      )}
    </article>
  )
}

/** The album's listening time. A component of its own, so the background render can yield between the album's plays and its songs'. */
function Listened({ songs }: { songs: Song[] }) {
  const trackPlays = useTrackPlays()
  const text = trackPlays && formatListened(listenedSeconds(songs, trackPlays))
  return text ? <span>{text}</span> : null
}

/**
 * Where to go next, from the cached library and play history: nothing fetched but
 * covers. Below the tracks, so drawn in a background render after them.
 */
function Next({ album, plays }: { album: Album; plays?: (id: string) => number }) {
  const ratings = useRatings()
  const { albums } = useLibrary()
  const { index } = useArtistIndex()
  const history = usePlayHistory()
  const shown = useDeferredValue(true, false)
  const rows = useDeferredValue(history.rows)
  const taste = useTaste(rows, undefined, shown && !!(rows || history.error))
  const next = useMemo(() => {
    if (!shown || !albums) return { more: [], like: [] }
    const year = (a: Album) => ({ album: a, note: a.year ? String(a.year) : '' })
    // By any of them, for an album several made.
    const by = new Set(peopleOf(albums).ofAlbum(album).flatMap((p) => index?.get(p.id)?.albums ?? []))
    const more = [...by].filter((a) => a.id !== album.id).sort(newestFirst)
    // Until the history answers (usually at once, from IndexedDB), no suggestions rather than ones that jump.
    const like = taste ? similarAlbums(album, albums, taste.near, { playsOf: plays, ratingOf: (id) => ratings.albums?.[id]?.rating ?? 0 }) : []
    return { more: more.map(year), like: like.map(year) }
  }, [shown, album, albums, index, taste, plays, ratings.albums])
  if (next.more.length + next.like.length === 0) return null
  return (
    <div className={strip.after}>
      {next.more.length > 0 && <AlbumStrip id="album-more" label={`more by ${peopleOf(albums).line(album)}`} items={next.more} />}
      {next.like.length > 0 && <AlbumStrip id="album-like" label="if you like this" items={next.like} />}
    </div>
  )
}
