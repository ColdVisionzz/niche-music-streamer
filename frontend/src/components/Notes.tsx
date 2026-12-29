// Notes in the margin of the playing song (lib/notes.ts, server/notes.ts): ticks on the seek bar,
// the words as the song passes them, the list to read and write them in beside the queue and the
// lyrics, and home's row of the latest. The keeper is mounted once in App.tsx.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { Note } from '../api/niche'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlaybackTime, usePlayer } from '../player/PlayerContext'
import { positionOf } from '../player/position'
import { commands, type CommandContext } from '../lib/commands'
import { ago } from '../lib/home'
import { addNote, dropNote, loadNotes, loadRecentNotes, parseNote, passing, setNotes, useNotes, useRecentNotes } from '../lib/notes'
import { cx, formatTime } from '../lib/format'
import { loadedAlbum, useLibrary } from '../lib/library'
import { rowOf, useMenu } from '../lib/useMenu'
import { Cover } from './Cover'
import { startRadio } from './Radio'
import * as I from './Icons'
import s from './Notes.module.css'

const TEXT_MAX = 140
/** Started from home, a song comes in this many seconds before the note. */
const LEAD = 6
const said = (err: unknown) => (err instanceof Error ? err.message : 'that did not work')

async function write(song: Song, at: number, text: string, notify: CommandContext['notify']) {
  const note = await addNote(song, at, text)
  notify(`noted at ${formatTime(at)}, for everyone here`, 'info', note && { action: { label: 'undo', run: () => void dropNote(note).catch((err) => notify(said(err), 'error')) } })
}

commands.push({
  id: 'note',
  title: 'note',
  args: '<this bass|2:14 this bass>',
  keywords: ['comment', 'margin', 'moment', 'say'],
  run: ({ player: p, notify }, arg) => {
    const { at, text } = parseNote(arg)
    const song = p.current
    if (!song) return 'nothing is playing'
    if (!text) return 'note takes a few words, pinned to where the song is, or to a time in front of them'
    if (text.length > TEXT_MAX) return `a note is up to ${TEXT_MAX} characters`
    if (at !== null && song.duration && at > song.duration) return `the song ends at ${formatTime(song.duration)}`
    write(song, at ?? positionOf(p), text, notify).catch((err) => notify(said(err), 'error'))
  },
})

export function NotesKeeper() {
  const { niche } = useApp()
  const id = usePlayer().current?.id
  useEffect(() => {
    setNotes(niche)
    return () => setNotes(null)
  }, [niche])
  useEffect(() => void (id && loadNotes(id)), [niche, id])
  return null
}

/** Where they are, over the seek bar. */
export function NoteTicks() {
  const { current } = usePlayer()
  const notes = useNotes(current?.id)
  const { duration } = usePlaybackTime()
  if (!notes.length || !duration) return null
  return (
    <span className={s.ticks} aria-hidden="true">
      {notes.map((n) => n.at <= duration && <i key={n.id} style={{ left: `${(n.at / duration) * 100}%` }} />)}
    </span>
  )
}

/** The words, while the song passes them. */
export function NotePassing({ className }: { className?: string }) {
  const { current, waiting } = usePlayer()
  const notes = useNotes(current?.id)
  const { position } = usePlaybackTime()
  const note = waiting === null ? passing(notes, position) : undefined
  return (
    note && (
      <p key={note.id} className={cx(s.passing, className)}>
        <b>{note.who}</b> {note.text}
      </p>
    )
  )
}

/** All of the song's, and a line to write one on. */
export function NoteList({ song }: { song: Song }) {
  const { notify } = useApp()
  const { seek } = usePlayer()
  const { position } = usePlaybackTime()
  const notes = useNotes(song.id)
  const now = passing(notes, position)
  return (
    <div className={s.box}>
      {notes.length ? (
        <ol className={s.list}>
          {notes.map((n) => (
            <li key={n.id} data-now={n === now || undefined}>
              <button className={s.note} aria-label={`${formatTime(n.at)}, ${n.who}: ${n.text}. Play from here`} onClick={() => seek(n.at)}>
                <time>{formatTime(n.at)}</time>
                <span className={s.words}>
                  <b>{n.who}</b> {n.text}
                </span>
              </button>
              {n.mine && (
                <button className="icon-button" aria-label={`Take away your note at ${formatTime(n.at)}`} title="take away" onClick={() => void dropNote(n).catch((err) => notify(said(err), 'error'))}>
                  <I.Close />
                </button>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className={s.none}>nobody has said anything about this one yet. what you pin to a moment shows up for everyone here when the song gets there.</p>
      )}
      <Write song={song} />
    </div>
  )
}

/** The time in front runs with the song, and stops where it was when you began to type; what is half written stays with its song when the next one starts. */
function Write({ song: playing }: { song: Song }) {
  const { notify } = useApp()
  const player = usePlayer()
  const { position } = usePlaybackTime()
  const [text, setText] = useState('')
  const [pin, setPin] = useState<{ song: Song; at: number }>()
  const { song, at } = pin ?? { song: playing, at: position }
  const busy = useRef(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!text.trim() || busy.current) return
    busy.current = true
    try {
      await write(song, at, text.trim(), notify)
      setText('')
      setPin(undefined)
    } catch (err) {
      notify(said(err), 'error')
    }
    busy.current = false
  }
  return (
    <form className={s.write} onSubmit={submit}>
      {song.id !== playing.id && <span className={s.late}>on {song.title},</span>}
      <time aria-hidden="true">{formatTime(at)}</time>
      <span className={s.prompt} aria-hidden="true">
        {'>'}
      </span>
      <input
        value={text}
        maxLength={TEXT_MAX}
        placeholder="say something here"
        aria-label={`a note on ${song.title} at ${formatTime(at)}, for everyone here`}
        autoComplete="off"
        enterKeyHint="send"
        onChange={(e) => {
          const v = e.target.value
          if (!v) setPin(undefined)
          else if (!pin) setPin({ song: playing, at: positionOf(player) })
          setText(v)
        }}
      />
      {text.trim() && (
        <button className="icon-button" aria-label="Pin the note" title="pin it (enter)">
          <I.Send />
        </button>
      )}
    </form>
  )
}

/** Home: what others wrote lately; each plays its song from just before the moment. */
export function NotedLately() {
  const { client, notify } = useApp()
  const { albums } = useLibrary()
  const player = usePlayer()
  const notes = useRecentNotes()
  const id = useId()
  useEffect(() => void loadRecentNotes(), [])
  const menu = useMenu((el) => {
    const n = notes[rowOf(el)]
    return n && { find: () => find(n) }
  })
  if (!notes.length) return null
  /** A note's song; says why when there is none. */
  async function find(n: Note) {
    try {
      const song = (await client.getAlbum(n.albumId)).song.find((x) => x.id === n.song.id)
      if (!song) notify(`“${n.song.title}” is no longer in the library`, 'error')
      return song
    } catch (err) {
      notify(said(err), 'error')
    }
  }
  async function play(n: Note) {
    const at = Math.max(0, n.at - LEAD)
    if (player.current?.id === n.song.id && !player.audio?.ended) {
      player.seek(at)
      if (!player.playing) player.toggle()
      return
    }
    const song = await find(n)
    if (song) startRadio({ name: song.title, songs: [song], at })
  }
  return (
    <section className={s.lately} aria-labelledby={id}>
      <h2 id={id} className="section-title">
        in the margins
      </h2>
      <ul {...menu}>
        {notes.map((n, i) => (
          <li key={n.id} data-i={i}>
            <button className={s.moment} aria-label={`${n.who} on ${n.song.title} by ${n.artist}, at ${formatTime(n.at)}: ${n.text}. Play it from there`} onClick={() => void play(n)}>
              <Cover id={albums && loadedAlbum(n.albumId)?.coverArt} albumId={n.albumId} size={64} className={s.art} />
              <span className={s.momentText}>
                <span className={s.words}>
                  <b>{n.who}</b> {n.text}
                </span>
                <span className={s.where}>
                  {n.song.title} · {n.artist} <time>{ago(Date.parse(n.made) / 1000, Date.now() / 1000)}</time>
                </span>
              </span>
              <span className={s.at}>
                <I.Play /> {formatTime(n.at)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
