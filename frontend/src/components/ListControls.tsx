import { useId, useState, type ReactNode } from 'react'
import type { Facet } from '../lib/facets'
import { cx } from '../lib/format'
import { splitOrder } from '../lib/sort'
import * as I from './Icons'
import s from './ListControls.module.css'
import lib from './Library.module.css'

export interface Order<K extends string> {
  key: K
  label: string
  /** What comes first, as it is and turned round: ['newest first', 'oldest first']. None when it has no other way round. */
  ways?: [string, string]
}

/** A page's order, saved as "year", or "year!" the other way round. */
export function useOrder<K extends string>(storageKey: string, parse: (saved: string | null) => K) {
  const [order, setOrder] = useState(() => {
    const { key, reverse } = splitOrder(localStorage.getItem(storageKey))
    const sort = parse(key)
    return { sort, reverse: reverse && sort === key }
  })
  return {
    ...order,
    choose: (sort: K, reverse: boolean) => {
      try {
        localStorage.setItem(storageKey, sort + (reverse ? '!' : ''))
      } catch {
        /* storage blocked: the choice lasts this visit */
      }
      setOrder({ sort, reverse })
    },
  }
}

export interface Toggle {
  key: string
  label: string
  icon: ReactNode
  on: boolean
  /** In the row itself, not in the panel. */
  quick?: boolean
  onToggle: () => void
}

export interface Choice {
  name: string
  facets: Facet<string | number>[]
  chosen: string | number | undefined
  /** Still being worked out. */
  waiting?: boolean
  /** '' for any. */
  onChoose: (value: string) => void
}

/** Chips of one kind before "all": some lists of scenes run to fifty. */
const FEW = 14

/**
 * What a list is ordered and narrowed by, in one place on every page: a button that opens the
 * choices under it, the order in words (press to turn it round), and what is chosen, each with a
 * way out. Open, the panel is part of the page: the list under it changes while you choose, and
 * Back undoes a filter as ever.
 */
export function ListControls<K extends string>({ what, orders, sort, reverse, onOrder, toggles = [], choices = [], text = [], open, onOpen, onClear, children }: {
  /** "albums" */
  what: string
  orders: Order<K>[]
  sort: K
  reverse: boolean
  onOrder: (sort: K, reverse: boolean) => void
  toggles?: Toggle[]
  choices?: Choice[]
  /** Filters only a link brings: shown while they are on. */
  text?: { label: string; onClear: () => void }[]
  open: boolean
  onOpen: (open: boolean) => void
  onClear: () => void
  /** The page's own field, before the button. */
  children?: ReactNode
}) {
  const id = useId()
  const order = orders.find((o) => o.key === sort) ?? orders[0]!
  const chosen = choices.filter((c) => c.chosen !== undefined)
  const inPanel = toggles.filter((t) => !t.quick)
  const count = chosen.length + text.length + toggles.filter((t) => t.on).length
  // What is pressed to remove a filter goes with it: the keyboard goes back to the button, not to the top of the page.
  const away = (clear: () => void) => () => {
    clear()
    document.getElementById(id + 'open')?.focus({ preventScroll: true })
  }
  const labelOf = (c: Choice) => c.facets.find((f) => f.key === c.chosen)?.label ?? String(c.chosen)
  return (
    <div
      className={s.controls}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open || e.target instanceof HTMLInputElement) return
        e.preventDefault()
        onOpen(false)
        document.getElementById(id + 'open')?.focus()
      }}
    >
      <div className={cx(lib.toolbar, s.bar)}>
        {children}
        <div className={lib.toolbarChips}>
          <button id={id + 'open'} className={cx('chip', s.open)} aria-expanded={open} aria-controls={id} onClick={() => onOpen(!open)}>
            <I.Sort /> sort &amp; filter
            {count > 0 && <span className={s.on} aria-label={`${count} on`}>{count}</span>}
            <span className={s.caret}>
              <I.Down />
            </span>
          </button>
          {order.ways ? (
            <button className="chip" title="turn the order round" aria-label={`${order.label}, ${order.ways[reverse ? 1 : 0]}: turn round`} onClick={() => onOrder(order.key, !reverse)}>
              <span>
                {order.label} <span className={s.way}>{order.ways[reverse ? 1 : 0]}</span>
              </span>
              <I.Swap />
            </button>
          ) : (
            <span className={cx('chip', s.still)}>{order.label}</span>
          )}
          {toggles
            .filter((t) => t.quick)
            .map((t) => (
              <ToggleChip key={t.key} of={t} />
            ))}
          {inPanel.map((t) => t.on && <Chosen key={t.key} label={t.label} onClear={away(t.onToggle)} />)}
          {chosen.map((c) => (
            <Chosen key={c.name} label={labelOf(c)} onClear={away(() => c.onChoose(''))} />
          ))}
          {text.map((t) => (
            <Chosen key={t.label} label={t.label} onClear={away(t.onClear)} />
          ))}
          {count > 1 && (
            <button className="link-button" onClick={away(onClear)}>
              clear all
            </button>
          )}
        </div>
      </div>
      {open && (
        <div id={id} className={s.panel} role="group" aria-label={`Sort and filter ${what}`}>
          <Group title="sort by">
            {orders.map((o) => {
              const on = o.key === sort
              return (
                <button key={o.key} className="chip" aria-pressed={on} onClick={() => onOrder(o.key, on && !!o.ways && !reverse)}>
                  {o.label}
                </button>
              )
            })}
          </Group>
          {order.ways && (
            <Group title="order">
              {order.ways.map((way, i) => (
                <button key={way} className="chip" aria-pressed={reverse === !!i} onClick={() => onOrder(order.key, !!i)}>
                  {way}
                </button>
              ))}
            </Group>
          )}
          {inPanel.length > 0 && (
            <Group title="only">
              {inPanel.map((t) => (
                <ToggleChip key={t.key} of={t} />
              ))}
            </Group>
          )}
          {choices.map((c) => (
            <Choose key={c.name} {...c} />
          ))}
        </div>
      )}
    </div>
  )
}

const ToggleChip = ({ of: { label, icon, on, onToggle } }: { of: Toggle }) => (
  <button className="chip" aria-pressed={on} onClick={onToggle}>
    {icon} {label}
  </button>
)

const Chosen = ({ label, onClear }: { label: string; onClear: () => void }) => (
  <button className={cx('chip', s.chosen)} aria-label={`${label}: remove filter`} onClick={onClear}>
    {label} <I.Close />
  </button>
)

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <div className={s.group} role="group" aria-labelledby={id}>
      <h2 id={id} className={s.groupTitle}>
        {title}
      </h2>
      <div className={s.chips}>{children}</div>
    </div>
  )
}

function Choose({ name, facets, chosen, waiting, onChoose }: Choice) {
  const [all, setAll] = useState(false)
  if (!facets.length && !waiting) return null
  const first = all ? facets : facets.slice(0, FEW)
  // The chosen one is always among them.
  const shown = first.some((f) => f.key === chosen) ? first : [...first, ...facets.filter((f) => f.key === chosen)]
  return (
    <Group title={name}>
      {waiting && !facets.length && <span className={s.waiting}>looking who is where…</span>}
      {shown.map((f) => (
        <button key={f.key} className="chip" aria-pressed={f.key === chosen} onClick={() => onChoose(f.key === chosen ? '' : String(f.key))}>
          {f.label} <span className={s.count}>{f.count.toLocaleString()}</span>
        </button>
      ))}
      {facets.length > FEW && (
        <button className="link-button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'fewer' : `all ${facets.length}`}
        </button>
      )}
    </Group>
  )
}
