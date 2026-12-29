import type { ReactNode } from 'react'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx, formatListenedShort, formatPlays, formatTime } from '../lib/format'
import { useTrackPlays } from '../lib/playcounts'
import { useHearts } from '../lib/hearts'
import { useKeptSongs } from '../lib/offline'
import { useOnline } from '../lib/online'
import { useLongPress } from '../lib/useLongPress'
import { Credit, CreditLine } from './Credit'
import { Cover } from './Cover'
import * as I from './Icons'
import { KeptMark } from './Keep'
import s from './Library.module.css'

/**
 * `numbered` shows track numbers and scrobble counts (album view); otherwise rows show art, artist
 * and album, and with `stats` also scrobbles and listened time (songs page). A row plays `queue`
 * from its index when given (the songs page: the whole list, of which `songs` are the first rows).
 * `noArtist` leaves the artist out where it is the page's own (the artist page).
 */
export function TrackList({ songs, queue = songs, numbered, stats, noArtist, tag }: { songs: Song[]; queue?: Song[]; numbered?: boolean; stats?: boolean; noArtist?: boolean; /** A column of the page's own in the place of `stats`. */ tag?: { label: string; of: (song: Song) => ReactNode } }) {
  const { openActions } = useApp()
  const p = usePlayer()
  const plays = useTrackPlays()
  const online = useOnline()
  const kept = useKeptSongs()
  // Right-click or a long press on a row: its sheet, as the ⋯ button opens.
  const press = useLongPress((el) => {
    const song = songs[Number(el.closest<HTMLElement>('li[data-i]')?.dataset.i ?? NaN)]
    if (song) openActions([song], song.title)
    return !!song
  })
  // Column names over the long lists (an album, the songs page), not over a short shelf of five.
  const head = numbered || ((stats || tag) && !noArtist)
  return (
    <div className={cx(s.tracks, numbered && s.numbered, !numbered && (stats || tag) && s.withStats, noArtist && s.noArtist)}>
      {head && (
        // Visual only: each row's button already says what it plays.
        <div className={cx(s.track, s.trackHead)} aria-hidden="true">
          <span className={s.trackMain}>
            {numbered ? <span className={s.trackNo}>#</span> : <span className={s.trackArt} />}
            <span>title</span>
          </span>
          {!numbered && (
            <>
              {!noArtist && <span className={s.trackMeta}>artist</span>}
              <span className={s.trackMeta}>album</span>
            </>
          )}
          {(numbered || stats || tag) && <span className={s.trackPlays}>{tag?.label ?? 'plays'}</span>}
          <span className={s.trackTime}>
            <I.Clock />
          </span>
          <span className={s.trackEnd} />
        </div>
      )}
      <ol className={s.trackRows} {...press}>
        {songs.map((song, i) => {
          const isCurrent = p.current?.id === song.id
          return (
            <li key={`${song.id}-${i}`} className={cx(s.track, isCurrent && s.current, !online && !kept[song.id] && s.away)} data-i={i}>
              <button
                className={s.trackMain}
                onClick={() => (isCurrent && !p.audio?.ended ? p.toggle() : p.playSongs(queue, queue[i] === song ? i : Math.max(0, queue.indexOf(song))))}
                // A press is ~100 ms ahead of its click; a hover or focus earlier still.
                onPointerDown={() => p.warm(song)}
                onPointerEnter={() => p.warm(song, true)}
                onFocus={() => p.warm(song, true)}
                aria-label={`Play ${song.title}`}
              >
                {numbered ? (
                  // The number, or the equaliser on the playing row; hover swaps either for play or pause.
                  <span className={s.trackNo}>
                    <span className={s.trackNoText}>{isCurrent && p.playing ? <Bars /> : (song.track ?? i + 1)}</span>
                    <span className={s.trackNoIcon}>{isCurrent && p.playing ? <I.Pause /> : <I.Play />}</span>
                  </span>
                ) : (
                  <Cover id={song.coverArt} albumId={song.albumId} size={40} className={s.trackArt} />
                )}
                {numbered ? (
                  <span className={s.trackTitle}>
                    {song.title}
                    {kept[song.id] && <KeptMark />}
                  </span>
                ) : (
                  <span className={s.trackText}>
                    <span className={s.trackTitle}>
                      {song.title}
                      {kept[song.id] && <KeptMark />}
                    </span>
                    {/* Phones only, where the linked meta column is hidden; the sheet links instead. */}
                    <span className={s.trackSub}>{!noArtist && (
                        <>
                          <CreditLine of={song} /> ·{' '}
                        </>
                      )}
                      {song.album}</span>
                  </span>
                )}
              </button>
              {/* Artist and album are cells of their own, so each column starts at one x on every row. */}
              {!numbered && (
                <>
                  {!noArtist && (
                    <span className={s.trackMeta}>
                      <Credit of={song} />
                    </span>
                  )}
                  <a className={s.trackMeta} href={href('album', song.albumId)}>
                    {song.album}
                  </a>
                </>
              )}
              {/* A bare count: the column says what it counts. */}
              {numbered && <span className={s.trackPlays}>{plays?.(song) || ''}</span>}
              {tag && <span className={s.trackPlays}>{tag.of(song)}</span>}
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
    </div>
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
