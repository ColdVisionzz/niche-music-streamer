import { useMemo, useRef } from 'react'
import type { Album, Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { cx } from '../lib/format'
import { useLibrary } from '../lib/library'
import { loadSongs } from '../lib/songs'
import { useTrackPlays } from '../lib/playcounts'
import { discoverySongs, discoveryStation, mixCovers, mixLine, mixSongs, type Mix } from '../lib/mixes'
import { startRadio } from './Radio'
import { BlendCards } from './Blend'
import { Strip } from './AlbumStrip'
import { Cover, GRID_COVER } from './Cover'
import * as I from './Icons'
import lib from './Library.module.css'
import strip from './AlbumStrip.module.css'
import s from './MixCard.module.css'

/**
 * Home's "your mixes" row: a card per mix, each starts a radio seeded by its artists,
 * then discovery, seeded by the unheard albums and the mixes' artists' least played tracks.
 */
export function MixStrip({ mixes, unheard, day }: { mixes: Mix[]; unheard: Album[]; /** dayNumber, so the opening songs are the day's too. */ day: number }) {
  const { albums } = useLibrary()
  const playsOf = useTrackPlays()
  const { client, notify } = useApp()
  // Every song is a big download, so home doesn't load it: pointing at or focusing the row starts it.
  const warm = () => void loadSongs(client).catch(() => {}) // a click says what went wrong
  const covers = useMemo(() => mixes.map((m) => mixCovers(m, albums ?? [])), [mixes, albums])
  async function play(name: string, seedOf: (songs: Song[], playsOf: (s: Song) => number) => Song[], albumIds?: string[], within?: string[]) {
    let songs
    try {
      songs = await loadSongs(client)
    } catch (err) {
      return notify(`couldn't load the songs: ${(err as Error).message}`, 'error')
    }
    if (!songs || !playsOf) return notify('the library is still loading')
    const seed = seedOf(songs, playsOf)
    if (!seed.length) return notify('no songs found for this mix', 'error')
    startRadio({ name, songs: seed, albumIds, within })
  }
  // shown with any mix (their artists' deep cuts) or unheard album; whether there are deep
  // cuts is known once the songs load, on the click, which says so when there are none.
  const artists = mixes.flatMap((m) => m.artists)
  const art = unheard.slice(0, unheard.length < 4 ? 1 : 4)
  // The hover light takes a mix's colour from its collage's first cover.
  const list = useRef<HTMLUListElement>(null)
  const ids = [...mixes.map((m, i) => m.name + covers[i]![0]?.coverArt), art[0]?.coverArt].join()
  // The title and line, and the same in the cover's palette, shown where the hover light is (gridLight.ts).
  const text = (title: string, line: string, why?: string) => (
    <span className={cx(strip.text, s.text)}>
      <span className={cx(lib.cardTitle, s.title)}>{title}</span>
      <span className={cx(lib.cardSub, s.sub)}>{line}</span>
      {why && <span className={lib.cardStats}>{why}</span>}
      <span className={lib.cardTextLit} data-lit-text aria-hidden="true">
        <span className={cx(lib.cardTitle, s.title)}>{title}</span>
        <span className={cx(lib.cardSub, s.sub)}>{line}</span>
        {why && <span className={lib.cardStats}>{why}</span>}
      </span>
    </span>
  )
  return (
    <section className={strip.row} aria-labelledby="home-mixes">
      <Strip
        list={list}
        ids={ids}
        heading={
          <h2 id="home-mixes" className="section-title">
            your mixes <span className={strip.how}>from the styles you've played lately</span>
          </h2>
        }
        onPointerEnter={warm}
        onFocus={warm}
      >
        {mixes.map((mix, i) => (
          <li key={mix.name} className={cx(lib.card, strip.card)} data-cover={covers[i]![0]?.coverArt}>
            <button
              className={s.mix}
              aria-label={`Play ${mix.name}: ${mixLine(mix)}`}
              onClick={() => void play(mix.name, (songs, playsOf) => mixSongs(mix, songs, playsOf, day), mix.albumIds, mix.albumIds)}
            >
              <span className={cx(lib.cardArt, s.collage)} data-one={covers[i]!.length < 4 || undefined} data-lit-art>
                {covers[i]!.slice(0, covers[i]!.length < 4 ? 1 : 4).map((a) => (
                  <Cover key={a.id} id={a.coverArt} size={GRID_COVER} eager />
                ))}
                <span className={cx(lib.cardPlay, s.play)} aria-hidden="true">
                  <I.Play />
                </span>
              </span>
              {text(mix.name, mixLine(mix), mix.why)}
            </button>
          </li>
        ))}
        <BlendCards />
        <li className={cx(lib.card, strip.card)} data-cover={art[0]?.coverArt}>
          <button
            className={s.mix}
            aria-label="Play discovery: unheard albums and deep cuts"
            onClick={() => void play(discoveryStation(day), (songs, playsOf) => discoverySongs(unheard, artists, songs, playsOf, day))}
          >
            <span className={cx(lib.cardArt, s.collage)} data-one={art.length < 4 || undefined} data-lit-art>
              {art.map((a) => (
                <Cover key={a.id} id={a.coverArt} size={GRID_COVER} eager />
              ))}
              <span className={s.unknown} aria-hidden="true">
                ?
              </span>
              <span className={cx(lib.cardPlay, s.play)} aria-hidden="true">
                <I.Play />
              </span>
            </span>
            {text('discovery', 'unheard albums and deep cuts')}
          </button>
        </li>
      </Strip>
    </section>
  )
}
