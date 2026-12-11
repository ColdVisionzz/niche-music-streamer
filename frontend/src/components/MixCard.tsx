import { useMemo } from 'react'
import type { Album } from '../api/subsonic'
import { useApp } from '../AppContext'
import { cx } from '../lib/format'
import { useLibrary } from '../lib/library'
import { loadSongs } from '../lib/songs'
import { useTrackPlays } from '../lib/playcounts'
import { mixCovers, mixLine, mixSongs, mixStation, type Mix } from '../lib/mixes'
import { startRadio } from './Radio'
import { Cover, GRID_COVER } from './Cover'
import * as I from './Icons'
import lib from './Library.module.css'
import s from './MixCard.module.css'

/** Home's "your mixes" row: a card per mix, each starts a radio seeded by its artists. */
export function MixStrip({ mixes, day }: { mixes: Mix[]; /** dayNumber, so the opening songs are the day's too. */ day: number }) {
  const { albums } = useLibrary()
  const playsOf = useTrackPlays()
  const { client, notify } = useApp()
  // Every song is a big download, so home doesn't load it: pointing at or focusing the row starts it.
  const warm = () => void loadSongs(client).catch(() => {}) // a click says what went wrong
  const covers = useMemo(() => mixes.map((m) => mixCovers(m, albums ?? [])), [mixes, albums])
  async function play(mix: Mix, art: Album[]) {
    let songs
    try {
      songs = await loadSongs(client)
    } catch (err) {
      return notify(`couldn't load the songs: ${(err as Error).message}`, 'error')
    }
    if (!songs || !playsOf) return notify('the library is still loading')
    const seed = mixSongs(mix, songs, playsOf, day)
    if (!seed.length) return notify('no songs found for this mix', 'error')
    startRadio({ name: mixStation(mix), songs: seed, albumIds: art.map((a) => a.id) })
  }
  return (
    <section className={s.row} aria-labelledby="home-mixes">
      <h2 id="home-mixes" className={lib.sectionLabel}>
        your mixes
      </h2>
      <ul className={s.strip} onPointerEnter={warm} onFocus={warm}>
        {mixes.map((mix, i) => (
          <li key={mix.name} className={cx(lib.card, s.card)}>
            <button className={s.mix} aria-label={`Play ${mix.name}: ${mixLine(mix)}`} onClick={() => void play(mix, covers[i]!)}>
              <span className={cx(lib.cardArt, s.collage)} data-one={covers[i]!.length < 4 || undefined}>
                {covers[i]!.slice(0, covers[i]!.length < 4 ? 1 : 4).map((a) => (
                  <Cover key={a.id} id={a.coverArt} size={GRID_COVER} eager />
                ))}
                <span className={cx(lib.cardPlay, s.play)} aria-hidden="true">
                  <I.Play />
                </span>
              </span>
              <span className={cx(lib.cardTitle, s.title)}>{mix.name}</span>
              <span className={cx(lib.cardSub, s.sub)}>{mixLine(mix)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
