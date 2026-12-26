// Home before the first play: pick a few artists, and a mix of them starts (lib/starter.ts).
import { useMemo, useState } from 'react'
import { useApp } from '../AppContext'
import { useArtistIndex } from '../lib/library'
import { loadSongs } from '../lib/songs'
import { starterQueue, starters } from '../lib/starter'
import { href } from '../lib/router'
import { Cover } from './Cover'
import { startRadio } from './Radio'
import * as I from './Icons'
import s from '../views/Home.module.css'

const SHOWN = 12
const FIRST = 30

export function Starter({ day }: { day: number }) {
  const { client, notify } = useApp()
  const { index } = useArtistIndex()
  const [page, setPage] = useState(0)
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const all = useMemo(() => (index ? starters(index.values(), day) : []), [index, day])
  // The picked ones stay when others are asked for.
  const shown = useMemo(() => {
    const keep = all.filter((a) => picked.includes(a.id))
    const rest = all.filter((a) => !picked.includes(a.id))
    const from = (page * SHOWN) % Math.max(1, rest.length)
    return page ? [...keep, ...rest.slice(from), ...rest.slice(0, from)].slice(0, Math.max(SHOWN, keep.length)) : all.slice(0, SHOWN)
    // Not on a pick: the row would jump under the pointer.
  }, [all, page])
  if (!all.length) return null

  async function play() {
    setBusy(true)
    try {
      const chosen = all.filter((a) => picked.includes(a.id))
      const songs = starterQueue(chosen, (await loadSongs(client)) ?? [], FIRST)
      if (!songs.length) throw new Error('could not load their songs')
      startRadio({ name: chosen.length > 2 ? `${chosen[0]!.name} and ${chosen.length - 1} more` : chosen.map((a) => a.name).join(' and '), songs, albumIds: chosen.flatMap((a) => a.albums.map((al) => al.id)) })
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load their songs', 'error')
    }
    setBusy(false)
  }

  return (
    <section className={s.empty} aria-labelledby="home-starter">
      <h2 id="home-starter" className="section-title">
        who do you like?
      </h2>
      <p>nothing played yet. pick a few and it starts from there; what you play shapes home, the mixes and the radio.</p>
      <ul className={s.starters}>
        {shown.map((a) => {
          const on = picked.includes(a.id)
          return (
            <li key={a.id}>
              <button className={s.starter} aria-pressed={on} onClick={() => setPicked(on ? picked.filter((x) => x !== a.id) : [...picked, a.id])}>
                <span className={s.starterArt}>
                  <Cover id={a.albums[0]?.coverArt} albumId={a.albums[0]?.id} size={64} />
                  {on && <I.Check />}
                </span>
                <span className={s.starterName}>{a.name}</span>
              </button>
            </li>
          )
        })}
      </ul>
      <div className={s.emptyWays}>
        <button className="btn btn-primary" disabled={!picked.length || busy} onClick={() => void play()}>
          <I.Play /> {picked.length ? 'play a mix of them' : 'pick one or more'}
        </button>
        {all.length > SHOWN && (
          <button className="btn" onClick={() => setPage(page + 1)}>
            <I.Shuffle /> others
          </button>
        )}
        <a className="btn" href={href('bring')}>
          <I.Upload /> bring your history
        </a>
      </div>
    </section>
  )
}
