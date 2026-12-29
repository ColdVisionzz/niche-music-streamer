import { Fragment, useEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useBackCloses } from '../lib/router'
import { showModal } from '../lib/modal'
import { usePlayer } from '../player/PlayerContext'
import { cx } from '../lib/format'
import { PALETTES, paletteState, setPalette, subscribePalette, type PaletteName } from '../lib/theme'
import * as I from './Icons'
import s from './Library.module.css'

// Whether the sheet is open: `?`, the `shortcuts` command and the sidebar button all open it.
let open = false
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function setOpen(next: boolean) {
  open = next
  subscribers.forEach((cb) => cb())
}
export const openShortcuts = () => setOpen(true)
/** Whether the sheet is up: the global shortcuts step aside for it. */
export const shortcutsOpen = () => open

/** The key beside Space that isn't Shift, as this keyboard prints it. */
export const MOD = /mac|iphone|ipad/i.test(navigator.platform) ? 'Cmd' : 'Ctrl'

const KEYS: [keys: string[], action: string][] = [
  [['Space'], 'play / pause'],
  [['←', '→'], 'seek back / forward 10 s'],
  [['Shift', '←', '→'], 'previous / next track'],
  [['↑', '↓'], 'volume up / down'],
  [['Shift', 'L'], 'like / unlike the playing track'],
  [['Shift', 'Y'], 'lyrics, full screen'],
  [['[', ']'], 'loop from here / to here; ] again ends it'],
  [['/'], 'search'],
  [['a–z', '0–9'], 'search, starting with that character'],
  [['>'], 'commands: sleep 30, eq bass, go stats …'],
  [['\\'], 'side panel: queue and lyrics (now playing in a narrow window)'],
  [['?'], 'this sheet'],
  [['Esc'], 'close, or leave a text field'],
]
const SEARCH: typeof KEYS = [
  [['↑', '↓'], 'sections and songs'],
  [['←', '→'], 'along a row'],
  [['Enter'], 'open, play or run'],
  [['Shift', 'Enter'], 'play a song or album next'],
  [[MOD, 'Enter'], 'add it to the queue'],
  [['Tab'], 'complete a command or a filter'],
]
const ELSEWHERE: typeof KEYS = [
  [['Enter'], 'play the album (album page)'],
  [['←', '→', '↑', '↓'], 'across album covers (Tab in)'],
  [['Shift', 'Enter'], 'play that album; Shift F10 menu'],
  [['Space', '↑', '↓'], 'lift and move a queue row by its handle'],
  [['Delete', 'Backspace'], 'remove the focused queue row (undo in the toast)'],
  [['←', '→'], 'cards in wrapped; Space next, Esc leave'],
]

/** ← or → as the font's own ↑, turned: JetBrains Mono's web subsets have ↑ and ↓ but no ← or →. */
export const Arrow = ({ to }: { to: 'left' | 'right' }) => (
  <span className={s.turned} style={{ rotate: to === 'left' ? '-90deg' : '90deg' }} role="img" aria-label={`${to} arrow`}>
    ↑
  </span>
)

/** A keycap; ← and → drawn as turned arrows. */
export const Key = ({ k }: { k: string }) => <kbd>{k === '←' ? <Arrow to="left" /> : k === '→' ? <Arrow to="right" /> : k}</kbd>

/**
 * The shortcut sheet, and its keyboard button for the sidebar's account row. The dialog
 * renders into the body: the sidebar is hidden on phones, and so would be anything inside it.
 */
export function Shortcuts() {
  const isOpen = useSyncExternalStore(subscribe, () => open)
  return (
    <>
      <button className="icon-button" aria-label="keyboard shortcuts" title="shortcuts (?)" aria-keyshortcuts="?" aria-haspopup="dialog" onClick={openShortcuts}>
        <I.Keyboard />
      </button>
      {isOpen && createPortal(<Sheet />, document.body)}
    </>
  )
}

function Sheet() {
  const ref = useRef<HTMLDialogElement>(null)
  const { toggle } = usePlayer()
  useBackCloses(() => ref.current?.close())
  useEffect(() => {
    showModal(ref.current)
    // The dialog itself, not the close button, so Space plays and pauses.
    ref.current?.focus()
  }, [])
  const list = (title: string, keys: typeof KEYS) => (
    <section>
      <h3 className="label">{title}</h3>
      <dl className={s.keys}>
        {keys.map(([k, action]) => (
          <Fragment key={action}>
            <dt>
              {k.map((x) => (
                <Key key={x} k={x} />
              ))}
            </dt>
            <dd>{action}</dd>
          </Fragment>
        ))}
      </dl>
    </section>
  )
  return (
    <dialog
      ref={ref}
      className={cx(s.sheet, s.keysSheet)}
      tabIndex={-1}
      aria-label="Keyboard shortcuts"
      // The global shortcuts step aside for the sheet; Space on the sheet itself still plays / pauses.
      onKeyDown={(e) => e.key === ' ' && e.target === ref.current && (e.preventDefault(), toggle())}
      onClose={() => setOpen(false)}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      <div className={s.sheetBody}>
        <h2 className={s.sheetTitle}>shortcuts</h2>
        <button className={cx('icon-button', s.keysClose)} aria-label="close" title="close (esc)" onClick={() => ref.current?.close()}>
          <I.Close />
        </button>
        {list('anywhere', KEYS)}
        {list('in search', SEARCH)}
        {list('elsewhere', ELSEWHERE)}
        <p className={s.hint}>Keys are ignored while you type in a field.</p>
      </div>
    </dialog>
  )
}

/** The idle palette and whether the playing cover replaces it, on the settings page; also `>theme`. */
export function PalettePicker() {
  const { palette, followCover } = useSyncExternalStore(subscribePalette, paletteState)
  return (
    <section>
      <h3 className="label">theme · when nothing plays</h3>
      <div className={s.segmented} role="group" aria-label="Palette when nothing plays">
        {(Object.keys(PALETTES) as PaletteName[]).map((name) => (
          <button key={name} aria-pressed={palette === name} onClick={() => setPalette({ palette: name })}>
            <i className={s.swatch} style={{ backgroundColor: PALETTES[name].bg, color: PALETTES[name].accent }} aria-hidden="true" />
            {name}
          </button>
        ))}
      </div>
      <div className={cx(s.segmented, s.followCover)} role="group" aria-label="While a track plays">
        <button aria-pressed={followCover} onClick={() => setPalette({ followCover: true })}>
          follow the cover
        </button>
        <button aria-pressed={!followCover} onClick={() => setPalette({ followCover: false })}>
          keep the palette
        </button>
      </div>
    </section>
  )
}
