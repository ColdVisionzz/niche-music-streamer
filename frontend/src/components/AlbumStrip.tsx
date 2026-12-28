import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode, type RefObject } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx } from '../lib/format'
import type { HomeItem } from '../lib/home'
import { themeFromCover } from '../lib/theme'
import { useLongPress } from '../lib/useLongPress'
import { useRovingGrid } from '../lib/useRovingGrid'
import { CreditLine } from './Credit'
import { Cover, coverPx, GRID_COVER } from './Cover'
import * as I from './Icons'
import { attachGridLight } from './gridLight'
import lib from './Library.module.css'
import s from './AlbumStrip.module.css'

/** A labelled row of album cards that scrolls sideways: home's rows and the album page's. */
export function AlbumStrip({ id, label, how, items, eager = 0 }: { id: string; label: string; /** A few words after it: what the row holds. */ how?: ReactNode; items: HomeItem[]; /** Covers loaded at once; the rest when scrolled near (Cover). */ eager?: number }) {
  // Left and right across the row, one Tab stop for it; up and down stay the page's.
  const strip = useRef<HTMLUListElement>(null)
  const ids = items.map((i) => i.album.id).join()
  const rove = useRovingGrid(strip, false, ids)
  return (
    <section className={s.row} aria-labelledby={id}>
      <Strip
        list={strip}
        ids={ids}
        heading={
          <h2 id={id} className="section-title">
            {label} {how && <span className={s.how}>{how}</span>}
          </h2>
        }
        {...rove}
      >
        {items.map((item, i) => (
          <AlbumCard key={item.album.id} item={item} eager={i < eager} />
        ))}
      </Strip>
    </section>
  )
}

/**
 * The row's heading with back and forward arrows (premium pass: a mouse has no sideways wheel;
 * touch swipes and keys rove, so the arrows are for pointers only), the row's scroller, and the album grid's hover light (gridLight.ts) over its cards, each
 * `li` with a data-cover. The light's wrapper is inside the scroller, so it scrolls with the
 * cards. Home has a dozen rows: the light attaches at the first pointer or focus in one, and
 * again for new cards.
 */
export function Strip({ list, ids, heading, children, ...ul }: { list: RefObject<HTMLUListElement | null>; ids: string; heading: ReactNode; children: ReactNode } & HTMLAttributes<HTMLUListElement>) {
  const { client } = useApp()
  const scroller = useRef<HTMLDivElement>(null)
  const [back, setBack] = useState(false)
  const [forward, setForward] = useState(false)
  // Each arrow shows while there is more of the row that way; neither when it all fits.
  useEffect(() => {
    const el = scroller.current!
    const update = () => {
      setBack(el.scrollLeft > 1)
      setForward(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const size = new ResizeObserver(update)
    size.observe(el)
    size.observe(list.current!)
    return () => {
      el.removeEventListener('scroll', update)
      size.disconnect()
    }
  }, [ids, list])
  // A screenful at a time; the snap lands it on a card's edge.
  function page(dir: 1 | -1) {
    const el = scroller.current!
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior })
  }
  const wrap = useRef<HTMLDivElement>(null)
  const behind = useRef<HTMLCanvasElement>(null)
  const over = useRef<HTMLCanvasElement>(null)
  const detach = useRef<() => void>(null)
  useEffect(
    () => () => {
      detach.current?.()
      detach.current = null
    },
    [ids, client],
  )
  // In the capture phase, so the light's own listeners are there for this very event.
  function attach() {
    // The grid-size cover the card shows, so the theme is the one playing the album would apply.
    const themeOf = async (cover: string) => {
      const url = client.coverArtUrl(cover, coverPx(GRID_COVER))
      return url ? themeFromCover(url) : null
    }
    detach.current ??= attachGridLight(wrap.current!, list.current!, behind.current!, over.current!, themeOf) ?? (() => {}) // no hover: nothing to attach
  }
  return (
    <>
      <div className={s.head}>
        {heading}
        {(back || forward) && (
          <span className={s.arrows}>
            <button className="icon-button" aria-label="Scroll back" tabIndex={-1} disabled={!back} onClick={() => page(-1)}>
              <I.Back />
            </button>
            <button className="icon-button" aria-label="Scroll forward" tabIndex={-1} disabled={!forward} onClick={() => page(1)}>
              <I.Forward />
            </button>
          </span>
        )}
      </div>
      <div ref={scroller} className={s.scroller}>
        <div ref={wrap} className={cx(lib.gridWrap, s.lit)} onPointerMoveCapture={attach} onFocusCapture={attach}>
          <canvas ref={behind} className={lib.lightBehind} aria-hidden="true" />
          <canvas ref={over} className={lib.lightOver} aria-hidden="true" />
          <ul ref={list} className={s.strip} {...ul}>
            {children}
          </ul>
        </div>
      </div>
    </>
  )
}

function AlbumCard({ item: { album, note, start = 0 }, eager }: { item: HomeItem; eager: boolean }) {
  const { client, notify, openAlbum } = useApp()
  const { playSongs } = usePlayer()
  // Right-click or a long press: the album's sheet. Scrolling the row lets a press go.
  const press = useLongPress(() => (openAlbum(album), true))
  async function play() {
    try {
      playSongs((await client.getAlbum(album.id)).song, start)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load album', 'error')
    }
  }
  const text = (title: ReactNode) => (
    <>
      {title}
      <span className={lib.cardSub}><CreditLine of={album} /></span>
      {note && <span className={lib.cardStats}>{note}</span>}
    </>
  )
  return (
    <li className={cx(lib.card, s.card)} data-cover={album.coverArt} {...press}>
      <div className={lib.cardArt}>
        <a href={href('album', album.id)} tabIndex={-1} aria-hidden="true">
          <Cover id={album.coverArt} size={GRID_COVER} eager={eager} />
        </a>
        <button className={cx(lib.cardPlay, s.play)} aria-label={`Play ${album.name}`} tabIndex={-1} data-play onClick={play}>
          <I.Play />
        </button>
      </div>
      <div className={s.text}>
        {text(
          <a className={lib.cardTitle} href={href('album', album.id)} data-rove>
            {album.name}
          </a>,
        )}
        {/* The same text in the album's palette, shown where the hover light is (gridLight.ts). */}
        <div className={lib.cardTextLit} data-lit-text aria-hidden="true">
          {text(<span className={lib.cardTitle}>{album.name}</span>)}
        </div>
      </div>
    </li>
  )
}
