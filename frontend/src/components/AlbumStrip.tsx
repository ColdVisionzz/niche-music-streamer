import { useRef, useState } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { href } from '../lib/router'
import { cx } from '../lib/format'
import { firstUnplayed, type HomeItem } from '../lib/home'
import { themeFromCover, themeVars } from '../lib/theme'
import { useLongPress } from '../lib/useLongPress'
import { useRovingGrid } from '../lib/useRovingGrid'
import { Cover, coverPx, GRID_COVER } from './Cover'
import * as I from './Icons'
import lib from './Library.module.css'
import s from './AlbumStrip.module.css'

/** A labelled row of album cards that scrolls sideways: home's rows and the album page's. */
export function AlbumStrip({ id, label, items, eager = 0 }: { id: string; label: string; items: HomeItem[]; /** Covers loaded at once; the rest when scrolled near (Cover). */ eager?: number }) {
  // Left and right across the row, one Tab stop for it; up and down stay the page's.
  const strip = useRef<HTMLUListElement>(null)
  const rove = useRovingGrid(strip, false, items.map((i) => i.album.id).join())
  return (
    <section className={s.row} aria-labelledby={id}>
      <h2 id={id} className={lib.sectionLabel}>
        {label}
      </h2>
      <ul ref={strip} className={s.strip} {...rove}>
        {items.map((item, i) => (
          <AlbumCard key={item.album.id} item={item} eager={i < eager} />
        ))}
      </ul>
    </section>
  )
}

function AlbumCard({ item: { album, note, played }, eager }: { item: HomeItem; eager: boolean }) {
  const { client, notify, openAlbum } = useApp()
  const { playSongs } = usePlayer()
  // Right-click or a long press: the album's sheet. Scrolling the row lets a press go.
  const press = useLongPress(() => (openAlbum(album), true))
  // The album's own palette, fetched on first hover or focus; CSS shows it while hovered or focused.
  const [vars, setVars] = useState<Record<string, string>>()
  function light() {
    const url = vars || !album.coverArt ? undefined : client.coverArtUrl(album.coverArt, coverPx(GRID_COVER))
    if (url)
      void themeFromCover(url).then(
        (t) => t && setVars(Object.fromEntries(Object.entries(themeVars(t)).map(([k, v]) => [k.replace('--', '--c-'), v]))),
        () => {},
      )
  }
  async function play() {
    try {
      const songs = (await client.getAlbum(album.id)).song
      playSongs(songs, played ? firstUnplayed(songs, played) : 0)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load album', 'error')
    }
  }
  return (
    <li className={cx(lib.card, s.card)} data-lit={vars ? '' : undefined} style={vars} onPointerEnter={light} onFocus={light} {...press}>
      <div className={lib.cardArt}>
        <a href={href('album', album.id)} tabIndex={-1} aria-hidden="true">
          <Cover id={album.coverArt} size={GRID_COVER} eager={eager} />
        </a>
        <button className={lib.cardPlay} aria-label={`Play ${album.name}`} tabIndex={-1} data-play onClick={play}>
          <I.Play />
        </button>
      </div>
      <a className={lib.cardTitle} href={href('album', album.id)} data-rove>
        {album.name}
      </a>
      <span className={lib.cardSub}>{album.artist}</span>
      {note && <span className={lib.cardStats}>{note}</span>}
    </li>
  )
}
