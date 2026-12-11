import { useEffect, useId, useRef, useState } from 'react'
import type { Album, Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { plural } from '../lib/format'
import { enqueueFrom, playNextFrom } from '../lib/queueOrigin'
import { href, useBackCloses } from '../lib/router'
import { startRadio } from './Radio'
import { useHearts } from '../lib/hearts'
import { cancelSleep, parseSleep, startSleep, useSleep } from '../lib/sleep'
import s from './Library.module.css'

/** What the sheet is for: some songs, or an album whose songs it loads when it opens. */
export type ActionsFor = { songs: Song[]; title: string } | { album: Album & { song?: Song[] } }

/**
 * Copies `text`. The clipboard API needs a secure context; over plain http the old way, from a
 * textarea inside `host`: while a modal dialog is open everything outside it is inert.
 */
async function copy(text: string, host: HTMLElement) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
    host.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}

// Native <dialog> as an action sheet: focus trapping, Escape and backdrop come for free.
export function TrackActions({ of, onClose }: { of: ActionsFor; onClose: () => void }) {
  const { client, notify } = useApp()
  const player = usePlayer()
  const { playSongs } = player
  const hearts = useHearts()
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  // Closing the dialog, not unmounting it, hands focus back to the button that opened it.
  const close = () => ref.current?.close()
  const leave = useBackCloses(close)
  const album = 'album' in of ? of.album : undefined
  const [loaded, setLoaded] = useState<Song[]>()
  const songs = 'songs' in of ? of.songs : (album?.song ?? loaded)
  const title = album ? album.name : 'title' in of ? of.title : ''
  const what = album || songs?.length === 1 ? `“${title}”` : plural(songs?.length ?? 0, 'track')

  useEffect(() => {
    ref.current?.showModal()
    // The dialog first: an album's actions are disabled until its songs load.
    ref.current?.focus()
  }, [])
  // The sheet opens at once; the songs follow, and the actions that need them wait for them.
  useEffect(() => {
    if (!album || album.song) return
    let live = true
    client.getAlbum(album.id).then(
      (a) => live && setLoaded(a.song),
      (err) => live && notify(err instanceof Error ? err.message : 'Could not load album', 'error'),
    )
    return () => void (live = false)
  }, [album, client, notify])

  const song = !album && songs?.length === 1 ? songs[0] : undefined
  const albumId = album?.id ?? song?.albumId
  const artistId = album ? album.artistId : song?.artistId
  // A link in the sheet replaces its history entry, so Back returns to this page.
  const go = (path: string) => (e: { preventDefault(): void }) => {
    e.preventDefault()
    leave(path)
    onClose()
  }

  function done(message: string) {
    notify(message)
    close()
  }
  async function copyLink() {
    const ok = await copy(location.origin + location.pathname + href('album', albumId!), ref.current!)
    notify(ok ? 'Link copied' : 'Could not copy the link', ok ? 'info' : 'error')
    close()
  }

  const busy = !songs?.length
  // Once they have, the first action, if focus hasn't moved on.
  useEffect(() => {
    if (!busy && document.activeElement === ref.current) ref.current?.querySelector<HTMLElement>('.btn')?.focus()
  }, [busy])
  return (
    <dialog ref={ref} className={s.sheet} tabIndex={-1} aria-labelledby={titleId} onClose={onClose} onClick={(e) => e.target === ref.current && close()}>
      <div className={s.sheetBody} aria-busy={busy}>
        <p className="label">
          {album ? 'album' : song ? 'track' : 'tracks'}
          {busy && <span className={s.faint}> · loading…</span>}
        </p>
        <h2 className={s.sheetTitle} id={titleId}>
          {title}
        </h2>
        {album && <p className={s.sheetSub}>{album.artist}</p>}
        <div className={s.sheetActions}>
          {album && (
            <button className="btn" disabled={busy} onClick={() => (playSongs(songs!), close())}>
              play
            </button>
          )}
          <button className="btn" disabled={busy} onClick={() => (playNextFrom(player, songs!), done(`${what} plays next`))}>
            play next
          </button>
          <button className="btn" disabled={busy} onClick={() => (enqueueFrom(player, songs!), done(`Added ${what} to the queue`))}>
            add to queue
          </button>
          {song && (
            <button className="btn" onClick={() => (void hearts.toggle(song), close())}>
              {hearts.isHearted(song.id) ? '♥ unlike' : '♡ like'}
            </button>
          )}
          {(song || album) && (
            // An album's station is seeded like the album page's radio button.
            <button
              className="btn"
              disabled={busy}
              onClick={() => (startRadio(album ? { name: album.name, songs: [songs![0]!], albumIds: [album.id] } : { name: song!.title, songs: [song!] }), close())}
            >
              start radio
            </button>
          )}
          {song && (
            <a className="btn" href={href('album', song.albumId)} onClick={go(`/album/${song.albumId}`)}>
              go to album
            </a>
          )}
          {(song || album) && artistId && (
            <a className="btn" href={href('artist', artistId)} onClick={go(`/artist/${artistId}`)}>
              go to artist
            </a>
          )}
          {albumId && (
            <button className="btn" onClick={() => void copyLink()}>
              copy link
            </button>
          )}
        </div>
        {song && song.id === player.current?.id && <SleepPresets current={song} close={close} />}
      </div>
    </dialog>
  )
}

const PRESETS = ['15', '30', '45', '60', 'end of track', 'end of album', 'off']

/**
 * The sleep timer's presets on the playing track's sheet; the bar's countdown runs the
 * timer. One that stops at a time says the time; one at the end of the track or album is pressed.
 */
function SleepPresets({ current, close }: { current: Song; close: () => void }) {
  const timer = useSleep()
  const id = useId()
  const on = (label: string) => (timer ? 'end' in timer && label === `end of ${timer.end}` : label === 'off')
  return (
    <div>
      <p className="label" id={id}>
        sleep
        {timer && 'at' in timer && <span className={s.faint}> · until {new Date(timer.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</span>}
      </p>
      <div className={s.segmented} role="group" aria-labelledby={id}>
        {PRESETS.map((label) => {
          const sleep = parseSleep(label, current)
          return (
            sleep && (
              <button
                key={label}
                aria-pressed={on(label)}
                aria-label={/^\d+$/.test(label) ? `${label} minutes` : undefined}
                onClick={() => (sleep === 'cancel' ? cancelSleep() : startSleep(sleep), close())}
              >
                {label}
              </button>
            )
          )
        })}
      </div>
    </div>
  )
}
