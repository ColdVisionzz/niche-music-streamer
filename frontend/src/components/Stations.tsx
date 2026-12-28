import { useState } from 'react'
import { useApp } from '../AppContext'
import { plural } from '../lib/format'
import { loadSongs } from '../lib/songs'
import type { SceneHere, Taste } from '../lib/taste'
import { startScene, stopRadio, useRadio } from './Radio'
import * as I from './Icons'
import strip from './AlbumStrip.module.css'
import s from './Stations.module.css'

/** Shown before "all": two or three lines of them, on a phone a few more. */
const first = () => (matchMedia('(max-width: 600px)').matches ? 8 : 14)

const who = ({ artists, songs }: SceneHere) => `${artists.slice(0, 4).map((a) => a.name).join(', ')}${artists.length > 4 ? ` and ${artists.length - 4} more` : ''} · ${plural(songs, 'song')}`

/** A radio per scene the library has enough of (lib/scenes.ts), the ones you play most first. */
export function Stations({ taste }: { taste: Taste }) {
  const { client } = useApp()
  const on = useRadio()?.seed.scene
  const [all, setAll] = useState(false)
  const [few] = useState(first)
  if (!taste.scenes.length) return null
  const shown = all ? taste.scenes : taste.scenes.slice(0, few)
  // Every song is a big download: only once somebody is about to play one.
  const warm = () => void loadSongs(client).catch(() => {}) // the station says what went wrong
  return (
    <section className={strip.row} aria-labelledby="home-stations" onPointerEnter={warm} onFocus={warm}>
      <h2 id="home-stations" className="section-title">
        radio by scene <span className={strip.how}>by who is in it, not by the tags</span>
      </h2>
      <ul className={s.stations}>
        {shown.map((x) => (
          <li key={x.name}>
            <button className="chip" title={who(x)} aria-label={`${x.name} radio`} aria-pressed={on === x.name} onClick={() => (on === x.name ? stopRadio() : startScene(x.name))}>
              <I.Radio /> {x.name}
            </button>
          </li>
        ))}
        {taste.scenes.length > few && (
          <li>
            <button className="link-button" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'fewer' : `all ${taste.scenes.length}`}
            </button>
          </li>
        )}
      </ul>
    </section>
  )
}
