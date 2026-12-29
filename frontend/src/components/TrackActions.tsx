import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import type { Album, Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { webOrigin } from '../lib/desktop'
import { cx, plural } from '../lib/format'
import { usePeople } from '../lib/library'
import { enqueueFrom, playNextFrom } from '../lib/queueOrigin'
import { href, useBackCloses } from '../lib/router'
import { showModal } from '../lib/modal'
import { shuffled } from '../lib/sort'
import { playOne, startRadio } from './Radio'
import { startJourney } from './Journey'
import { useHearts } from '../lib/hearts'
import { artistKey } from '../lib/radio'
import { cancelSleep, parseSleep, startSleep, useSleep } from '../lib/sleep'
import { canKeep, useKept } from '../lib/offline'
import { CreditLine } from './Credit'
import { Cover } from './Cover'
import { useKeep } from './Keep'
import { useLater } from './Later'
import { openSend } from './Send'
import * as I from './Icons'
import s from './Library.module.css'

/**
 * Where the pointer last went down or right-clicked: a menu opened by it shows there, as a context
 * menu does. Captured, so a row's own handlers can't hide it from us.
 */
let pointer: { x: number; y: number; at: number } | undefined
if (typeof window !== 'undefined')
  for (const type of ['pointerdown', 'contextmenu'])
    addEventListener(type, (e) => (pointer = { x: (e as PointerEvent).clientX, y: (e as PointerEvent).clientY, at: performance.now() }), { capture: true, passive: true })

/** A chain link, drawn like Icons.tsx (which has none). */
const LinkIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" />
    <path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />
  </svg>
)

/** A row of the menu: an icon, a label and the letter that picks it. A link when it goes somewhere. */
function Item({ icon, k, href: to, onClick, disabled, children }: { icon: ReactNode; k?: string; href?: string; onClick: (e: { preventDefault(): void }) => void; disabled?: boolean; children: ReactNode }) {
  const body = (
    <>
      {icon}
      <span>{children}</span>
      {k && <kbd aria-hidden="true">{k}</kbd>}
    </>
  )
  return to ? (
    <a className={s.menuItem} href={to} data-key={k} aria-keyshortcuts={k} onClick={onClick}>
      {body}
    </a>
  ) : (
    <button className={s.menuItem} disabled={disabled} data-key={k} aria-keyshortcuts={k} onClick={onClick}>
      {body}
    </button>
  )
}

/** What the sheet is for: some songs, or an album whose songs it loads when it opens. */
export type ActionsFor = { songs: Song[]; title: string; queue?: QueueRow } | { album: Album & { song?: Song[] } }

/** A row of the queue: its menu also plays, moves and removes that very row. */
export interface QueueRow {
  /** Where the row is now, -1 once it is gone: the queue moves on while the menu is open. */
  at: (queue: Song[]) => number
  remove: () => void
  /** Says what happened to a reader; the row itself shows it. */
  say: (message: string) => void
}

/**
 * Copies `text`. The clipboard API needs a secure context; over plain http the old way, from a
 * textarea inside `host`: while a modal dialog is open everything outside it is inert.
 */
export async function copy(text: string, host: HTMLElement = document.body) {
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
  const keep = useKeep()
  const later = useLater()
  const pins = useKept().pins
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  // Closing the dialog, not unmounting it, hands focus back to the button that opened it.
  const close = () => ref.current?.close()
  const leave = useBackCloses(close)
  const album = 'album' in of ? of.album : undefined
  const keptHere = !!album && pins.albums.includes(album.id)
  const [loaded, setLoaded] = useState<Song[]>()
  const songs = 'songs' in of ? of.songs : (album?.song ?? loaded)
  const title = album ? album.name : 'title' in of ? of.title : ''
  const what = album || songs?.length === 1 ? `“${title}”` : plural(songs?.length ?? 0, 'track')

  useLayoutEffect(() => {
    const d = ref.current
    if (!d) return
    showModal(d)
    // Opened by a click or right-click a moment ago, on a screen wide enough for a menu: there, kept
    // inside the window. From the keyboard (Shift F10, the menu key) it stays centred.
    const p = pointer
    if (p && performance.now() - p.at < 1000 && matchMedia('(min-width: 861px) and (pointer: fine)').matches && (p.x || p.y)) {
      // Its laid-out size: the opening animation scales the box a rect would measure.
      const { offsetWidth: width, offsetHeight: height } = d
      // No room below or to the right: it opens to the other side of the pointer, never under it.
      const left = p.x + width + 8 > innerWidth ? p.x - width : p.x
      const top = p.y + height + 8 > innerHeight ? p.y - height : p.y
      d.style.margin = '0'
      d.style.left = `${Math.max(8, left)}px`
      d.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`
      d.style.transformOrigin = `${left < p.x ? 'right' : 'left'} ${top < p.y ? 'bottom' : 'top'}`
      d.dataset.at = 'pointer'
    }
    // The dialog first: an album's actions are disabled until its songs load.
    d.focus()
  }, [])
  // The sheet opens at once; the songs follow, and the actions that need them wait for them.
  useEffect(() => {
    if (!album || album.song) return
    let live = true
    client.getAlbum(album.id).then(
      (a) => live && setLoaded(a.song),
      (err) => live && notify(err instanceof Error ? err.message : 'could not load album', 'error'),
    )
    return () => void (live = false)
  }, [album, client, notify])

  const song = !album && songs?.length === 1 ? songs[0] : undefined
  const albumId = album?.id ?? song?.albumId
  const row = 'queue' in of ? of.queue : undefined
  const at = row ? row.at(player.queue) : -1
  // The playing row has the menu of any song, but playing it again would start a radio over the queue.
  const playingRow = !!row && at >= 0 && at === player.index
  const queued = row && at >= 0 && at !== player.index ? row : undefined
  const gone = !!row && at < 0
  useEffect(() => {
    if (gone) close()
  }, [gone])
  const people = usePeople()
  const artists = album ? people.ofAlbum(album) : song ? people.ofSong(song) : []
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
    const ok = await copy(webOrigin() + location.pathname + href('album', albumId!), ref.current!)
    notify(ok ? 'link copied' : 'could not copy the link', ok ? 'info' : 'error')
    close()
  }

  /** The other sheet, once this one's Back entry is gone (useBackCloses), or going back would close it. */
  function send() {
    addEventListener('popstate', () => openSend(album ? { album } : { song: song! }), { once: true })
    close()
  }

  /** Arrows, Home and End move through the rows; a row's letter picks it. */
  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const items = [...ref.current!.querySelectorAll<HTMLElement>(`.${s.menuItem}:not(:disabled)`)]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key]
    if (to !== undefined) items.at(to % items.length)?.focus()
    else if (/^[a-z]$/i.test(e.key)) items.find((x) => x.dataset.key === e.key.toLowerCase())?.click()
    else return
    e.preventDefault()
  }
  /**
   * A right-click outside: this menu closes and one opens there, as native menus do. After
   * the history entry is gone (useBackCloses), or going back would close the new one.
   */
  function onContextMenu(e: MouseEvent) {
    // Held on an action, that action is pressed (lib/feel.ts).
    if (e.target !== ref.current && (e.nativeEvent as PointerEvent).pointerType === 'touch') return
    e.preventDefault()
    if (e.target !== ref.current) return
    const { clientX, clientY } = e
    addEventListener(
      'popstate',
      () => document.elementFromPoint(clientX, clientY)?.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY, button: 2 })),
      { once: true },
    )
    close()
  }

  const busy = !songs?.length
  // Once they have, the first action, if focus hasn't moved on.
  useEffect(() => {
    if (!busy && document.activeElement === ref.current) ref.current?.querySelector<HTMLElement>(`.${s.menuItem}:enabled`)?.focus()
  }, [busy])
  return (
    <dialog ref={ref} className={cx(s.sheet, s.menu)} tabIndex={-1} aria-labelledby={titleId} onClose={onClose} onKeyDown={onKeyDown} onContextMenu={onContextMenu} onClick={(e) => e.target === ref.current && close()}>
      <div className={s.menuHead} aria-busy={busy}>
        <Cover id={album?.coverArt ?? song?.coverArt ?? songs?.[0]?.coverArt} albumId={song?.albumId} size={56} />
        <div className={s.menuHeadText}>
          <h2 className={s.menuTitle} id={titleId}>
            {title}
          </h2>
          {song && <p className={s.menuAlbum}>{song.album}</p>}
          <p className={s.menuSub}>{album || song ? <CreditLine of={(album ?? song)!} /> : what}</p>
          {row && at >= 0 && <p className={s.menuSub}>{at === player.index ? 'now playing' : `${at + 1} of ${player.queue.length} in the queue`}</p>}
          {album && <p className={s.menuSub}>{[album.year, plural(album.songCount, 'track')].filter(Boolean).join(' · ')}</p>}
        </div>
      </div>
      <div className={s.menuGroup}>
        <Item k="p" icon={playingRow && player.playing ? <I.Pause /> : <I.Play />} disabled={busy} onClick={() => (playingRow ? player.toggle() : queued ? player.playAt(at) : song ? playOne(song) : playSongs(songs!), close())}>
          {playingRow ? (player.playing ? 'pause' : 'play') : queued ? 'play now' : 'play'}
        </Item>
        {album && (
          <Item k="s" icon={<I.Shuffle />} disabled={busy} onClick={() => (playSongs(shuffled(songs!)), close())}>
            shuffle
          </Item>
        )}
        {queued ? (
          <>
            {at !== player.index + 1 && (
              // Out, and back in as a marked copy (labelled next up); marking the entry itself would
              // mark the library's song object, next up in every later queue too.
              <Item k="n" icon={<I.PlayNext />} onClick={() => (player.removeAt(at), playNextFrom(player, songs!), queued.say(`${title} plays next`), close())}>
                play next
              </Item>
            )}
            {at !== player.queue.length - 1 && (
              <Item k="e" icon={<I.Down />} onClick={() => (player.move(at, player.queue.length - 1), queued.say(`Moved ${title} to the end of the queue`), close())}>
                move to end
              </Item>
            )}
            <Item k="x" icon={<I.Close />} onClick={() => (queued.remove(), close())}>
              remove from queue
            </Item>
          </>
        ) : (
          <>
            <Item k="n" icon={<I.PlayNext />} disabled={busy} onClick={() => (playNextFrom(player, songs!), done(`${what} plays next`))}>
              play next
            </Item>
            <Item k="q" icon={<I.Queue />} disabled={busy} onClick={() => (enqueueFrom(player, songs!), done(`Added ${what} to the queue`))}>
              add to queue
            </Item>
          </>
        )}
      </div>
      {(song || album) && (
        <div className={s.menuGroup}>
          {song && (
            <Item k="l" icon={<I.Heart filled={hearts.isHearted(song.id)} />} onClick={() => (void hearts.toggle(song), close())}>
              {hearts.isHearted(song.id) ? 'unlike' : 'like'}
            </Item>
          )}
          {/* An album's station is seeded like the album page's radio button. */}
          <Item
            k="r"
            icon={<I.Radio />}
            disabled={busy}
            onClick={() => (startRadio(album ? { name: album.name, songs: [songs![0]!], albumIds: [album.id] } : { name: song!.title, songs: [song!] }), close())}
          >
            start radio
          </Item>
          {player.current && !sameArtist(player.current.artist, album?.artist ?? song!.artist) && (
            <Item k="j" icon={<I.Journey />} disabled={busy} onClick={() => (startJourney(album ? { artist: album.artist, song: songs![0]! } : { artist: song!.artist, song }), close())}>
              journey here from what's playing
            </Item>
          )}
        </div>
      )}
      {(song || albumId) && (
        <div className={s.menuGroup}>
          {song && (
            <Item k="b" icon={<I.Albums />} href={href('album', song.albumId)} onClick={go(`/album/${song.albumId}`)}>
              go to album
            </Item>
          )}
          {/* The letter goes to the first; the others are an arrow away. */}
          {artists.map((a, i) => (
            <Item key={a.id} k={i ? undefined : 'a'} icon={<I.Artists />} href={href('artist', a.id)} onClick={go(href('artist', a.id).slice(1))}>
              go to {artists.length > 1 ? a.name : 'artist'}
            </Item>
          ))}
          {album && canKeep() && (
            <Item k="o" icon={keptHere ? <I.Kept /> : <I.Keep />} onClick={() => (keep(album, !keptHere), close())}>
              {keptHere ? 'remove download' : 'download'}
            </Item>
          )}
          {albumId && later.ready && (
            <Item k="w" icon={<I.Later filled={later.isLater(albumId)} />} onClick={() => (void later.toggle(album ?? { id: albumId, artist: song!.displayAlbumArtist ?? song!.artist, name: song!.album, year: song!.year }), close())}>
              {later.isLater(albumId) ? 'off the shelf for later' : album ? 'hear later' : 'hear its album later'}
            </Item>
          )}
          {(song || album) && albumId && (
            <Item k="t" icon={<I.Send />} onClick={send}>
              send to someone
            </Item>
          )}
          {albumId && (
            <Item k="c" icon={<LinkIcon />} onClick={() => void copyLink()}>
              copy link
            </Item>
          )}
        </div>
      )}
      {song && song.id === player.current?.id && <SleepPresets current={song} close={close} />}
    </dialog>
  )
}

const sameArtist = (a: string, b: string) => artistKey(a) === artistKey(b)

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
    <div className={s.menuSleep}>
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
