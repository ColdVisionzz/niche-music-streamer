// Sending an album or a song to someone here (lib/sends.ts, server/sends.ts): the sheet that sends
// it, and home's list of what you got and what came back. `openSend` from anywhere; the keeper is
// mounted once in App.tsx.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import type { Album, Song } from '../api/subsonic'
import type { Send } from '../api/niche'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { commands } from '../lib/commands'
import { ago } from '../lib/home'
import { loadedAlbum, useLibrary } from '../lib/library'
import { href, useBackCloses } from '../lib/router'
import { showModal } from '../lib/modal'
import { arrived, forHome, getSends, heardBy, setSends, updateSends, useSends } from '../lib/sends'
import { cx } from '../lib/format'
import { Cover } from './Cover'
import { useMenu } from '../lib/useMenu'
import { playOne } from './Radio'
import * as I from './Icons'
import lib from './Library.module.css'
import s from './Send.module.css'

export type Sendable = { album: Album } | { song: Song }

let sending: Sendable | null = null
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function setSending(next: Sendable | null) {
  sending = next
  subscribers.forEach((cb) => cb())
}
export const openSend = (what: Sendable) => setSending(what)

commands.push({
  id: 'send',
  title: 'send this song',
  keywords: ['share', 'friend', 'recommend', 'to'],
  run: ({ player: p }) => {
    const song = p.current
    if (!song) return 'nothing is playing'
    // Once the search overlay's Back entry is gone, as for the sound sheet.
    addEventListener('popstate', () => openSend({ song }), { once: true })
  },
})

const POLL = 60_000
const NOTE_MAX = 280
const said = (err: unknown) => (err instanceof Error ? err.message : 'that did not work')
const titleOf = (x: Send) => x.song?.title ?? x.name

/** Asks now, unless it just did: home opens with what is there. */
let look: (() => void) | undefined

/** Asks for news, says when something comes in, and tells the sender when you have played it. */
export function SendKeeper() {
  const { niche, notify } = useApp()
  const { current, playing } = usePlayer()
  const page = useSends()
  const what = useSyncExternalStore(subscribe, () => sending)
  const play = usePlaySend()
  const live = useRef(play)
  live.current = play

  useEffect(() => {
    setSends(niche)
    let asked = 0
    let before: ReturnType<typeof getSends> | undefined
    const ask = (every = POLL - 500) => {
      if (document.visibilityState !== 'visible' || Date.now() - asked < every) return
      asked = Date.now()
      updateSends((n) => n.sends()).then(
        () => {
          const [news, ...more] = arrived(before, getSends())
          before = getSends()
          if (news) notify(more.length ? `${more.length + 1} new things sent to you, on home` : `${news.who} sent you “${titleOf(news)}”`, 'info', { action: { label: 'play', run: () => void live.current(news) } })
        },
        () => {}, // the last answer stands
      )
    }
    const again = () => ask()
    again()
    look = () => ask(5000)
    const timer = setInterval(again, POLL)
    document.addEventListener('visibilitychange', again)
    return () => {
      look = undefined
      clearInterval(timer)
      document.removeEventListener('visibilitychange', again)
      setSends(null)
      setSending(null)
    }
  }, [niche, notify])

  // Played from anywhere: home, the album page, a queue.
  const told = useRef(new Set<string>())
  useEffect(() => {
    if (!current || !playing || !page) return
    for (const x of heardBy(page.sends, current)) {
      if (told.current.has(x.id)) continue
      told.current.add(x.id)
      updateSends((n) => n.answerSend(x.id, { heard: true })).catch(() => told.current.delete(x.id))
    }
  }, [current, playing, page])

  return what && <Sheet what={what} />
}

/** Plays what was sent: the song, or the album from the top. */
function usePlaySend() {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  return async (x: Send) => {
    try {
      const { song: songs } = await client.getAlbum(x.albumId)
      const list = x.song ? songs.filter((y) => y.id === x.song!.id) : songs
      if (!list.length) return notify(`“${titleOf(x)}” is no longer in the library`, 'error')
      if (x.song) playOne(list[0]!)
      else playSongs(list)
    } catch (err) {
      notify(said(err), 'error')
    }
  }
}

/** Who it goes to, a few words, send. */
function Sheet({ what }: { what: Sendable }) {
  const { notify } = useApp()
  const page = useSends()
  const ref = useRef<HTMLDialogElement>(null)
  const noteRef = useRef<HTMLInputElement>(null)
  const people = page?.people ?? []
  const [picked, setPicked] = useState<string>()
  const to = picked ?? (people.length === 1 ? people[0] : undefined)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const id = useId()
  const close = () => ref.current?.close()
  useBackCloses(close)
  useEffect(() => {
    showModal(ref.current)
    ref.current?.focus()
    // Someone may have joined since the last look.
    updateSends((n) => n.sends()).catch((err) => setError(said(err)))
  }, [])

  const song = 'song' in what ? what.song : undefined
  const album = 'album' in what ? what.album : undefined
  const title = song?.title ?? album!.name

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!to || busy) return
    setBusy(true)
    setError(undefined)
    const before = new Set(getSends().sends.map((x) => x.id))
    try {
      const of = song
        ? { albumId: song.albumId, artist: song.artist, name: song.album, year: song.year, song: { id: song.id, title: song.title } }
        : { albumId: album!.id, artist: album!.artist, name: album!.name, year: album!.year }
      await updateSends((n) => n.send({ to, ...of, ...(note.trim() && { note: note.trim() }) }))
      const made = getSends().sends.find((x) => x.mine && !before.has(x.id))
      notify(`sent “${title}” to ${to}`, 'info', made && { action: { label: 'undo', run: () => void updateSends((n) => n.putAwaySend(made.id)).catch((err) => notify(said(err), 'error')) } })
      close()
    } catch (err) {
      setError(said(err))
      setBusy(false)
    }
  }

  return (
    <dialog ref={ref} className={cx(lib.sheet, s.sheet)} tabIndex={-1} aria-labelledby={`${id}-title`} onClose={() => setSending(null)} onClick={(e) => e.target === ref.current && close()}>
      <form className={s.form} onSubmit={submit}>
        <header className={s.what}>
          <Cover id={song?.coverArt ?? album?.coverArt} albumId={song?.albumId ?? album?.id} size={64} className={s.whatArt} />
          <div className={s.whatText}>
            <h2 id={`${id}-title`} className={s.whatTitle}>
              {title}
            </h2>
            <p>{song ? `${song.artist} · ${song.album}` : album!.artist}</p>
          </div>
          <button type="button" className="icon-button" aria-label="close" title="close (esc)" onClick={close}>
            <I.Close />
          </button>
        </header>
        {people.length > 0 ? (
          <>
            <div className={cx(lib.segmented, s.people)} role="group" aria-label="send to">
              <span className={s.prompt}>to</span>
              {people.map((name) => (
                <button key={name} type="button" className={s.person} aria-pressed={to === name} onClick={() => (setPicked(name), noteRef.current?.focus())}>
                  {name}
                </button>
              ))}
            </div>
            <label className={s.line}>
              <span className={s.prompt}>{'>'}</span>
              <input ref={noteRef} value={note} maxLength={NOTE_MAX} placeholder="a few words, if you like" aria-label="note" autoComplete="off" onChange={(e) => setNote(e.target.value)} />
            </label>
            <button className="btn btn-primary" disabled={!to || busy}>
              <I.Send /> {to ? `send to ${to}` : 'pick someone'}
            </button>
          </>
        ) : (
          page && <p className={s.nobody}>nobody else here yet: people show up once they have an account and have played something.</p>
        )}
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
      </form>
    </dialog>
  )
}

/** Home: what people sent you, and what came of what you sent, each until you put it away. */
export function Sent() {
  const shown = forHome(useSends()?.sends ?? [])
  const id = useId()
  useEffect(() => look?.(), [])
  if (!shown.length) return null
  return (
    <section className={s.sent} aria-labelledby={id}>
      <h2 id={id} className="section-title">
        {shown.some((x) => !x.mine) ? 'sent to you' : 'word came back'}
      </h2>
      <ul className={s.list}>
        {shown.map((x) => (
          <Row key={x.id} of={x} />
        ))}
      </ul>
    </section>
  )
}

function Row({ of: x }: { of: Send }) {
  const { client, notify } = useApp()
  const { albums } = useLibrary()
  const play = usePlaySend()
  const [answering, setAnswering] = useState(false)
  const [text, setText] = useState('')
  const me = client.credentials.username.toLowerCase()
  const album = albums ? loadedAlbum(x.albumId) : undefined
  const cover = album?.coverArt
  const findSong = (albumId: string, id: string) =>
    client.getAlbum(albumId).then(
      (a) => a.song.find((y) => y.id === id) ?? void notify('no longer in the library', 'error'),
      (err) => void notify(said(err), 'error'),
    )
  const menu = useMenu((el) => {
    if (!album || el.closest('input')) return
    if (!x.song) return { album }
    const { id } = x.song
    return { find: () => findSong(x.albumId, id) }
  })
  const run = (call: Parameters<typeof updateSends>[0]) => updateSends(call).catch((err) => notify(said(err), 'error'))
  const reply = (words: string) => (setAnswering(false), void run((n) => n.answerSend(x.id, { reply: words })))
  return (
    <li {...menu} className={s.row} data-mine={x.mine || undefined} data-new={(!x.mine && !x.heard) || undefined}>
      <a className={s.art} href={href('album', x.albumId)} tabIndex={-1} aria-hidden="true">
        <Cover id={cover} albumId={x.albumId} size={64} />
      </a>
      <div className={s.text}>
        <p className={s.name}>
          <a href={href('album', x.albumId)}>{titleOf(x)}</a> <span className={s.by}>{x.song ? `${x.artist} · ${x.name}` : x.artist}</span>
        </p>
        {x.mine ? (
          <p className={s.said}>
            <b>{x.who}</b> {x.reply ? x.reply : 'played it'}
          </p>
        ) : (
          <>
            <p className={s.said}>
              <b>{x.who}</b> {x.note ?? (x.song ? 'thinks you should hear this one' : 'thinks you should hear this')} <time dateTime={x.at}>{ago(Date.parse(x.at) / 1000, Date.now() / 1000)}</time>
            </p>
            {x.reply && (
              <p className={cx(s.said, s.own)}>
                <b>{me}</b> {x.reply}
              </p>
            )}
            {answering && (
              <form
                className={s.line}
                onSubmit={(e) => {
                  e.preventDefault()
                  if (text.trim()) reply(text.trim())
                }}
              >
                <span className={s.prompt}>{'>'}</span>
                <input
                  autoFocus
                  value={text}
                  maxLength={NOTE_MAX}
                  aria-label={`say something back to ${x.who}`}
                  placeholder={`to ${x.who}, enter sends`}
                  autoComplete="off"
                  enterKeyHint="send"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setAnswering(false))}
                />
              </form>
            )}
          </>
        )}
      </div>
      <div className={s.actions}>
        {!x.mine && (
          <>
            <button className={cx('icon-button', s.play)} aria-label={`Play ${titleOf(x)}`} title="play" onClick={() => void play(x)}>
              <I.Play />
            </button>
            {!x.reply && (
              <>
                <button className="icon-button" aria-label={`Send ${x.who} a heart back`} title="send a ♥ back" onClick={() => reply('♥')}>
                  <I.Heart filled={false} />
                </button>
                <button className={cx('icon-button', answering && 'is-on')} aria-expanded={answering} aria-label={`Say something back to ${x.who}`} title="say something back" onClick={() => setAnswering(!answering)}>
                  <I.Send />
                </button>
              </>
            )}
          </>
        )}
        <button className="icon-button" aria-label={`Put away ${titleOf(x)}`} title="put away" onClick={() => void run((n) => n.putAwaySend(x.id))}>
          <I.Close />
        </button>
      </div>
    </li>
  )
}
