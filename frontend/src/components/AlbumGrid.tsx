import { useEffect, useRef, type FocusEvent, type SyntheticEvent } from 'react'
import type { Album } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { formatPlays, formatRating } from '../lib/format'
import { isRatable, ratingsStore } from '../lib/ratings'
import { useLibrary, warmFirst } from '../lib/library'
import { useAlbumPlays } from '../lib/playcounts'
import { themeFromCover, themeVars } from '../lib/theme'
import { Cover, coverPx, GRID_COVER } from './Cover'
import * as I from './Icons'
import s from './Library.module.css'

// Covers that are on screen right away load eagerly: lazy loading waits for layout of the
// whole grid, which costs a few hundred ms with 500 cards. 24 covers a wide desktop window.
const EAGER = 24

// How long the pointer rests on a card before its cover is sampled, so a sweep across the grid
// doesn't run the palette clustering for every card it crosses.
const DWELL = 60

/**
 * The hover wash: the card under the pointer takes its album's theme, and a soft
 * wash of that album's background grows around it, while the page keeps the now-playing theme.
 * The theme is the one playing the album would apply, from the same cached grid-size cover.
 * Styles are written straight to the DOM: a React render of 500 cards per hover would cost more.
 */
function useWash() {
  const { client } = useApp()
  const wash = useRef<HTMLDivElement>(null)
  // The card under the pointer, and the card that holds the wash (and its theme's tokens).
  const card = useRef<HTMLLIElement | null>(null)
  const washed = useRef<HTMLLIElement | null>(null)
  const timer = useRef<number>(undefined)

  // The old card's text goes back to the page tokens as the wash leaves it, not before.
  // data-washed keeps its token transitions on until that crossfade ends; other cards have
  // none, so they follow a track change in step with the page.
  function unwash() {
    const li = washed.current
    washed.current = null
    if (!li) return
    li.removeAttribute('style')
    setTimeout(() => washed.current !== li && delete li.dataset.washed, 400)
  }

  function hide() {
    clearTimeout(timer.current)
    card.current = null
    unwash()
    if (wash.current) delete wash.current.dataset.on
  }

  function enter(e: SyntheticEvent) {
    // Null in the gaps between cards, which keeps the wash where it is.
    const li = (e.target as Element).closest('li')
    if (!li || li === card.current || !matchMedia('(hover: hover)').matches) return
    clearTimeout(timer.current)
    card.current = li
    const url = li.dataset.cover && client.coverArtUrl(li.dataset.cover, coverPx(GRID_COVER))
    if (!url) return hide()
    timer.current = window.setTimeout(() => {
      themeFromCover(url).then(
        (theme) => {
          const w = wash.current
          // Dropped if the pointer moved on while the cover was sampled.
          if (card.current !== li) return
          if (!theme || !w) return hide()
          unwash()
          washed.current = li
          li.dataset.washed = ''
          for (const [name, value] of Object.entries(themeVars(theme))) li.style.setProperty(name, value)
          w.style.setProperty('--blob', theme.bg)
          w.style.setProperty('--x', `${li.offsetLeft}px`)
          w.style.setProperty('--y', `${li.offsetTop}px`)
          w.style.setProperty('--w', `${li.offsetWidth}px`)
          w.style.setProperty('--h', `${li.offsetHeight}px`)
          if (w.dataset.on === undefined) {
            // Coming back from hidden: jump to the card in its colour, instead of gliding and
            // crossfading from the last one.
            void w.offsetWidth
            w.dataset.on = ''
          }
        },
        () => card.current === li && hide(),
      )
    }, DWELL)
  }

  function leaveFocus(e: FocusEvent) {
    if (!e.currentTarget.contains(e.relatedTarget)) hide()
  }

  useEffect(() => () => clearTimeout(timer.current), [])

  return { wash, handlers: { onPointerOver: enter, onFocus: enter, onPointerLeave: hide, onBlur: leaveFocus } }
}

export function AlbumGrid({ albums, showArtist = true }: { albums: Album[]; showArtist?: boolean }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  const ratings = ratingsStore.use()
  const plays = useAlbumPlays(useLibrary().albums)
  const { wash, handlers } = useWash()
  useEffect(() => warmFirst(albums.flatMap((a) => (a.coverArt ? [a.coverArt] : []))), [albums])

  async function play(album: Album) {
    try {
      playSongs((await client.getAlbum(album.id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load album', 'error')
    }
  }

  return (
    <div className={s.gridWrap} {...handlers}>
      <div ref={wash} className={s.wash} aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
      </div>
      <ul className={s.grid}>
        {albums.map((a, i) => (
          <li key={a.id} className={s.card} data-cover={a.coverArt}>
            <div className={s.cardArt}>
              <a href={href('album', a.id)} tabIndex={-1} aria-hidden="true">
                <Cover id={a.coverArt} size={GRID_COVER} eager={i < EAGER} />
              </a>
              <button className={s.cardPlay} aria-label={`Play ${a.name}`} onClick={() => play(a)}>
                <I.Play />
              </button>
            </div>
            <a className={s.cardTitle} href={href('album', a.id)}>
              {a.name}
            </a>
            <span className={s.cardSub}>
              {showArtist ? a.artist : a.year}
              {showArtist && a.year ? <span className={s.faint}> · {a.year}</span> : null}
            </span>
            {ratings.albums && (
              <span className={s.cardStats}>
                {[isRatable(a) && formatRating(ratings.albums[a.id]?.rating ?? 0), formatPlays(plays?.(a.id))].filter(Boolean).join(' · ')}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
