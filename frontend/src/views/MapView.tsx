import { Fragment, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from 'react'
import { useApp } from '../AppContext'
import { Cover } from '../components/Cover'
import * as I from '../components/Icons'
import { startJourney } from '../components/Journey'
import { startRadio, startScene } from '../components/Radio'
import { Status } from '../components/Status'
import lib from '../components/Library.module.css'
import { artistPlays } from '../lib/artists'
import { atlas, closest, neighbours, somewhereNew, sway, towards, upright, type Atlas, type Link, type MapArtist, type Place, type Tie } from '../lib/atlas'
import { formatPlays } from '../lib/format'
import { fuzzy } from '../lib/fuzzy'
import { resolvePlays } from '../lib/home'
import { useArtistIndex, useLibrary, usePeople, type LibraryArtist } from '../lib/library'
import { useNowPlaying } from '../lib/nowPlaying'
import { countsFor } from '../lib/playcounts'
import { keyOf } from '../lib/people'
import { artistKey } from '../lib/radio'
import { href, setQuery, useQuery } from '../lib/router'
import { usePlayHistory } from '../lib/scrobbles'
import { loadSongs, useAllSongs } from '../lib/songs'
import { starterQueue } from '../lib/starter'
import type { Scrobble } from '../lib/stats'
import { tasteFor, type Taste } from '../lib/taste'
import type { Album, Song } from '../api/subsonic'
import { usePlayer } from '../player/PlayerContext'
import s from './Map.module.css'

interface Camera {
  x: number
  y: number
  /** Pixels per unit of the map. */
  z: number
}
const FLY = 450
/** Pixels per unit when somebody is flown to: enough for the names, and those linked to them still in sight. */
const CLOSE = 36
const MAX_Z = 160

const TALL = '(max-width: 860px) and (orientation: portrait)'
const subscribeTall = (cb: () => void) => {
  const m = matchMedia(TALL)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}

/** Fewer plays than this from before the week are too few to go by: then it takes all there are. */
const ENOUGH = 200
/** The plays up to this week's Monday: a map that moved with every song would be no map. */
function untilMonday(rows: Scrobble[] | undefined, now = new Date()): Scrobble[] | undefined {
  if (!rows) return
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)).getTime() / 1000
  const old = rows.filter((r) => r.uts < monday)
  return old.length < ENOUGH ? rows : old
}
interface Made {
  albums: Album[]
  songs?: Song[]
  /** Which plays: how many, and the newest. */
  upTo: string
  map: Atlas
  taste: Taste
}
let made: Made | undefined
/** Laid out once and kept: coming back to the map is at once. */
function mapFor(albums: Album[], artists: Iterable<LibraryArtist>, songs: Song[] | undefined, rows: Scrobble[] | undefined): Made {
  const old = untilMonday(rows)
  const upTo = `${old?.length} ${old?.[0]?.uts}`
  if (made?.albums !== albums || made.songs !== songs || made.upTo !== upTo) {
    const taste = tasteFor(albums, songs, old)
    made = { albums, songs, upTo, taste, map: atlas(artists, taste) }
  }
  return made
}

/** The library as a graph: who makes music with whom and whom you play together, the heard ones lit. */
export function MapView() {
  const { index, error, retry } = useArtistIndex()
  const library = useLibrary().albums
  const history = usePlayHistory()
  const rows = useDeferredValue(history.rows)
  const { songs, error: failed } = useAllSongs()
  // From the history and the songs the page opened with, or the map would shift under the pointer.
  const [first, setFirst] = useState<{ rows?: Scrobble[]; songs?: Song[] }>()
  if (!first && (rows || history.error) && (songs || failed)) setFirst({ rows, songs })
  const known = useMemo(() => (index && library && first ? mapFor(library, index.values(), first.songs, first.rows) : undefined), [index, library, first])
  const wide = known?.map
  const tall = useSyncExternalStore(subscribeTall, () => matchMedia(TALL).matches)
  const map = useMemo(() => (wide && tall ? upright(wide) : wide), [wide, tall])
  const plays = useMemo(() => {
    const out = new Map<string, number>()
    if (!index || !library || !rows || !wide) return out
    const at = new Map(wide.artists.map((a) => [keyOf(a.name), a.id]))
    // Somebody the tags spell two ways is one on the map, with the plays of both.
    for (const [id, p] of artistPlays(index.values(), resolvePlays(rows, countsFor(rows, library).ids), Date.now() / 1000)) {
      const on = at.get(keyOf(index.get(id)!.name))
      if (on) out.set(on, (out.get(on) ?? 0) + p.plays)
    }
    return out
  }, [index, library, rows, wide])

  return (
    <section className={s.page}>
      <header className={lib.pageHead}>
        <div>
          <h1 className={lib.pageTitle}>map</h1>
          <p className={lib.pageSub}>{map ? `${map.artists.length.toLocaleString()} artists by who they make music with and how you play them · ${plays.size.toLocaleString()} heard` : '\u00a0'}</p>
        </div>
      </header>
      {map?.artists.length ? <Chart key={String(tall)} map={map} taste={known!.taste} plays={plays} /> : <Status error={index ? undefined : error} loading={!map && !error} onRetry={retry} empty={map ? 'nobody on the map yet.' : undefined} />}
    </section>
  )
}

/** How each kind of tie is drawn: its colour, how strong, and how wide. */
const LINES: Record<Tie, [color: '--accent' | '--muted' | '--faint', alpha: number, width: number]> = { songs: ['--accent', 0.5, 1.4], plays: ['--muted', 0.4, 1], style: ['--faint', 0.4, 1] }
const TIES: Record<Tie, string> = { songs: 'on songs with', plays: 'you play them with', style: 'same scene as' }

function Chart({ map, taste, plays }: { map: Atlas; taste: Taste; plays: Map<string, number> }) {
  const { client, notify } = useApp()
  const { current } = usePlayer()
  const { index } = useArtistIndex()
  const others = useNowPlaying()
  const params = useQuery()
  const chosenId = params.get('at')
  const canvas = useRef<HTMLCanvasElement>(null)
  const byId = useMemo(() => new Map(map.artists.map((a) => [a.id, a])), [map])
  const byName = useMemo(() => new Map(map.artists.map((a) => [artistKey(a.name), a])), [map])
  // By any of their ids: the map has one of somebody the server has twice.
  const chosen = chosenId ? (byId.get(chosenId) ?? byName.get(artistKey(index?.get(chosenId)?.name ?? ''))) : undefined
  const placeIn = useMemo(() => new Map(map.artists.map((a, i) => [a, i])), [map])
  const near = useMemo(() => neighbours(map), [map])
  /** How far each one is from its place while somebody is pulled about, and how fast on the way. */
  const pull = useMemo(() => ({ d: map.artists.map(() => ({ x: 0, y: 0 })), v: map.artists.map(() => ({ x: 0, y: 0 })), held: undefined as number | undefined, frame: undefined as number | undefined }), [map])
  const people = usePeople()
  /** Where a song is: with its album's artist, else with the first of its own who is here. */
  const placeOf = useCallback(
    (song: Song) =>
      byName.get(artistKey(song.displayAlbumArtist ?? song.artist)) ??
      people
        .ofSong(song)
        .map((p) => byId.get(p.id))
        .find(Boolean),
    [byId, byName, people],
  )
  const playing = current ? ((current.artistId && byId.get(current.artistId)) || placeOf(current)) : undefined
  const [hover, setHover] = useState<MapArtist>()
  const [find, setFind] = useState('')
  const [busy, setBusy] = useState(false)
  // The played most first: they get their names first.
  /** Who is linked to the one pointed at, or else the chosen one: they stay lit, the rest steps back. */
  const focus = hover ?? chosen
  const lit = useMemo(() => {
    const i = focus && placeIn.get(focus)
    return i === undefined ? undefined : new Set([i, ...near[i]!.map((l) => (l.a === i ? l.b : l.a))])
  }, [focus, placeIn, near])
  const order = useMemo(() => [...map.artists].sort((a, b) => (plays.get(b.id) ?? 0) - (plays.get(a.id) ?? 0) || b.albums - a.albums || (a.name < b.name ? -1 : 1)), [map, plays])
  const most = Math.max(1, plays.get(order[0]!.id) ?? 0)
  /** Who else is where. */
  const guests = useMemo(() => {
    const out = new Map<string, string[]>()
    for (const o of others) {
      const a = placeOf(o)
      if (a) out.set(a.id, [...(out.get(a.id) ?? []), o.username])
    }
    return out
  }, [others, placeOf])

  const cam = useRef<Camera>(undefined)
  const flight = useRef<number>(undefined)
  const least = useCallback(() => {
    const el = canvas.current!
    // Room at the sides for the outermost names.
    return Math.min((el.clientWidth - 60) / (2 * map.width), (el.clientHeight - 48) / (2 * map.height), CLOSE)
  }, [map])

  const draw = useCallback(() => {
    const el = canvas.current
    const g = el?.getContext('2d')
    if (!el || !g || !el.clientWidth) return
    const [w, h] = [el.clientWidth, el.clientHeight]
    const dpr = Math.min(3, devicePixelRatio || 1)
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
      el.width = Math.round(w * dpr)
      el.height = Math.round(h * dpr)
    }
    const c = (cam.current ??= { x: 0, y: 0, z: least() })
    const css = getComputedStyle(el)
    const color = (name: string) => css.getPropertyValue(name).trim()
    const [text, muted, faint, accent, bg] = ['--text', '--muted', '--faint', '--accent', '--bg'].map(color) as [string, string, string, string, string]
    const font = css.fontFamily
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, h)
    const X = (x: number) => (x - c.x) * c.z + w / 2
    const Y = (y: number) => (y - c.y) * c.z + h / 2
    /** Where everybody is right now, on the screen. */
    const spots = map.artists.map((a, i): [number, number] => [X(a.x + pull.d[i]!.x), Y(a.y + pull.d[i]!.y)])
    const spot = (a: MapArtist) => spots[placeIn.get(a)!]!
    // Pointing at somebody asks who is theirs; a chosen one leaves the rest to go on with.
    const back = !lit ? 1 : hover ? 0.18 : 0.5

    // Graph paper.
    const step = 4 * c.z < 28 ? 8 : 4
    g.fillStyle = faint
    g.globalAlpha = 0.28
    for (let x = Math.floor((c.x - w / 2 / c.z) / step) * step; X(x) < w; x += step) for (let y = Math.floor((c.y - h / 2 / c.z) / step) * step; Y(y) < h; y += step) g.fillRect(X(x), Y(y), 1, 1)
    g.globalAlpha = 1

    /** Readable over dots. */
    const outlined = (words: string, x: number, y: number, fill: string, width = 4) => {
      g.strokeStyle = bg
      g.lineWidth = width
      g.lineJoin = 'round'
      g.strokeText(words, x, y)
      g.fillStyle = fill
      g.fillText(words, x, y)
    }
    const over: Array<() => void> = []
    const boxes: Array<[number, number, number, number]> = []
    const free = (x: number, y: number, bw: number, bh: number) => boxes.every(([bx, by, b, c]) => x + bw < bx || bx + b < x || y + bh < by || by + c < y)
    // The places, the big ones first.
    g.textBaseline = 'middle'
    g.textAlign = 'center'
    const close = c.z > 40
    /** The top of a scene on the screen: its highest artist, strays left out. */
    const topOf = (p: Place) => map.artists.reduce((top, a, i) => (a.scenes[0] === p.name && Math.hypot(a.x - p.x, a.y - p.y) < 2 + 1.4 * Math.sqrt(p.size) ? Math.min(top, spots[i]![1]) : top), Y(p.y))
    for (const p of [...map.places].sort((a, b) => b.size - a.size)) {
      const size = Math.min(close ? 26 : 22, 12 + Math.sqrt(p.size) * 1.6) * (w < 600 ? 0.75 : 1)
      g.font = `700 ${size}px ${font}`
      const label = `# ${p.name}`
      const tw = g.measureText(label).width
      if (X(p.x) < -200 || Y(p.y) < -40 || X(p.x) > w + 200 || Y(p.y) > h + 40) continue
      // Over its artists rather than on them, and not cut off at the side while it is in sight; close by, among them.
      const y = close ? Y(p.y) : Math.max(size, topOf(p) - size)
      const x = close || X(p.x) < 0 || X(p.x) > w ? X(p.x) : Math.min(w - tw / 2 - (y < 150 ? 56 : 8), Math.max(tw / 2 + 8, X(p.x))) // clear of the zoom buttons
      if (!free(x - tw / 2 - 6, y - size / 2 - 4, tw + 12, size + 8)) continue
      boxes.push([x - tw / 2 - 6, y - size / 2 - 4, tw + 12, size + 8])
      const write = () => {
        g.font = `700 ${size}px ${font}`
        g.textAlign = 'center'
        outlined(label, x, y, close ? muted : text, size / 3)
      }
      // Close by, the names matter more than the place they are in: behind the dots, and faint.
      if (close) {
        g.globalAlpha = 0.4
        write()
        g.globalAlpha = 1
      } else over.push(() => ((g.globalAlpha = hover ? 0.35 : 1), write(), (g.globalAlpha = 1)))
    }
    if (close) boxes.length = 0

    // The links, the faint ones under the strong, and those of the one in question over all.
    const stroke = (l: Link, on: boolean) => {
      const [p, q] = [spots[l.a]!, spots[l.b]!]
      if (Math.max(p[0], q[0]) < 0 || Math.max(p[1], q[1]) < 0 || Math.min(p[0], q[0]) > w || Math.min(p[1], q[1]) > h) return
      const [tone, alpha, width] = LINES[l.tie]
      g.strokeStyle = on ? accent : tone === '--accent' ? accent : tone === '--muted' ? muted : faint
      g.globalAlpha = on ? 0.9 : alpha * back
      g.lineWidth = width * (on ? 1.3 : 1)
      g.beginPath()
      g.moveTo(...p)
      g.lineTo(...q)
      g.stroke()
    }
    const mine = focus && placeIn.get(focus)
    const theirs = (l: Link) => l.a === mine || l.b === mine
    for (const tie of ['style', 'plays', 'songs'] as const) for (const l of map.links) if (l.tie === tie && !theirs(l)) stroke(l, false)
    if (mine !== undefined) for (const l of near[mine]!) stroke(l, true)

    // The dots. Names keep off them where there is a choice.
    const dots: Array<[number, number]> = []
    for (const [i, a] of map.artists.entries()) {
      const [x, y] = spots[i]!
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue
      const n = plays.get(a.id) ?? 0
      const r = Math.min(c.z * 0.7, n ? 2.5 + 7 * Math.sqrt(n / most) : 2)
      // Its own ground first, or the links would show through it.
      g.globalAlpha = 1
      g.fillStyle = bg
      g.beginPath()
      g.arc(x, y, r + 1, 0, 2 * Math.PI)
      g.fill()
      g.globalAlpha = (n ? 0.55 + 0.45 * Math.sqrt(n / most) : 0.8) * (lit?.has(i) ? 1 : back)
      g.fillStyle = n ? accent : faint
      g.beginPath()
      g.arc(x, y, r, 0, 2 * Math.PI)
      g.fill()
      if (n) dots.push([x, y])
    }
    g.globalAlpha = 1
    const covers = (l: number, y: number, tw: number) => dots.some(([dx, dy]) => dx > l - 4 && dx < l + tw + 4 && Math.abs(dy - y) < 11)

    for (const write of over) write()

    // The names, as many as fit; whoever is chosen, pointed at or playing always.
    const name = (a: MapArtist, always: boolean) => {
      let [x, y] = spot(a)
      g.globalAlpha = lit?.has(placeIn.get(a)!) || a === playing ? 1 : back
      if (x < -100 || y < -10 || x > w + 10 || y > h + 10) return
      const strong = a === chosen || a === hover || a === playing
      g.font = `${strong ? 700 : 400} 12px ${font}`
      const who = guests.get(a.id)?.map((u) => ` <${u}>`).join('') ?? ''
      const label = (a === playing ? '▶ ' : '') + a.name
      const tw = g.measureText(label + who).width
      // To the left where the right edge would cut it.
      const gap = a === chosen ? 16 : 10 // clear of its ring
      const sides = [x + gap, x - gap - tw]
      if (sides[0]! + tw + 2 > w) sides.reverse()
      const open = sides.filter((l) => l > 0 && free(l - 3, y - 8, tw + 6, 16))
      let left = open.find((l) => dots.length > 600 || !covers(l, y, tw)) ?? open[0]
      if (left === undefined && always) {
        // It has to go somewhere: a line up or down from a scene's name, if there is room.
        const off = [18, -18].find((dy) => free(sides[0]! - 3, y + dy - 8, tw + 6, 16)) ?? 0
        y += off
        left = sides[0]!
      }
      if (left === undefined) return
      boxes.push([left - 3, y - 8, tw + 6, 16])
      g.textAlign = 'left'
      outlined(label, left, y, a === playing || a === chosen ? accent : a === hover || plays.has(a.id) ? text : muted)
      if (who) outlined(who, left + g.measureText(label).width, y, accent)
    }
    const first = [chosen, hover, playing, ...[...guests.keys()].map((id) => byId.get(id))].filter((a, i, all): a is MapArtist => !!a && all.indexOf(a) === i)
    for (const a of first) name(a, true)
    const linked = hover && lit ? order.filter((a) => lit.has(placeIn.get(a)!) && !first.includes(a)) : []
    for (const a of linked) name(a, false)
    if (c.z > 24) for (const a of order) if (!first.includes(a) && !linked.includes(a)) name(a, false)
    g.globalAlpha = 1

    if (chosen) {
      g.strokeStyle = accent
      g.lineWidth = 1.5
      g.beginPath()
      g.arc(...spot(chosen), Math.min(14, Math.max(7, c.z * 0.7 + 3)), 0, 2 * Math.PI)
      g.stroke()
    }
  }, [map, plays, most, order, chosen, hover, focus, lit, near, playing, guests, byId, placeIn, pull, least])

  const latest = useRef(draw)
  latest.current = draw
  useLayoutEffect(draw, [draw])
  useEffect(() => {
    const again = () => latest.current()
    const size = new ResizeObserver(again)
    size.observe(canvas.current!)
    // The palette and the cover's theme are set on the root; the font may still be on its way.
    // It fades from one to the next: drawn along with it.
    let fade: number | undefined
    const theme = new MutationObserver(() => {
      cancelAnimationFrame(fade!)
      const until = performance.now() + 900
      const tick = (t: number) => {
        again()
        if (t < until) fade = requestAnimationFrame(tick)
      }
      fade = requestAnimationFrame(tick)
    })
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme'] })
    void document.fonts?.ready.then(again)
    return () => {
      size.disconnect()
      theme.disconnect()
      cancelAnimationFrame(fade!)
      cancelAnimationFrame(flight.current!)
    }
  }, [])

  // Whoever is held is where the pointer has them; the ones linked to them come along, and all go home after.
  const swing = () => {
    if (pull.frame !== undefined) return
    let was = performance.now()
    let late = 0
    const tick = (t: number) => {
      late = Math.min(80, late + t - was)
      was = t
      let moving = true
      // Steps of a 60th of a second, whatever the screen does.
      for (; late >= 16; late -= 16) moving = sway(pull.d, pull.v, near, pull.held)
      latest.current()
      pull.frame = moving ? requestAnimationFrame(tick) : undefined
    }
    pull.frame = requestAnimationFrame(tick)
  }
  useEffect(() => () => (cancelAnimationFrame(pull.frame!), void (pull.frame = undefined)), [pull])

  const clamp = (c: Camera): Camera => {
    return { z: Math.min(MAX_Z, Math.max(least(), c.z)), x: Math.min(map.width, Math.max(-map.width, c.x)), y: Math.min(map.height, Math.max(-map.height, c.y)) }
  }
  const move = (c: Camera) => {
    cancelAnimationFrame(flight.current!)
    cam.current = clamp(c)
    draw()
  }
  const fly = useCallback(
    (to: Camera) => {
      cancelAnimationFrame(flight.current!)
      const from = cam.current ?? to
      const start = performance.now()
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        cam.current = to
        return latest.current()
      }
      const tick = (t: number) => {
        const p = Math.min(1, Math.max(0, (t - start) / FLY))
        const e = 1 - (1 - p) ** 3
        cam.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z * (to.z / from.z) ** e }
        latest.current()
        if (p < 1) flight.current = requestAnimationFrame(tick)
      }
      flight.current = requestAnimationFrame(tick)
    },
    [],
  )
  const goTo = useCallback((a: MapArtist) => {
    const el = canvas.current!
    const z = Math.max(Math.min(CLOSE, el.clientWidth / 13), cam.current?.z ?? 0)
    // On a narrow map the card takes the lower half: they go above it.
    fly({ x: a.x, y: a.y + (el.clientWidth < 600 ? (el.clientHeight * 0.27) / z : 0), z })
  }, [fly])
  /** To someone; the page's address keeps who. */
  const choose = (a: MapArtist | undefined) => {
    // Chosen already, and perhaps out of sight.
    if (a && a === chosen) goTo(a)
    else setQuery(new URLSearchParams(a && { at: a.id }), false)
  }
  /** From a button that goes away with it: the keys go on from the map. */
  const chooseHere = (a: MapArtist | undefined) => (choose(a), canvas.current!.focus({ preventScroll: true }))
  // Wherever the choice came from: a click, a key, a link here, Back.
  useEffect(() => {
    if (chosen) goTo(chosen)
  }, [chosen, goTo])

  const zoom = (by: number, px?: number, py?: number) => {
    const el = canvas.current!
    const c = cam.current!
    const z = clamp({ ...c, z: c.z * by }).z
    // What is under the pointer stays under it.
    const [dx, dy] = [(px ?? el.clientWidth / 2) - el.clientWidth / 2, (py ?? el.clientHeight / 2) - el.clientHeight / 2]
    return { z, x: c.x + dx / c.z - dx / z, y: c.y + dy / c.z - dy / z }
  }
  // Not a React handler: those are passive, and the page would scroll with it.
  useEffect(() => {
    const el = canvas.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const box = el.getBoundingClientRect()
      const lines = e.deltaMode === 1 ? 20 : 1
      move(zoom(Math.exp(-Math.max(-200, Math.min(200, e.deltaY * lines)) * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - box.left, e.clientY - box.top))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })

  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const dragged = useRef(0)
  const grabbed = useRef<number>(undefined)
  const at = (e: PointerEvent) => {
    const box = canvas.current!.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  function under(p: { x: number; y: number }, reach: number): MapArtist | undefined {
    const el = canvas.current!
    const c = cam.current!
    let best: { a: MapArtist; d: number } | undefined
    for (const [i, a] of map.artists.entries()) {
      const d = Math.hypot((a.x + pull.d[i]!.x - c.x) * c.z + el.clientWidth / 2 - p.x, (a.y + pull.d[i]!.y - c.y) * c.z + el.clientHeight / 2 - p.y)
      if (d < reach && (!best || d < best.d)) best = { a, d }
    }
    return best?.a
  }
  function down(e: PointerEvent<HTMLCanvasElement>) {
    if (e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (!fingers.current.size) dragged.current = 0
    fingers.current.set(e.pointerId, at(e))
    // A mouse picks up who is under it; a finger moves the map, it has no other way to.
    const a = e.pointerType === 'mouse' && !matchMedia('(prefers-reduced-motion: reduce)').matches ? under(at(e), 16) : undefined
    grabbed.current = a && placeIn.get(a)
  }
  function drag(e: PointerEvent<HTMLCanvasElement>) {
    const p = at(e)
    const had = fingers.current.get(e.pointerId)
    if (!had) {
      if (e.pointerType === 'mouse') setHover(under(p, 16))
      return
    }
    const two = [...fingers.current.values()]
    fingers.current.set(e.pointerId, p)
    dragged.current += Math.hypot(p.x - had.x, p.y - had.y)
    const c = cam.current!
    // A finger that only trembles is a tap.
    if (dragged.current < 5 && two.length < 2) return
    if (grabbed.current !== undefined && two.length < 2) {
      const el = canvas.current!
      const a = map.artists[(pull.held = grabbed.current)]!
      cancelAnimationFrame(flight.current!)
      Object.assign(pull.d[pull.held]!, { x: (p.x - el.clientWidth / 2) / c.z + c.x - a.x, y: (p.y - el.clientHeight / 2) / c.z + c.y - a.y })
      return swing()
    }
    if (two.length < 2) return move({ ...c, x: c.x - (p.x - had.x) / c.z, y: c.y - (p.y - had.y) / c.z })
    dragged.current = 100
    const other = two.find((f) => f !== had)!
    const [was, is] = [Math.hypot(had.x - other.x, had.y - other.y), Math.hypot(p.x - other.x, p.y - other.y)]
    const z = zoom(is / Math.max(1, was), (p.x + other.x) / 2, (p.y + other.y) / 2)
    move({ ...z, x: z.x - (p.x - had.x) / 2 / z.z, y: z.y - (p.y - had.y) / 2 / z.z })
  }
  function up(e: PointerEvent<HTMLCanvasElement>) {
    grabbed.current = pull.held = undefined
    if (!fingers.current.delete(e.pointerId) || e.type === 'pointercancel' || dragged.current >= 5) return
    choose(under(at(e), e.pointerType === 'mouse' ? 16 : 26))
  }

  function key(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key]
    if (way && !e.shiftKey) {
      e.preventDefault()
      const c = cam.current!
      const from = chosen ?? closest({ id: '', x: c.x, y: c.y }, map.artists, 1)[0]!
      return choose(chosen ? (towards(from, map.artists, ...way) ?? chosen) : from)
    }
    if (e.key === '+' || e.key === '=') return e.preventDefault(), fly(clamp(zoom(1.5)))
    if (e.key === '-') return e.preventDefault(), fly(clamp(zoom(1 / 1.5)))
    if (e.key === 'Enter' && chosen) return e.preventDefault(), void (location.hash = href('artist', chosen.id))
  }

  function search() {
    const q = find.trim()
    if (!q) return
    // A scene by its name, else whoever comes closest.
    const place = map.places.find((p) => p.name === artistKey(q)) ?? map.places.find((p) => q.length > 3 && p.name.startsWith(artistKey(q)) && !byName.has(artistKey(q)))
    if (place) return choose(undefined), fly({ x: place.x, y: place.y, z: Math.max(CLOSE * 0.7, least()) })
    let best: { a: MapArtist; score: number } | undefined
    for (const a of order) {
      const m = fuzzy(q, a.name)
      const score = m && m.score + (artistKey(a.name) === artistKey(q) ? 100 : 0)
      if (m && score! > (best?.score ?? -Infinity)) best = { a, score: score! }
    }
    if (best) choose(best.a)
    else notify(`nobody and no scene like “${q}” on the map`)
  }

  async function listen(a: MapArtist) {
    const artist = index?.get(a.id)
    if (!artist) return
    setBusy(true)
    try {
      const songs = starterQueue([artist], (await loadSongs(client)) ?? [], 1)
      if (!songs.length) throw new Error('could not load their songs')
      startRadio({ name: a.name, songs, albumIds: artist.albums.map((al) => al.id) })
    } catch (err) {
      notify(err instanceof Error ? err.message : 'could not load their songs', 'error')
    }
    setBusy(false)
  }

  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !chosen || e.target instanceof HTMLInputElement) return
    e.preventDefault()
    chooseHere(undefined)
  }
  const card = chosen && index?.get(chosen.id)
  /** Not heard yet: the ones closest to them in the music, and only then on the map. */
  const around = useMemo(() => {
    if (!chosen) return []
    const fresh = (a: MapArtist | undefined): a is MapArtist => !!a && a !== chosen && !plays.get(a.id)
    const theirs = taste.around(chosen.name).map((n) => byName.get(n.key)).filter(fresh)
    return [...new Set([...theirs, ...closest(chosen, map.artists, 4, fresh)])].slice(0, 4)
  }, [chosen, map, plays, taste, byName])
  /** Whom their links go to, by what ties them. */
  const links = useMemo(() => {
    const i = chosen && placeIn.get(chosen)
    if (i === undefined) return []
    return (['songs', 'plays', 'style'] as const).flatMap((tie) => {
      const all = near[i]!.filter((l) => l.tie === tie).map((l) => map.artists[l.a === i ? l.b : l.a]!)
      return all.length ? [{ tie, all: all.slice(0, 5), more: all.length - 5 }] : []
    })
  }, [chosen, placeIn, near, map])
  const anyNew = map.artists.some((a) => !plays.get(a.id))

  return (
    <>
      <div className={s.tools} onKeyDown={escape}>
        <form
          className={lib.search}
          role="search"
          onSubmit={(e) => {
            e.preventDefault()
            search()
          }}
        >
          <I.Search />
          <input type="search" aria-label="Find an artist or a scene on the map" placeholder="find an artist or a scene" value={find} onChange={(e) => setFind(e.target.value)} autoComplete="off" spellCheck={false} />
        </form>
        {anyNew && (
          <button className="btn" onClick={() => choose(somewhereNew(map.artists.filter((a) => a !== chosen), (id) => plays.get(id) ?? 0))}>
            <I.Shuffle /> somewhere new
          </button>
        )}
        {playing && playing !== chosen && (
          <button className="btn" onClick={() => choose(playing)}>
            <I.Play /> what’s playing
          </button>
        )}
      </div>
      <div className={s.box} onKeyDown={escape}>
        <canvas
          ref={canvas}
          className={s.map}
          data-over={hover ? '' : undefined}
          tabIndex={0}
          role="group"
          aria-label="Map of the artists. Arrow keys go from one to the next, plus and minus zoom, Enter opens the artist."
          onPointerDown={down}
          onPointerMove={drag}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={() => setHover(undefined)}
          onKeyDown={key}
        />
        <div className={s.zoom}>
          <button className="icon-button" aria-label="Zoom in" title="zoom in (+)" onClick={() => fly(clamp(zoom(1.7)))}>
            +
          </button>
          <button className="icon-button" aria-label="Zoom out" title="zoom out (-)" onClick={() => fly(clamp(zoom(1 / 1.7)))}>
            −
          </button>
          <button className="icon-button" aria-label="The whole map" title="the whole map" onClick={() => (choose(undefined), fly({ x: 0, y: 0, z: least() }))}>
            <I.Fit />
          </button>
        </div>
        <div aria-live="polite" className={s.cardBox}>
          {chosen && card && (
            <div className={s.card}>
              <a className={s.who} href={href('artist', chosen.id)}>
                <Cover id={card.albums[0]?.coverArt} albumId={card.albums[0]?.id} size={64} />
                <span>
                  <strong>{chosen.name}</strong>
                  <small>{[formatPlays(plays.get(chosen.id)) || 'not heard yet', ...chosen.scenes.slice(0, 3)].join(' · ')}</small>
                </span>
              </a>
              <div className={s.acts}>
                <button className="btn btn-primary" disabled={busy} onClick={() => void listen(chosen)}>
                  <I.Radio /> radio from here
                </button>
                {chosen.scenes[0] && taste.scenes.some((x) => x.name === chosen.scenes[0]) && (
                  <button className="btn" onClick={() => startScene(chosen.scenes[0]!)}>
                    <I.Radio /> {chosen.scenes[0]} radio
                  </button>
                )}
                {playing && playing !== chosen && (
                  <button className="btn" onClick={() => startJourney({ artist: chosen.name })}>
                    <I.Journey /> journey here
                  </button>
                )}
              </div>
              {links.map(({ tie, all, more }) => (
                <Names key={tie} label={TIES[tie]} all={all} more={more} go={chooseHere} />
              ))}
              {around.length > 0 && <Names label="not heard yet, near here:" all={around} go={chooseHere} />}
              <button className={`icon-button ${s.close}`} aria-label="Close" onClick={() => chooseHere(undefined)}>
                <I.Close />
              </button>
            </div>
          )}
        </div>
      </div>
      <p className={s.legend}>
        <span>
          <i data-heard /> heard, bigger with more plays
        </span>
        <span>
          <i /> not yet
        </span>
        <span>
          <b data-tie="songs" /> songs together
        </span>
        <span>
          <b data-tie="plays" /> played together
        </span>
        <span>
          <b data-tie="style" /> same scene
        </span>
      </p>
    </>
  )
}

function Names({ label, all, more = 0, go }: { label: string; all: MapArtist[]; more?: number; go: (a: MapArtist) => void }) {
  return (
    <p className={s.around}>
      {label}{' '}
      {all.map((a, i) => (
        <Fragment key={a.id}>
          <span>
            <button className="link-button" onClick={() => go(a)}>
              {a.name}
            </button>
            {i < all.length - 1 && ','}
          </span>{' '}
        </Fragment>
      ))}
      {more > 0 && `and ${more} more`}
    </p>
  )
}
