// Home's staff picks: a few albums an admin put up for a while, so a card each with room to say so, not one more
// row of covers. One fills the row, a few share it, more scroll. Without any there is nothing.
import { useMemo } from 'react'
import type { Album } from '../api/subsonic'
import { useApp } from '../AppContext'
import { useLibrary } from '../lib/library'
import { staffPicks, type AlbumPlay } from '../lib/home'
import { picksStore } from '../lib/picks'
import { href } from '../lib/router'
import { rowOf, useMenu } from '../lib/useMenu'
import { usePlayer } from '../player/PlayerContext'
import { Cover, GRID_COVER } from './Cover'
import { CreditLine } from './Credit'
import * as I from './Icons'
import lib from './Library.module.css'
import s from './StaffPicks.module.css'

export function StaffPicks({ plays, now }: { plays: AlbumPlay[]; now: number }) {
  const { client, notify } = useApp()
  const { playSongs } = usePlayer()
  const { albums } = useLibrary()
  const picks = picksStore.use().albums
  const items = useMemo(() => (picks && albums ? staffPicks(picks, plays, new Map(albums.map((a) => [a.id, a])), now) : []), [picks, albums, plays, now])
  const menu = useMenu((el) => {
    const item = items[rowOf(el)]
    return item && { album: item.album }
  })
  async function play(album: Album) {
    try {
      playSongs((await client.getAlbum(album.id)).song)
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load album', 'error')
    }
  }
  if (!items.length) return null
  return (
    <section className={s.picks} aria-labelledby="home-picks">
      <h2 id="home-picks" className="section-title">
        staff picks
      </h2>
      <ul className={s.cards} {...menu}>
        {items.map(({ album, note }, i) => (
          <li key={album.id} data-i={i} className={s.card}>
            <a className={s.link} href={href('album', album.id)}>
              <Cover id={album.coverArt} albumId={album.id} size={GRID_COVER} className={s.art} />
              <span className={s.text}>
                <small className={s.note}>
                  <I.Pin filled /> <span>{note}</span>
                </small>
                <b className={s.name}>{album.name}</b>
                <span className={s.by}>
                  <CreditLine of={album} />
                </span>
              </span>
            </a>
            <button className={s.play} aria-label={`Play ${album.name}`} title="play" onClick={() => void play(album)}>
              <I.Play />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** In a list of albums: this one is a staff pick. */
export const PickMark = () => (
  <span className={lib.keptMark} role="img" aria-label="staff pick" title="staff pick">
    <I.Pin filled />
  </span>
)
