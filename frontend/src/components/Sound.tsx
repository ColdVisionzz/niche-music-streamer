// The sound sheet: the equalizer (lib/eq.ts, run by player/analyser.ts), a headphone profile and even
// loudness (player/loudness.ts). The player bar's faders, the phone's "more" and `>equalizer` open it.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { connectAudio, desktop, getAnalyser } from '../player/analyser'
import { gainDb, setEven, useEven } from '../player/loudness'
import { BANDS, curve, filtersOf, headroom, parseProfile, PRESETS, presetOf, RANGE, setEq, useEq } from '../lib/eq'
import { commands } from '../lib/commands'
import { useBackCloses } from '../lib/router'
import { showModal } from '../lib/modal'
import { levels } from '../lib/spectrum'
import { cx, plural } from '../lib/format'
import { fit } from './Visualizer'
import * as I from './Icons'
import lib from './Library.module.css'
import s from './Sound.module.css'

let open = false
const subscribers = new Set<() => void>()
const subscribe = (cb: () => void) => (subscribers.add(cb), () => void subscribers.delete(cb))
function setOpen(next: boolean) {
  open = next
  subscribers.forEach((cb) => cb())
}
export const openSound = () => setOpen(true)

/** Turning it on from a click routes the audio through the filters, on a phone too. */
function apply(change: Parameters<typeof setEq>[0]) {
  setEq(change)
  if (change.on) connectAudio()
}

commands.push(
  {
    id: 'equalizer',
    title: 'equalizer',
    keywords: ['equaliser', 'sound', 'headphones', 'loudness'],
    // Once the search overlay's Back entry is gone, as for the shortcut sheet.
    run: () => addEventListener('popstate', openSound, { once: true }),
  },
  {
    id: 'eq',
    title: 'eq',
    args: `<${Object.keys(PRESETS).join('|')}|off>`,
    keywords: ['bass', 'treble'],
    run: (_, arg) => {
      const a = arg.trim().toLowerCase()
      if (a === 'off' || a === 'on') return apply({ on: a === 'on' })
      if (!Object.hasOwn(PRESETS, a)) return `eq takes ${Object.keys(PRESETS).join(', ')}, on or off`
      apply({ on: true, bands: PRESETS[a]! })
    },
  },
  { id: 'headroom-on', title: 'turn down for boosts on', keywords: ['equalizer', 'eq', 'headroom', 'preamp', 'clipping', 'volume'], run: () => setEq({ headroom: true }) },
  { id: 'headroom-off', title: 'turn down for boosts off', keywords: ['equalizer', 'eq', 'headroom', 'preamp', 'clipping', 'volume'], run: () => setEq({ headroom: false }) },
  { id: 'loudness-on', title: 'even loudness on', keywords: ['replaygain', 'normalise', 'normalize', 'volume'], run: () => setEven(true) },
  { id: 'loudness-off', title: 'even loudness off', keywords: ['replaygain', 'normalise', 'normalize', 'volume'], run: () => setEven(false) },
)

/** The faders in the player bar: lit while the equalizer is on. */
export function SoundButton({ className }: { className?: string }) {
  const { on } = useEq()
  return (
    <button className={cx('icon-button', on && 'is-on', className)} aria-label={`Sound: equalizer ${on ? 'on' : 'off'}`} title="equalizer" aria-haspopup="dialog" onClick={openSound}>
      <I.Faders />
    </button>
  )
}

/** Always mounted in the shell; the sheet renders into the body while it's open. */
export function Sound() {
  const isOpen = useSyncExternalStore(subscribe, () => open)
  return isOpen && createPortal(<Sheet />, document.body)
}

const hz = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f))
const db = (g: number) => `${g > 0 ? '+' : g < 0 ? '−' : ''}${Math.abs(g).toFixed(1).replace(/\.0$/, '')}`

function Sheet() {
  const ref = useRef<HTMLDialogElement>(null)
  const eq = useEq()
  const { toggle } = usePlayer()
  useBackCloses(() => ref.current?.close())
  useEffect(() => {
    showModal(ref.current)
    // The dialog itself, not its first button, so Space plays and pauses.
    ref.current?.focus()
  }, [])
  const preset = presetOf(eq.bands)
  return (
    <dialog
      ref={ref}
      className={cx(lib.sheet, s.sheet)}
      tabIndex={-1}
      aria-label="Sound"
      onKeyDown={(e) => e.key === ' ' && e.target === ref.current && (e.preventDefault(), toggle())}
      onClose={() => setOpen(false)}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      <div className={s.body}>
        <header className={s.head}>
          <h2 className={s.title}>equalizer</h2>
          <div className={lib.segmented} role="group" aria-label="Equalizer">
            {[true, false].map((on) => (
              <button key={String(on)} aria-pressed={eq.on === on} onClick={() => apply({ on })}>
                {on ? 'on' : 'off'}
              </button>
            ))}
          </div>
          <button className={cx('icon-button', s.close)} aria-label="close" title="close (esc)" onClick={() => ref.current?.close()}>
            <I.Close />
          </button>
        </header>

        <Bands />
        {(!eq.on || !desktop()) && (
          <p className={s.note}>
            {!eq.on && 'off: the music plays exactly as it is in the file.'}
            {!desktop() && `${eq.on ? '' : ' '}on a phone, music may stop when the screen locks while this is on; turn it off and reload to undo that.`}
          </p>
        )}
        <div className={s.presets} role="group" aria-label="Presets">
          {Object.entries(PRESETS).map(([name, bands]) => (
            <button key={name} className="chip" aria-pressed={preset === name} onClick={() => apply({ on: true, bands })}>
              {name}
            </button>
          ))}
        </div>
        <Level />
        <Headphones />
        <Loudness />
      </div>
    </dialog>
  )
}

// The graph runs half an octave past the first and last band, so each band sits mid-column.
const N = 121
const LOW = BANDS[0] / Math.SQRT2
const HIGH = LOW * 2 ** BANDS.length
const FREQS = Array.from({ length: N }, (_, i) => LOW * (HIGH / LOW) ** (i / (N - 1)))

/** Ten faders over the curve they make together, with the music's own spectrum moving behind it. */
function Bands() {
  const eq = useEq()
  const y = (g: number) => 50 - (Math.max(-RANGE - 2, Math.min(RANGE + 2, g)) / RANGE) * 50
  const line = curve(filtersOf(eq), FREQS).map((g, i) => `${((i / (N - 1)) * 100).toFixed(2)},${y(g).toFixed(2)}`)
  return (
    <div className={s.bands} data-off={!eq.on || undefined}>
      <div className={s.plot}>
        <Spectrum />
        <svg className={s.curve} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[12, 6, 0, -6, -12].map((g) => (
            <line key={g} x1="0" x2="100" y1={y(g)} y2={y(g)} data-zero={g === 0 || undefined} />
          ))}
          <polygon points={`0,50 ${line.join(' ')} 100,50`} />
          <polyline points={line.join(' ')} />
        </svg>
        <div className={s.faders}>
          {BANDS.map((f, i) => (
            <input
              key={f}
              type="range"
              className={s.fader}
              min={-RANGE}
              max={RANGE}
              step={0.5}
              value={eq.bands[i]}
              aria-label={`${hz(f)}${f >= 1000 ? 'ilohertz' : ' hertz'}`}
              aria-orientation="vertical"
              aria-valuetext={`${eq.bands[i]} decibels`}
              title="double-click for 0"
              onDoubleClick={() => setEq({ bands: eq.bands.map((g, j) => (j === i ? 0 : g)) })}
              onChange={(e) => {
                const to = Number(e.target.value)
                apply({ on: true, bands: eq.bands.map((g, j) => (j === i ? to : g)) })
              }}
            />
          ))}
        </div>
      </div>
      <ol className={s.scale} aria-hidden="true">
        {BANDS.map((f, i) => (
          <li key={f}>
            <span>{hz(f)}</span>
            <span className={s.gain}>{db(eq.bands[i]!)}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** What is playing, after the equalizer, in columns that line up with the faders. Still under reduced motion. */
function Spectrum() {
  const ref = useRef<HTMLCanvasElement>(null)
  const { playing } = usePlayer()
  const { on } = useEq() // on a phone, turning it on is what makes the analyser
  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext('2d')
    const analyser = getAnalyser()
    if (!canvas || !g || !analyser || !playing || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const bins = new Uint8Array(analyser.frequencyBinCount)
    let raf = 0
    let last = 0
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw)
      if (t - last < 33) return
      last = t
      const { w, h } = fit(canvas, g)
      g.clearRect(0, 0, w, h)
      g.fillStyle = getComputedStyle(canvas).color
      analyser.getByteFrequencyData(bins)
      const cols = BANDS.length * 6
      levels(bins, cols, analyser.context.sampleRate, LOW, HIGH).forEach((v, i) => {
        const x = Math.round((i * w) / cols)
        const top = Math.round((v * h) / 6) * 6 // whole cells, like the spectrum on Now Playing
        for (let y = 0; y < top; y += 6) g.fillRect(x + 1, h - y - 4, Math.round(((i + 1) * w) / cols) - x - 2, 4)
      })
    }
    raf = requestAnimationFrame(draw)
    return () => (cancelAnimationFrame(raf), g.clearRect(0, 0, canvas.width, canvas.height))
  }, [playing, on])
  return <canvas ref={ref} className={s.spectrum} aria-hidden="true" />
}

/** Whether the music comes down to make room for what the curve lifts. */
function Level() {
  const eq = useEq()
  const lift = -headroom(filtersOf(eq))
  const by = `${lift.toFixed(1)} dB`
  return (
    <section className={s.section} aria-labelledby="sound-level">
      <div className={s.row}>
        <h3 id="sound-level">turn down for boosts</h3>
        <div className={lib.segmented} role="group" aria-labelledby="sound-level">
          {[true, false].map((x) => (
            <button key={String(x)} aria-pressed={eq.headroom === x} onClick={() => setEq({ headroom: x })}>
              {x ? 'on' : 'off'}
            </button>
          ))}
        </div>
      </div>
      <p className={s.note}>
        {!eq.on
          ? 'makes room for what the equalizer lifts, so it never clips. off keeps the volume where it is.'
          : lift < 0.05
            ? 'nothing is boosted past where it was, so the volume stays either way.'
            : eq.headroom
              ? `the music plays ${by} quieter, so the boosts never clip.`
              : `the volume stays where it is. boosts reach ${by}, so loud songs may distort; turn the volume down if they do.`}
      </p>
    </section>
  )
}

/** A measured correction for one pair of headphones, on top of the faders. */
function Headphones() {
  const { profile } = useEq()
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [problem, setProblem] = useState('')
  function use(from: string, called: string) {
    const p = parseProfile(from, called)
    if (typeof p === 'string') return setProblem(p)
    apply({ on: true, profile: p })
    setAdding(false)
    ;[setText, setName, setProblem].forEach((set) => set(''))
  }
  return (
    <section className={s.section} aria-labelledby="sound-phones">
      <div className={s.row}>
        <h3 id="sound-phones">headphones</h3>
        {profile ? (
          <>
            <span className={s.value}>
              {profile.name} <span className={s.quiet}>· {plural(profile.filters.length, 'filter')}</span>
            </span>
            <button className="btn" onClick={() => setEq({ profile: undefined })}>
              remove
            </button>
          </>
        ) : (
          !adding && (
            <button className="btn" onClick={() => setAdding(true)}>
              <I.Plus /> add a profile
            </button>
          )
        )}
      </div>
      {!profile && !adding && <p className={s.note}>evens out your headphones' own sound, from a measurement of that model.</p>}
      {!profile && adding && (
        <form
          className={s.form}
          onSubmit={(e) => {
            e.preventDefault()
            use(text, name)
          }}
        >
          <p className={s.note}>
            find your model on{' '}
            <a href="https://autoeq.app" target="_blank" rel="noopener noreferrer">
              autoeq.app ↗
            </a>
            , pick “EqualizerAPO ParametricEq”, and open the file or paste its text here.
          </p>
          <label>
            <span className="label">name</span>
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="my headphones" autoComplete="off" />
          </label>
          <label>
            <span className="label">filters</span>
            <textarea rows={4} value={text} spellCheck={false} onChange={(e) => (setText(e.target.value), setProblem(''))} placeholder={'Preamp: -6.2 dB\nFilter 1: ON LSC Fc 105 Hz Gain 5.5 dB Q 0.70\n…'} />
          </label>
          {problem && (
            <p className={s.problem} role="alert">
              {problem}
            </p>
          )}
          <div className={s.actions}>
            <button className="btn btn-primary" disabled={!text.trim()}>
              use it
            </button>
            <label className="btn">
              <I.Upload /> open a file
              <input
                type="file"
                accept=".txt,text/plain"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  // "Sennheiser HD 600 ParametricEq.txt" names itself.
                  if (file) void file.text().then((t) => (setText(t), use(t, name || file.name.replace(/\.txt$/i, '').replace(/[ _-]*parametric[ _-]*eq$/i, ''))))
                }}
              />
            </label>
            <button type="button" className="btn" onClick={() => (setAdding(false), setProblem(''))}>
              cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}

/** Even loudness, on or off: here and on the settings page. */
export function Loudness() {
  const on = useEven()
  const { current, queue, index } = usePlayer()
  const { notify } = useApp()
  const g = gainDb(current, queue[index - 1], queue[index + 1])
  return (
    <section className={s.section} aria-labelledby="sound-loud">
      <div className={s.row}>
        <h3 id="sound-loud">even loudness</h3>
        <div className={lib.segmented} role="group" aria-labelledby="sound-loud">
          {[true, false].map((x) => (
            <button
              key={String(x)}
              aria-pressed={on === x}
              onClick={() => {
                setEven(x)
                if (x && current && g === null) notify('this track has no loudness tags, so it plays as it is')
              }}
            >
              {x ? 'on' : 'off'}
            </button>
          ))}
        </div>
      </div>
      <p className={s.note}>
        loud and quiet records at one level, and an album keeps its own ups and downs.
        {current && (g === null ? ' this track has no loudness tags (replaygain).' : on ? ` this track: ${db(g)} dB.` : ` this track would play at ${db(g)} dB.`)}
      </p>
    </section>
  )
}
