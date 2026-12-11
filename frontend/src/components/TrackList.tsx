import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx, formatListenedShort, formatPlays, formatTime } from '../lib/format'
import { useTrackPlays } from '../lib/playcounts'
import { useHearts } from '../lib/hearts'
import { useLongPress } from '../lib/useLongPress'
import { Cover } from './Cover'
import * as I from './Icons'
import s from './Library.module.css'

/**
 * `numbered` shows track numbers and scrobble counts (album view); otherwise rows show art, artist
 * and album, and with `stats` also scrobbles and listened time (songs page). A row plays `queue`
 * from its index when given (the songs page: the whole list, of which `songs` are the first rows).
 * `noArtist` leaves the artist out where it is the page's own (the artist page).
 */
export function TrackList({ songs, queue = songs, numbered, stats, noArtist }: { songs: Song[]; queue?: Song[]; numbered?: boolean; stats?: boolean; noArtist?: boolean }) {
  const { openActions } = useApp()
  const p = usePlayer()
  const plays = useTrackPlays()
  // Right-click or a long press on a row: its sheet, as the ⋯ button opens.
  const press = useLongPress((el) => {
    const song = songs[Number(el.closest<HTMLElement>('li[data-i]')?.dataset.i ?? NaN)]
    if (song) openActions([song], song.title)
    return !!song
  })
  return (
    <ol className={cx(s.tracks, numbered && s.numbered, !numbered && stats && s.withStats, noArtist && s.noArtist)} {...press}>
      {songs.map((song, i) => {
        const isCurrent = p.current?.id === song.id
        return (
          <li key={`${song.id}-${i}`} className={cx(s.track, isCurrent && s.current)} data-i={i}>
            <button
              className={s.trackMain}
              onClick={() => (isCurrent ? p.toggle() : p.playSongs(queue, i))}
              // A press is ~100 ms ahead of its click; a hover or focus earlier still.
              onPointerDown={() => p.warm(song)}
              onPointerEnter={() => p.warm(song, true)}
              onFocus={() => p.warm(song, true)}
              aria-label={`Play ${song.title}`}
            >
              {numbered ? (
                <span className={s.trackNo}>{isCurrent && p.playing ? <Bars /> : (song.track ?? i + 1)}</span>
              ) : (
                <Cover id={song.coverArt} albumId={song.albumId} size={40} className={s.trackArt} />
              )}
              {numbered ? (
                <span className={s.trackTitle}>{song.title}</span>
              ) : (
                <span className={s.trackText}>
                  <span className={s.trackTitle}>{song.title}</span>
                  {/* Phones only, where the linked meta column is hidden; the sheet links instead. */}
                  <span className={s.trackSub}>{noArtist ? song.album : `${song.artist} · ${song.album}`}</span>
                </span>
              )}
            </button>
            {/* Artist and album are cells of their own, so each column starts at one x on every row. */}
            {!numbered && (
              <>
                {!noArtist && (
                  <a className={s.trackMeta} href={song.artistId ? href('artist', song.artistId) : undefined}>
                    {song.artist}
                  </a>
                )}
                <a className={s.trackMeta} href={href('album', song.albumId)}>
                  {song.album}
                </a>
              </>
            )}
            {numbered && <span className={s.trackPlays}>{formatPlays(plays?.(song))}</span>}
            {!numbered && stats && (
              <span className={cx(s.trackPlays, s.trackStats)}>
                {[formatPlays(plays?.(song)), formatListenedShort((plays?.(song) ?? 0) * song.duration)]
                  .filter(Boolean)
                  .map((x, k) => (
                    <span key={k}>{x}</span>
                  ))}
              </span>
            )}
            <span className={s.trackTime}>{formatTime(song.duration)}</span>
            <span className={s.trackEnd}>
              <HeartButton song={song} className={s.trackHeart} />
              <button className="icon-button" aria-label={`More actions for ${song.title}`} aria-haspopup="dialog" onClick={() => openActions([song], song.title)}>
                <I.More />
              </button>
            </span>
          </li>
        )
      })}
    </ol>
  )
}

export function Bars() {
  return (
    <span className={s.bars} aria-label="Playing">
      <i />
      <i />
      <i />
    </span>
  )
}

/** The heart: filled in the accent once hearted. */
export function HeartButton({ song, className }: { song: Song; className?: string }) {
  const { isHearted, toggle } = useHearts()
  const on = isHearted(song.id)
  return (
    <button className={cx('icon-button', on && 'is-on', className)} aria-pressed={on} aria-label={`Like ${song.title}`} onClick={() => void toggle(song)}>
      <I.Heart filled={on} />
    </button>
  )
}
