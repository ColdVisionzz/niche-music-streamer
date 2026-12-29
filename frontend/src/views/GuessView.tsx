import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GuessDays } from '../api/niche'
import type { Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { announce } from '../components/Announce'
import { Cover } from '../components/Cover'
import * as I from '../components/Icons'
import { CharBar } from '../components/Keep'
import lib from '../components/Library.module.css'
import { Status } from '../components/Status'
import { copy } from '../components/TrackActions'
import { TrackList } from '../components/TrackList'
import { cx, plural } from '../lib/format'
import { blocks, CLIP, dayOf, marksOf, points, rounds, standings, total, type Answer, type Round } from '../lib/guess'
import { useLibrary } from '../lib/library'
import { href } from '../lib/router'
import { useAllSongs } from '../lib/songs'
import { useMenu } from '../lib/useMenu'
import { makeAudio } from '../player/nativeAudio'
import { usePlayer } from '../player/PlayerContext'
import s from './Guess.module.css'

interface Game {
  id: number
  /** The day's game, or one just for you. */
  day?: string
  rounds: Round[]
  answers: Answer[]
}
/** The day's game on this device: a reload goes on with it, and a result the server missed is sent again. */
interface Saved {
  day: string
  answers: Answer[]
  /** The songs, to notice when the library has changed under it. */
  songs: string[]
  /** Played to the end. */
  result?: { score: number; marks: string }
  sent?: boolean
}
const keyOf = (user: string) => `niche.guess.${user.toLowerCase()}`
function saved(user: string): Saved | undefined {
  try {
    const had = JSON.parse(localStorage.getItem(keyOf(user)) ?? 'null') as Saved | null
    return had && typeof had.day === 'string' && Array.isArray(had.answers) && Array.isArray(had.songs) ? had : undefined
  } catch {
    return undefined
  }
}
function save(user: string, value: Saved) {
  try {
    localStorage.setItem(keyOf(user), JSON.stringify(value))
  } catch {
    /* storage full or blocked: this visit only */
  }
}

/** A few seconds of a song, four names. Ten a day for everyone here, and as many as you like for yourself. */
export function GuessView() {
  const { client, niche, notify } = useApp()
  const { songs, error, retry } = useAllSongs()
  const { albums } = useLibrary()
  const user = client.credentials.username
  const [day, setDay] = useState(() => dayOf(new Date()))
  const [game, setGame] = useState<Game>()
  const [scores, setScores] = useState<GuessDays>()
  const [failed, setFailed] = useState(false)
  const daily = useMemo(() => (songs && albums ? rounds(songs, albums, day) : undefined), [songs, albums, day])
  const heard = useMemo(() => songs?.filter((x) => x.playCount) ?? [], [songs])
  const mine = useMemo(() => new Set(heard.map((x) => x.artist)).size >= 10, [heard])
  const had = useMemo(() => {
    const x = saved(user)
    return x?.day === day && daily && x.songs.join() === daily.map((r) => r.song.id).join() ? x : undefined
  }, [user, day, daily, game])

  // A result goes out when the game ends, and if that failed, the next time this page opens.
  const send = useCallback(async () => {
    const x = saved(user)
    if (!x?.result || x.sent) return
    try {
      setScores(await niche.putGuess({ day: x.day, ...x.result }))
      setFailed(false)
    } catch (err) {
      // A day too old for the server to take is over.
      if ((err as { code?: number }).code !== 400) return setFailed(true)
    }
    if (saved(user)?.day === x.day) save(user, { ...x, sent: true })
  }, [niche, user])
  useEffect(() => void send(), [send])
  // Open past midnight: the next day's songs.
  useEffect(() => {
    const look = () => document.visibilityState === 'visible' && setDay(dayOf(new Date()))
    document.addEventListener('visibilitychange', look)
    const t = setInterval(look, 60_000)
    return () => (document.removeEventListener('visibilitychange', look), clearInterval(t))
  }, [])
  useEffect(() => {
    let live = true
    niche.guesses().then(
      (x) => live && setScores(x),
      () => live && setFailed(true),
    )
    return () => void (live = false)
  }, [niche])
  const table = scores && standings(scores, day)
  const me = table?.find((x) => x.who === user.toLowerCase())?.today

  const answered = (answer: Answer) => {
    if (!game) return
    const answers = [...game.answers, answer]
    setGame({ ...game, answers })
    if (!game.day) return
    const over = answers.length === game.rounds.length
    save(user, { day: game.day, answers, songs: game.rounds.map((r) => r.song.id), ...(over && { result: { score: total(answers), marks: marksOf(game.rounds, answers) } }) })
    if (over) void send()
  }
  // Back from a game: its button is gone, the keys go on from the title.
  const title = useRef<HTMLHeadingElement>(null)
  const played = useRef(false)
  useEffect(() => {
    if (!game && played.current) title.current?.focus()
    played.current = !!game
  }, [game])
  const practise = () => setGame({ id: Math.random(), rounds: rounds(mine ? heard : songs!, albums!, String(Math.random())), answers: [] })
  const done = me ?? had?.result

  if (game)
    return (
      <Play
        key={game.id}
        game={game}
        onAnswer={answered}
        onLeave={() => setGame(undefined)}
        onAgain={practise}
        table={game.day ? table && <Table rows={table} me={user} /> : undefined}
        onShare={async () => {
          const text = `guess ${game.day}: ${total(game.answers)} ${blocks(marksOf(game.rounds, game.answers))}`
          notify((await copy(text)) ? 'copied your result' : 'couldn’t copy it', 'info')
        }}
        failed={failed}
      />
    )
  return (
    <section className={s.page}>
      <header className={lib.pageHead}>
        <div>
          <h1 className={lib.pageTitle} ref={title} tabIndex={-1}>
            guess
          </h1>
          <p className={lib.pageSub}>{CLIP} seconds of a song, four names. the sooner, the more it counts</p>
        </div>
      </header>
      {daily?.length ? (
        <>
          <div className={s.start}>
            <section className={s.offer} aria-labelledby="guess-today">
              <h2 id="guess-today">today’s {daily.length}</h2>
              {done ? (
                <p>
                  <b className={s.score}>{done.score}</b> <span className={s.blocks}>{blocks(done.marks)}</span>
                  <span className={s.note}>new songs tomorrow</span>
                </p>
              ) : (
                <>
                  <p className={s.note}>the same songs for everyone here, once a day. your score is in the table for all to see.</p>
                  <button className="btn btn-primary" onClick={() => setGame({ id: 0, day, rounds: daily, answers: had?.answers ?? [] })}>
                    <I.Play /> {had?.answers.length ? `go on at song ${had.answers.length + 1}` : 'play'}
                  </button>
                </>
              )}
            </section>
            <section className={s.offer} aria-labelledby="guess-more">
              <h2 id="guess-more">just for you</h2>
              <p className={s.note}>{mine ? 'ten out of what you’ve played, as often as you like. nobody sees it.' : 'ten out of the library, as often as you like. nobody sees it.'}</p>
              <button className="btn" onClick={practise}>
                <I.Shuffle /> play
              </button>
            </section>
          </div>
          {table && table.length > 0 && <Table rows={table} me={user} />}
          {failed && !scores && <p className={s.note}>couldn’t load the scores.</p>}
        </>
      ) : (
        <Status error={songs ? undefined : error} loading={!daily && !error} onRetry={retry} empty={daily ? 'four artists make a game: there aren’t that many in the library yet.' : undefined} />
      )}
    </section>
  )
}

function Table({ rows, me }: { rows: ReturnType<typeof standings>; me: string }) {
  return (
    <section className={s.table}>
      <h2 className={cx('section-title', lib.shelfTitle)}>scores</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">who</th>
            <th scope="col">today</th>
            <th scope="col">
              <span className="sr-only">song by song</span>
            </th>
            <th scope="col">7 days</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.who} data-me={r.who === me.toLowerCase() ? '' : undefined}>
              <th scope="row">{r.who}</th>
              <td>{r.today?.score ?? '–'}</td>
              <td className={s.blocks} aria-label={r.today && `${[...r.today.marks].filter((m) => m === '1').length} of ${r.today.marks.length} right`}>
                {r.today && blocks(r.today.marks)}
              </td>
              <td title={plural(r.played, 'day')}>{r.week}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

/** Seconds a song goes on for once it is known. */
const ENCORE = 30

function Play({ game, onAnswer, onLeave, onAgain, onShare, table, failed }: { game: Game; onAnswer: (a: Answer) => void; onLeave: () => void; onAgain: () => void; onShare: () => void; table?: React.ReactNode; failed: boolean }) {
  const { niche } = useApp()
  const { playing, pause, volume, playSongs } = usePlayer()
  // Which song is on: after an answer it stays until "next".
  const [n, setN] = useState(game.answers.length)
  const round = game.rounds[n]
  const answer = game.answers[n]
  const over = !round
  const audio = useRef<HTMLAudioElement>(null)
  /** Where the song started, by its own clock: buffering doesn't cost points. */
  const from = useRef<number>(undefined)
  const [gone, setGone] = useState(0)
  const [state, setState] = useState<'loading' | 'on' | 'out' | 'blocked' | 'broken'>('loading')

  // The player stops for the game, and the game for the player.
  const quiet = useRef(false)
  useEffect(() => {
    if (!quiet.current) pause()
    else if (playing) audio.current?.pause()
    quiet.current = true
  }, [playing])

  const start = useCallback(() => {
    if (!round) return
    const el = (audio.current ??= makeAudio())
    from.current = undefined
    setGone(0)
    setState('loading')
    // The place in the address: the browser starts there, with nothing of the beginning to hear.
    el.src = `${niche.streamUrl(round.song.id)}#t=${round.at}`
    el.play().catch((err: unknown) => {
      if (err instanceof DOMException && err.name === 'NotAllowedError') setState('blocked')
    })
  }, [niche, round])
  useEffect(() => {
    if (!answer) start()
  }, [start])
  useEffect(() => {
    const el = audio.current
    if (el) el.volume = volume
  }, [volume, n])
  useEffect(() => {
    const el = (audio.current ??= makeAudio())
    const on = () => {
      from.current ??= el.currentTime
      setState((was) => (was === 'loading' || was === 'blocked' ? 'on' : was))
    }
    // Shorter than its tags say.
    const end = () => setState((was) => (was === 'on' ? 'out' : was))
    const bad = () => el.getAttribute('src') && setState('broken')
    el.addEventListener('playing', on)
    el.addEventListener('error', bad)
    el.addEventListener('ended', end)
    return () => {
      el.removeEventListener('playing', on)
      el.removeEventListener('error', bad)
      el.removeEventListener('ended', end)
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
  }, [])
  const elapsed = () => (from.current === undefined ? 0 : Math.max(0, audio.current!.currentTime - from.current))
  useEffect(() => {
    if (over) return audio.current?.pause()
    const t = setInterval(() => {
      const e = elapsed()
      if (!answer) {
        if (state !== 'out') setGone(e)
        if (e < CLIP || state === 'out') return
        audio.current!.pause()
        setState('out')
      } else if (e > gone + ENCORE) audio.current!.pause()
    }, 100)
    return () => clearInterval(t)
  }, [answer, over, n, state])

  function pick(song: Song | undefined) {
    if (!round || answer || !song || state === 'loading' || state === 'blocked') return
    const e = state === 'on' ? elapsed() : CLIP
    setGone(e)
    const right = song.id === round.song.id
    onAnswer({ pick: song.id, points: right ? points(e) : 0 })
    announce(`${right ? 'right' : 'wrong'}: ${round.song.title} by ${round.song.artist}`)
    // Known now: let it sing.
    if (!playing && state !== 'broken') audio.current!.play().catch(() => {})
  }
  const nextButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (answer) nextButton.current?.focus({ preventScroll: true })
  }, [answer])
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    title.current?.focus({ preventScroll: !over })
  }, [n])

  // 1 to 4: before the shell's keys, where a digit starts a search and Space the player.
  const press = useRef<(e: KeyboardEvent) => void>(undefined)
  press.current = (e) => {
    if (over || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || (e.target instanceof HTMLElement && e.target.closest('input, textarea'))) return
    const i = '1234'.indexOf(e.key)
    if (i >= 0) (e.preventDefault(), pick(round.options[i]))
    // Not the player's while the game is on.
    if (e.key === ' ' && !(e.target instanceof Element && e.target.closest('button, a'))) e.preventDefault()
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => press.current?.(e)
    addEventListener('keydown', key, true)
    return () => removeEventListener('keydown', key, true)
  }, [])

  const sum = total(game.answers)
  if (over) {
    const marks = marksOf(game.rounds, game.answers)
    const right = [...marks].filter((m) => m === '1').length
    const songs = game.rounds.map((r) => r.song)
    return (
      <section className={s.page}>
        <header className={lib.pageHead}>
          <div>
            <h1 className={lib.pageTitle} ref={title} tabIndex={-1}>
              {sum} points
            </h1>
            <p className={lib.pageSub}>
              <span className={s.blocks}>{blocks(marks)}</span> {right} of {marks.length}
              {game.day ? ' · new songs tomorrow' : ''}
            </p>
          </div>
        </header>
        <div className={s.after}>
          <button className="btn btn-primary" onClick={() => playSongs(songs)}>
            <I.Play /> hear them whole
          </button>
          {game.day ? (
            <button className="btn" onClick={onShare}>
              copy result
            </button>
          ) : (
            <button className="btn" onClick={onAgain}>
              <I.Shuffle /> ten more
            </button>
          )}
          <button className="btn" onClick={onLeave}>
            done
          </button>
        </div>
        {game.day && failed && <p className={s.note}>couldn’t send your score. it goes out the next time you open this page.</p>}
        {table}
        <TrackList songs={songs} tag={{ label: 'points', of: (song) => <span className={s.points}>{game.answers[songs.indexOf(song)]?.points || '–'}</span> }} />
      </section>
    )
  }

  const left = state === 'out' && !answer ? 0 : Math.max(0, CLIP - gone)
  return (
    <section className={s.page}>
      <header className={s.head}>
        <h1 ref={title} tabIndex={-1}>
          song {n + 1} <span>of {game.rounds.length}</span>
        </h1>
        <span className={s.sum}>{sum} points</span>
        <button className="icon-button" aria-label="Stop playing" title="stop" onClick={onLeave}>
          <I.Close />
        </button>
      </header>
      <p className={s.clock} data-off={answer ? '' : undefined}>
        <CharBar value={left / CLIP} width={30} />
        <span>
          {answer
            ? answer.points
              ? `+${answer.points}`
              : 'no points'
            : state === 'loading'
              ? 'loading…'
              : state === 'blocked'
                ? ''
                : state === 'broken'
                  ? 'this one won’t play'
                  : state === 'out'
                    ? 'time’s up'
                    : `${points(gone)} points`}
        </span>
        {(state === 'blocked' || (state === 'broken' && !answer)) && (
          <button className="btn" onClick={start}>
            <I.Play /> {state === 'blocked' ? 'start' : 'try again'}
          </button>
        )}
      </p>
      <ol className={s.options}>
        {round.options.map((o, i) => {
          const is = !answer ? undefined : o.id === round.song.id ? 'right' : o.id === answer.pick ? 'wrong' : 'other'
          return (
            <li key={o.id}>
              <button data-is={is} disabled={!!answer} onClick={() => pick(o)}>
                <kbd>{i + 1}</kbd>
                <span>
                  <strong>{o.title}</strong>
                  <small>{o.artist}</small>
                </span>
                {is === 'right' && <I.Check />}
                {is === 'wrong' && <I.Close />}
              </button>
            </li>
          )
        })}
      </ol>
      <div className={s.reveal}>
        {answer && (
          <>
            <Known song={round.song} />
            <button ref={nextButton} className="btn btn-primary" onClick={() => setN(n + 1)}>
              {n + 1 < game.rounds.length ? 'next song' : 'the result'} <I.Forward />
            </button>
          </>
        )}
      </div>
    </section>
  )
}

/** The song it was, once guessed. */
function Known({ song }: { song: Song }) {
  const menu = useMenu(() => ({ song }))
  return (
    <a href={href('album', song.albumId)} className={s.known} {...menu}>
      <Cover id={song.coverArt} albumId={song.albumId} size={96} />
      <span>
        <strong>{song.title}</strong>
        <small>
          {song.artist}
          <br />
          {[song.album, song.year].filter(Boolean).join(' · ')}
        </small>
      </span>
    </a>
  )
}
