// Blends outside their own page: the question on home when someone asks, and home's cards.
import { useApp } from '../AppContext'
import { updateBlends, useBlends } from '../lib/blends'
import { commands } from '../lib/commands'
import { cx } from '../lib/format'
import { href } from '../lib/router'
import lib from './Library.module.css'
import strip from './AlbumStrip.module.css'
import s from './Blend.module.css'

commands.push({ id: 'go-blend', title: 'go blend', keywords: ['friends', 'taste', 'mix', 'match'], run: (c) => c.go('/blend') })

/** What agreeing shares, said wherever one can. */
export const SHARED = 'you each see which songs the other plays most, and how often. not when. either of you can end it.'

/** Runs a change, and says when it fails. */
export function useBlendCall() {
  const { notify } = useApp()
  return (call: Parameters<typeof updateBlends>[0]) => updateBlends(call).catch((err: Error) => notify(err.message, 'error'))
}

/** Home: someone asks. */
export function BlendAsks() {
  const asks = useBlends().blends?.filter((b) => b.state === 'asks') ?? []
  if (!asks.length) return null
  return (
    <ul className={s.asks} aria-label="blend">
      {asks.map((b) => (
        <Ask key={b.who} who={b.who} />
      ))}
    </ul>
  )
}

export function Ask({ who }: { who: string }) {
  const run = useBlendCall()
  return (
    <li className={s.ask}>
      <p>
        <b>{who}</b> wants to blend with you: one mix from what you both play.
        <small>{SHARED}</small>
      </p>
      <span className={s.answers}>
        <button className="btn btn-primary" onClick={() => void run((n) => n.askBlend(who))}>
          blend
        </button>
        <button className="btn" onClick={() => void run((n) => n.endBlend(who))}>
          no thanks
        </button>
      </span>
    </li>
  )
}

/** Cards for home's mixes: one per blend, two initials where a mix has its covers. */
export function BlendCards() {
  const { client } = useApp()
  const on = useBlends().blends?.filter((b) => b.state === 'on') ?? []
  return on.map((b) => (
    <li key={'blend-' + b.who} className={cx(lib.card, strip.card)}>
      <a className={s.card} href={href('blend', b.who)}>
        <Initials me={client.credentials.username} them={b.who} className={lib.cardArt} />
        <span className={cx(lib.cardTitle, s.cardTitle)}>you + {b.who}</span>
        <span className={lib.cardSub}>a blend, new every day</span>
      </a>
    </li>
  ))
}

export const Initials = ({ me, them, className }: { me: string; them: string; className?: string }) => (
  <span className={cx(s.initials, className)} aria-hidden="true">
    <b>{me.slice(0, 1)}</b>
    <i>+</i>
    <b>{them.slice(0, 1)}</b>
  </span>
)
