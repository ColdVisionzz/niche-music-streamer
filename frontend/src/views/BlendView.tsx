import { useEffect, useMemo, useState } from 'react'
import type { BlendData } from '../api/niche'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { Ask, Initials, SHARED, useBlendCall } from '../components/Blend'
import { CharBar } from '../components/Keep'
import * as I from '../components/Icons'
import lib from '../components/Library.module.css'
import { Status } from '../components/Status'
import { TrackList } from '../components/TrackList'
import { blend, matchWords, type Source } from '../lib/blend'
import { useBlends } from '../lib/blends'
import { cx, plural } from '../lib/format'
import { dayNumber } from '../lib/mixes'
import { noted } from '../lib/queueOrigin'
import { href } from '../lib/router'
import { shuffled } from '../lib/sort'
import { useAllSongs } from '../lib/songs'
import s from './Blend.module.css'

/** Everyone here: who you blend with, who asks, and who you could ask. */
export function BlendView() {
  const { client } = useApp()
  const { blends, people, error, retry } = useBlends()
  const run = useBlendCall()
  const me = client.credentials.username
  const of = (state: string) => blends?.filter((b) => b.state === state) ?? []
  const free = people?.filter((p) => !blends?.some((b) => b.who === p)) ?? []
  return (
    <section>
      <header className={lib.pageHead}>
        <div>
          <h1 className={lib.pageTitle}>blend</h1>
          <p className={lib.pageSub}>one mix from what two of you play, new every day and the same for both</p>
        </div>
      </header>
      {of('on').length > 0 && (
        <ul className={s.blends}>
          {of('on').map((b) => (
            <li key={b.who}>
              <a href={href('blend', b.who)}>
                <Initials me={me} them={b.who} />
                <span>you + {b.who}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {of('asks').length > 0 && (
        <ul className={s.asks}>
          {of('asks').map((b) => (
            <Ask key={b.who} who={b.who} />
          ))}
        </ul>
      )}
      {(free.length > 0 || of('asked').length > 0) && (
        <>
          <h2 className={cx('section-title', lib.shelfTitle)}>ask someone</h2>
          <p className={s.note}>{SHARED}</p>
          <ul className={s.people}>
            {of('asked').map((b) => (
              <li key={b.who}>
                <span className={s.name}>{b.who}</span>
                <span className={s.waiting}>asked</span>
                <button className="btn" onClick={() => void run((n) => n.endBlend(b.who))}>
                  take back
                </button>
              </li>
            ))}
            {free.map((p) => (
              <li key={p}>
                <span className={s.name}>{p}</span>
                <button className="btn" onClick={() => void run((n) => n.askBlend(p))}>
                  <I.Blend /> ask
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {people && !people.length && <p className={s.note}>nobody else here yet: people show up once they have an account and have played something.</p>}
      <Status error={people ? undefined : error} onRetry={retry} loading={!people && !error} />
    </section>
  )
}

const DAY = dayNumber

/** One blend: how alike you are, where you meet, and the day's mix. */
export function BlendPage({ who }: { who: string }) {
  const { client, niche } = useApp()
  const { playSongs } = usePlayer()
  const { blends } = useBlends()
  const run = useBlendCall()
  const { songs, error: songsError, retry: retrySongs } = useAllSongs()
  const [data, setData] = useState<BlendData>()
  const [error, setError] = useState<Error>()
  const [tries, setTries] = useState(0)
  const me = client.credentials.username.toLowerCase()
  const state = blends?.find((b) => b.who === who)?.state
  useEffect(() => {
    let live = true
    setError(undefined)
    niche.blend(who).then(
      (d) => live && setData(d),
      (err: Error) => live && setError(err),
    )
    return () => void (live = false)
    // Again once they agree.
  }, [niche, who, tries, state === 'on'])

  const b = useMemo(() => data && songs && blend(data.mine, data.theirs, songs, me, who, DAY(new Date())), [data, songs, me, who])
  const list = useMemo(() => b?.songs.map((x) => noted(x.song, { why: why(x.from, who), label: `blend · you + ${who}` })) ?? [], [b, who])
  const from = useMemo(() => new Map(b?.songs.map((x) => [x.song.id, x])), [b])
  const counts = { both: 0, me: 0, them: 0 }
  for (const x of b?.songs ?? []) counts[x.from]++

  if (blends && !state)
    return (
      <section>
        <header className={lib.pageHead}>
          <h1 className={lib.pageTitle}>you + {who}</h1>
        </header>
        <p>you don't blend with {who}.</p>
        <p>
          <a className="btn" href={href('blend')}>
            everyone here
          </a>
        </p>
      </section>
    )
  return (
    <section>
      <header className={lib.pageHead}>
        <div>
          <h1 className={lib.pageTitle}>you + {who}</h1>
          {b && (
            <p className={cx(lib.pageSub, s.match)}>
              <CharBar value={b.match} width={20} />
              <span>
                {Math.round(b.match * 100)}% alike · {matchWords(b.match)}
              </span>
            </p>
          )}
        </div>
        <div className={s.play}>
          <button className="btn" disabled={!list.length} onClick={() => playSongs(shuffled(list))}>
            <I.Shuffle /> shuffle
          </button>
          <button className="btn btn-primary" disabled={!list.length} onClick={() => playSongs(list)}>
            <I.Play /> play
          </button>
        </div>
      </header>
      {state && state !== 'on' && (state === 'asks' ? <ul className={s.asks}><Ask who={who} /></ul> : <p>{who} hasn't answered yet.</p>)}
      {b && (
        <>
          {b.artists.length > 0 && (
            <p className={s.meet}>
              you meet at <b>{b.artists.slice(0, 5).join(', ')}</b>
              {b.artists.length > 5 && ` and ${b.artists.length - 5} more`}
            </p>
          )}
          {list.length > 0 ? (
            <>
              <p className={s.legend}>{[counts.both && `${counts.both} you both play`, counts.them && `${counts.them} from ${who}`, counts.me && `${counts.me} from you`].filter(Boolean).join(' · ')}</p>
              <TrackList
                songs={list}
                tag={{
                  label: 'from',
                  of: (song) => {
                    const x = from.get(song.id)
                    return x && <span className={s.from} data-from={x.from} title={[x.mine && `you: ${plural(x.mine, 'play')}`, x.theirs && `${who}: ${plural(x.theirs, 'play')}`].filter(Boolean).join(', ')}>{x.from === 'both' ? 'both' : x.from === 'me' ? 'you' : who}</span>
                  },
                }}
              />
            </>
          ) : (
            <p>nothing to mix yet: one of you has to play something first.</p>
          )}
        </>
      )}
      {(state === 'on' || state === undefined) && <Status error={error ?? (songs ? undefined : songsError)} onRetry={() => (setTries((n) => n + 1), retrySongs?.())} loading={!b && !error && !songsError} />}
      {state === 'on' && (
        <p className={s.end}>
          <button className="link-button" onClick={() => void run((n) => n.endBlend(who)).then(() => (location.hash = '#/blend'))}>
            end this blend
          </button>
        </p>
      )}
    </section>
  )
}

const why = (from: Source, who: string) => (from === 'both' ? `you and ${who} both play this` : from === 'me' ? 'from you' : `${who} plays this`)
