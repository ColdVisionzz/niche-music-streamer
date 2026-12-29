// Home: what you do with the others here. Blend, guess and the wishlist, each with where it stands.
import type { ReactNode } from 'react'
import { useApp } from '../AppContext'
import { useBlends } from '../lib/blends'
import { plural } from '../lib/format'
import { dayOf, ROUNDS, savedGuess, total } from '../lib/guess'
import { href } from '../lib/router'
import { useWishes } from '../lib/wishes'
import * as I from './Icons'
import s from './Hub.module.css'

export function Hub() {
  const { client } = useApp()
  const { blends } = useBlends()
  const wishes = useWishes()
  const on = blends?.filter((b) => b.state === 'on') ?? []
  const asks = blends?.filter((b) => b.state === 'asks') ?? []
  const open = wishes?.filter((w) => !w.resolved).length
  const day = dayOf(new Date())
  const game = savedGuess(client.credentials.username)
  const today = game?.day === day ? game : undefined
  return (
    <section className={s.hub} aria-labelledby="home-hub">
      <h2 id="home-hub" className="section-title">
        with the others
      </h2>
      <ul className={s.tiles}>
        <Tile to="blend" icon={<I.Blend />} name="blend" news={asks.length > 0}>
          {asks.length ? `${asks[0]!.who} asks you` : on.length ? `you + ${on.map((b) => b.who).join(', ')}` : 'one mix of two tastes'}
        </Tile>
        <Tile to="guess" icon={<I.Guess />} name="guess" news={!today?.result}>
          {today?.result ? `${today.result.score} points today` : today?.answers.length ? `${today.answers.length} of ${ROUNDS} · ${total(today.answers)} points` : `today’s ${ROUNDS} are waiting`}
        </Tile>
        <Tile to="wishlist" icon={<I.Wishlist />} name="wishlist">
          {open ? plural(open, 'open request') : 'ask for an album'}
        </Tile>
      </ul>
    </section>
  )
}

const Tile = ({ to, icon, name, news, children }: { to: string; icon: ReactNode; name: string; /** Something to do there. */ news?: boolean; children: ReactNode }) => (
  <li>
    <a className={s.tile} href={href(to)} data-news={news || undefined}>
      <span className={s.icon}>{icon}</span>
      <span className={s.text}>
        <b>{name}</b> <small>{children}</small>
      </span>
    </a>
  </li>
)
