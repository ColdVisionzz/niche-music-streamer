import { memo, useEffect, useRef, useState } from 'react'
import type { Album } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx, formatPlays } from '../lib/format'
import { useKeptAlbums } from '../lib/offline'
import { useOnline } from '../lib/online'
import { picksStore } from '../lib/picks'
import { isRatable, ratingsStore } from '../lib/ratings'
import { useLibrary, usePeople, warmFirst } from '../lib/library'
import { useAlbumPlays } from '../lib/playcounts'
import { themeFromCover } from '../lib/theme'
import { useLongPress } from '../lib/useLongPress'
import { useRovingGrid } from '../lib/useRovingGrid'
import { Cover, coverPx, GRID_COVER } from './Cover'
import * as I from './Icons'
import { KeptMark } from './Keep'
import { PickMark } from './StaffPicks'
import { attachGridLight } from './gridLight'
import s from './Library.module.css'

// Covers that are on screen right away load eagerly: lazy loading waits for layout of the
// whole grid, which costs a few hundred ms with 500 cards. 24 covers a wide desktop window.
const EAGER = 24
// 500 cards took ~250 ms at 4x CPU to render and lay out in one task. The first FIRST draw at
// once, then CHUNK more in each idle moment; the page grows under the user for a fraction of a second.
const FIRST = 48
const CHUNK = 96
const idle = (cb: () => void) => {
  if (!window.requestIdleCallback) {
    const t = setTimeout(cb, 16) // Safari has no requestIdleCallback
    return () => clearTimeout(t)
  }
  const id = requestIdleCallback(cb, { timeout: 250 })
  return () => cancelIdleCallback(id)
}

/** Kept while its albums are the same: the page around it opens its filters and counts them without drawing 500 cards again. */
export const AlbumGrid = memo(function AlbumGrid({ albums, showArtist = true }: { albums: Album[]; showArtist?: boolean }) {
  const { client, notify, openAlbum } = useApp()
  const { playSongs } = usePlayer()
  const ratings = ratingsStore.use()
  const plays = useAlbumPlays(useLibrary().albums)
  const people = usePeople()
  const picks = picksStore.use().albums
  const kept = useKeptAlbums(albums)
  const online = useOnline()
  const wrap = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLUListElement>(null)
  const behind = useRef<HTMLCanvasElement>(null)
  const over = useRef<HTMLCanvasElement>(null)
  useEffect(() => warmFirst(albums.flatMap((a) => (a.coverArt ? [a.coverArt] : []))), [albums])
  // Re-measured when the albums change, not on every new array of the same ones (ArtistView sorts per render).
  const ids = albums.map((a) => a.id).join()
  // Never shrinks: a new sort or filter of a grid already drawn draws it whole again.
  const [count, setCount] = useState(FIRST)
  useEffect(() => (count < albums.length ? idle(() => setCount((c) => c + CHUNK)) : undefined), [count, albums.length])
  const cards = count < albums.length ? albums.slice(0, count) : albums
  useEffect(() => {
    // The grid-size cover the card shows, so the theme is the one playing the album would apply.
    const themeOf = async (cover: string) => {
      const url = client.coverArtUrl(cover, coverPx(GRID_COVER))
      return url ? themeFromCover(url) : null
    }
    return attachGridLight(wrap.current!, grid.current!, behind.current!, over.current!, themeOf)
  }, [ids, client])

  /** Chosen, and all of it here. */
  const isHere = (a: Album) => !!kept.get(a.id)?.chosen && kept.get(a.id)!.all
  const sub = (a: Album) => (
    <span className={s.cardSub}>
      {picks?.[a.id] && <PickMark />}
      {isHere(a) && <KeptMark />}
      {showArtist ? people.line(a) : a.year}
      {showArtist && a.year ? <span className={s.faint}> · {a.year}</span> : null}
    </span>
  )
  // Quiet: the rating only once rated, then the plays.
  const stats = (a: Album) => {
    const rating = isRatable(a) ? (ratings.albums?.[a.id]?.rating ?? 0) : 0
    const text = [rating > 0 && `★ ${rating}`, formatPlays(plays?.(a.id))].filter(Boolean).join(' · ')
    return text ? <span className={s.cardStats}>{text}</span> : null
  }

  // Right-click or a long press on any card: the album's sheet. One set of handlers for the grid.
  const press = useLongPress((el) => {
    const id = el.closest<HTMLElement>('li[data-id]')?.dataset.id
    const album = albums.find((a) => a.id === id)
    if (album) openAlbum(album)
    return !!album
  })
  // Arrows, Home/End, Shift+Enter and the context key across the cards.
  const rove = useRovingGrid(grid, true, cards.length < albums.length ? ids + cards.length : ids)

  async function play(album: Album) {
    try {
      playSongs((await client.getAlbum(album.id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load album', 'error')
    }
  }

  return (
    <div ref={wrap} className={s.gridWrap}>
      <canvas ref={behind} className={s.lightBehind} aria-hidden="true" />
      <canvas ref={over} className={s.lightOver} aria-hidden="true" />
      <ul ref={grid} className={s.grid} {...press} {...rove}>
        {cards.map((a, i) => (
          <li key={a.id} className={cx(s.card, !online && !kept.get(a.id)?.some && s.away)} data-id={a.id} data-cover={a.coverArt}>
            <div className={s.cardArt}>
              <a href={href('album', a.id)} tabIndex={-1} aria-hidden="true">
                <Cover id={a.coverArt} size={GRID_COVER} eager={i < EAGER} />
              </a>
              <button className={s.cardPlay} aria-label={`Play ${a.name}`} tabIndex={-1} data-play onClick={() => play(a)}>
                <I.Play />
              </button>
            </div>
            <div className={s.cardText}>
              <a className={s.cardTitle} href={href('album', a.id)} data-rove>
                {a.name}
              </a>
              {sub(a)}
              {stats(a)}
              {/* The same text in the album's palette, shown where the hover light is (gridLight.ts).
                  Inside the text it copies: a card shorter than its row has room under it. */}
              <div className={s.cardTextLit} data-lit-text aria-hidden="true">
                <span className={s.cardTitle}>{a.name}</span>
                {sub(a)}
                {stats(a)}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
})
