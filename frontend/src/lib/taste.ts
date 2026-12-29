// Who belongs with whom. Tags can't say it (half of a library is "Hip Hop", or nothing at all), so
// two artists are bound by what is known of them instead: the songs they made together, how often
// you play them together, and only then a narrow tag or a scene (lib/scenes.ts) they share.
// The same bonds say who is in which scene: from its known artists outwards. Radio, the mixes,
// journeys and the map all go by this. Pure and deterministic; lib/useTaste.ts has it for a view.
import type { Album, Song } from '../api/subsonic'
import { albumGenres } from './facets'
import { keyOf, peopleOf } from './people'
import { SCENES } from './scenes'
import type { Scrobble } from './stats'

/** What binds two artists, each 0 to 1. */
export interface Bond {
  /** All of it together. */
  w: number
  /** Songs and records they are on together. */
  songs: number
  /** How often you play them in one session. */
  plays: number
  /** Narrow tags and scenes they share. */
  style: number
}

export interface Taste {
  /** By name, as keyOf or artistKey has it; a joint name is each of its people. Someone is no neighbour of their own. */
  bond: (a: string, b: string) => Bond
  /** Everyone a song's artist line names, and the guests in its title, by key; the first is whose it mostly is. */
  people: (artist: string, title?: string) => string[]
  /** How somebody is written, by key: the key itself for someone only the history knows. */
  nameOf: (key: string) => string
  /** `bond` as one number. */
  near: (a: string, b: string) => number
  /** Everyone bound to someone, the closest first. */
  around: (a: string) => Array<{ key: string; bond: Bond }>
  /** The scenes someone is in, the most theirs first, each 0 to 1. */
  scenesOf: (name: string) => Array<[scene: string, fit: number]>
  /** How much an album is of a scene, 0 to 1: its artists', and its own narrow tags where it has some. */
  fitOf: (album: Album, scene: string) => number
  /** The scenes with enough here to play from, the ones you play most first, each with its artists. */
  scenes: SceneHere[]
}
export interface SceneHere {
  name: string
  /** The library's artists in it, the most of it first. */
  artists: Array<{ key: string; name: string; fit: number }>
  songs: number
  /** Your plays of them, each by how much of the scene they are. */
  plays: number
}

const NONE: Bond = { w: 0, songs: 0, plays: 0, style: 0 }
export const NOBODY = /^(various( artists)?|va|v\.a\.|unknown( artist)?|\[unknown\]|soundtrack)$/i

/** "Hip-Hop", "hip hop", "HipHop" and "Hip Hop (Rap)" are one tag. */
export const tagKey = (tag: string) => tag.toLowerCase().replace(/\s*\(.*\)$/, '').replace(/[^\p{L}\p{N}&]/gu, '').replace(/^alt(?=rock|r&b)/, 'alternative')

// Too wide to mean two artists are alike, or no style at all.
const WIDE = new Set(
  (
    'hip hop|rap|pop|rock|electronic|electronica|electro|alternative|alternative rock|indie|indie rock|dance|edm|electronic dance music|experimental|r&b|rnb|soul|funk|jazz|blues|folk|country|metal|classical|world|latin|' +
    'latin music|house|trap|pop rap|pop rock|hard rock|hardcore|hardcore hip hop|gangsta rap|underground hip hop|underground|west coast hip hop|southern hip hop|abstract|industrial|instrumental|vocal|acoustic|' +
    'other|unknown|unknown genre|misc|miscellaneous|various|genre|music|none|lp|ep|album|single|mixtape|remix|live|download|seen live|favorites|united states|usa|uk|english|japanese|sweden|california'
  )
    .split('|')
    .map(tagKey),
)
export const isWide = (tag: string) => WIDE.has(tagKey(tag))

/** The narrow tags of an album, as tagKey. */
export const nicheTags = (a: Pick<Album, 'genre' | 'genres'>): string[] => [...new Set(albumGenres(a).map(tagKey))].filter((k) => k && !WIDE.has(k))

const byTag = new Map<string, string[]>()
for (const s of SCENES) for (const t of new Set(s.tags.map(tagKey))) byTag.set(t, [...(byTag.get(t) ?? []), s.name])
/** Whether a tag is another word for one of the scenes. */
export const isSceneTag = (tag: string) => byTag.has(tagKey(tag))
const byArtist = new Map<string, string[]>()
for (const s of SCENES) for (const a of new Set(s.artists.map(keyOf))) byArtist.set(a, [...(byArtist.get(a) ?? []), s.name])

/** A symmetric table of numbers by pair. Keys stay small integers, as a long history has many. */
class Pairs {
  readonly m = new Map<number, number>()
  add = (a: number, b: number, n: number) => void this.m.set(this.key(a, b), (this.m.get(this.key(a, b)) ?? 0) + n)
  get = (a: number, b: number) => this.m.get(this.key(a, b)) ?? 0
  key = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a)
}

const GAP = 30 * 60
/**
 * How often two artists share a listening session (plays under 30 minutes apart), 0 to 1: shared
 * sessions over the geometric mean of each one's, a little less while there are few. Measured
 * against real listening, closer counts (minutes apart, chance taken out) told less about what is
 * played next than this.
 */
export function together(rows: Scrobble[], idsOf: (r: Scrobble) => number[]): { near: (a: number, b: number) => number; pairs: Iterable<number> } {
  const pairs = new Pairs()
  const sessions = new Map<number, number>()
  let here = new Set<number>()
  const close = () => {
    const l = [...here]
    for (const a of l) sessions.set(a, (sessions.get(a) ?? 0) + 1)
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) pairs.add(l[i]!, l[j]!, 1)
    here = new Set()
  }
  let prev: number | undefined
  for (const r of rows) {
    if (prev !== undefined && Math.abs(prev - r.uts) > GAP) close()
    for (const id of idsOf(r)) here.add(id)
    prev = r.uts
  }
  close()
  return {
    pairs: pairs.m.keys(),
    near(a, b) {
      const n = pairs.get(a, b)
      return n && (n / Math.sqrt(sessions.get(a)! * sessions.get(b)!)) * (n / (n + 3))
    },
  }
}

const either = (...ps: number[]) => 1 - ps.reduce((n, p) => n * (1 - Math.min(0.98, p)), 1)
/** The most a tag or scene in common can do: a hint next to a song together. */
const STYLE = 0.3
/** From this much of a scene someone is in it. */
const IN = 0.3
/** A scene is one to play from with this many artists and songs. */
const LEAST = { artists: 3, songs: 20 }

export function tasteOf(albums: Album[], songs: Song[] = [], rows: Scrobble[] = []): Taste {
  const people = peopleOf(albums)
  const ids = new Map<string, number>()
  const keys: string[] = []
  const idOf = (key: string) => {
    let id = ids.get(key)
    if (id === undefined) ids.set(key, (id = keys.push(key) - 1))
    return id
  }
  const names = new Map<number, string>()
  const own = new Map<number, Album[]>()
  for (const al of albums)
    for (const p of people.ofAlbum(al)) {
      if (NOBODY.test(p.name)) continue
      const id = idOf(keyOf(p.name))
      if (!names.has(id)) names.set(id, p.name)
      const had = own.get(id)
      if (!had) own.set(id, [al])
      else if (!had.includes(al)) had.push(al)
    }
  const here = [...own.keys()].sort((a, b) => (keys[a]! < keys[b]! ? -1 : 1))

  // Songs together. A guest on somebody's record is bound to them, and so are two guests of one song.
  const shared = new Pairs()
  const guests = new Map<number, Set<number>>()
  const songsBy = new Map<number, number>()
  const byAlbum = new Map(albums.map((a) => [a.id, people.ofAlbum(a).filter((p) => !NOBODY.test(p.name)).map((p) => idOf(keyOf(p.name)))]))
  const meet = (all: number[], n: number) => {
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        if (all[i] === all[j]) continue
        shared.add(all[i]!, all[j]!, n)
        for (const [a, b] of [[all[i]!, all[j]!], [all[j]!, all[i]!]] as const) guests.set(a, (guests.get(a) ?? new Set()).add(b))
      }
  }
  for (const s of songs) {
    const on = people.ofSong(s).map((p) => idOf(keyOf(p.name)))
    for (const id of new Set(on)) songsBy.set(id, (songsBy.get(id) ?? 0) + 1)
    const owners = byAlbum.get(s.albumId) ?? []
    // Everyone's compilation binds nobody but who is on the same song.
    const all = [...new Set(owners.length <= 4 ? [...on, ...owners] : on)]
    if (all.length <= 8) meet(all, 1)
  }
  // Without the songs (home doesn't load them) the album credits still say something.
  if (!songs.length) for (const a of albums) if (byAlbum.get(a.id)!.length <= 6) meet(byAlbum.get(a.id)!, a.songCount || 1)

  // The history knows of songs the library doesn't have: each such song once.
  const heard = new Set<string>()
  const memo = new Map<string, Map<string, number[]>>()
  const idsOf = (r: Scrobble) => {
    let of = memo.get(r.artist)
    if (!of) memo.set(r.artist, (of = new Map()))
    let out = of.get(r.track)
    if (!out) of.set(r.track, (out = people.named(r.artist, r.track).map(idOf)))
    return out
  }
  for (const r of rows) {
    const on = idsOf(r)
    if (on.length < 2 || on.length > 8) continue
    const k = r.artist + '\0' + r.track
    if (!heard.has(k)) heard.add(k), meet(on, songs.length ? 0.5 : 1)
  }
  const played = together(rows, idsOf)
  const count = new Map<number, number>()
  for (const r of rows) for (const id of idsOf(r)) count.set(id, (count.get(id) ?? 0) + 1)

  /** On songs with the same third person, the closer the fewer that one works with. */
  const via = new Pairs()
  for (const [g, with_] of guests) {
    if (own.has(g) || with_.size > 8) continue
    const l = [...with_].filter((x) => own.has(x))
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) via.add(l[i]!, l[j]!, 0.5 / (l.length - 1))
  }

  // Narrow tags, by how much of an artist's albums carry each; one that half the library has says nothing.
  const tags = new Map(
    here.map((id) => {
      const n = new Map<string, number>()
      for (const al of own.get(id)!) for (const t of nicheTags(al)) n.set(t, (n.get(t) ?? 0) + 1 / own.get(id)!.length)
      return [id, n] as const
    }),
  )
  const carriers = new Map<string, number>()
  for (const n of tags.values()) for (const t of n.keys()) carriers.set(t, (carriers.get(t) ?? 0) + 1)
  const worth = (t: string) => Math.log(1 + here.length / carriers.get(t)!)
  const norm = new Map(here.map((id) => [id, Math.hypot(...[...tags.get(id)!].map(([t, n]) => n * worth(t)))]))
  const tagged = (a: number, b: number) => {
    const [x, y] = [tags.get(a), tags.get(b)]
    if (!x?.size || !y?.size) return 0
    let dot = 0
    for (const [t, n] of x) if (y.has(t)) dot += n * y.get(t)! * worth(t) ** 2
    return dot / (norm.get(a)! * norm.get(b)!)
  }

  const bonds = new Map<number, Map<number, Bond>>(here.map((id) => [id, new Map()]))
  const base = (a: number, b: number): Bond => {
    const n = shared.get(a, b)
    const s = either(n / (n + 1.5), Math.min(0.25, via.get(a, b)))
    return { w: 0, songs: s, plays: played.near(a, b), style: tagged(a, b) * STYLE }
  }
  // Only pairs that something is known of: a large library has millions of others.
  const bind = (a: number, b: number) => {
    if (a === b || !own.has(a) || !own.has(b) || bonds.get(a)!.has(b)) return
    const x = base(a, b)
    if (!(x.songs || x.plays || x.style)) return
    bonds.get(a)!.set(b, x)
    bonds.get(b)!.set(a, x)
  }
  for (const pairs of [shared.m.keys(), via.m.keys(), played.pairs]) for (const k of pairs) bind(Math.floor(k / 65536), k % 65536)
  const every = <T>(l: T[], f: (a: T, b: T) => void) => l.forEach((a, i) => l.slice(i + 1).forEach((b) => f(a, b)))
  for (const t of carriers.keys()) if (carriers.get(t)! > 1) every(here.filter((id) => tags.get(id)!.has(t)), bind)

  // Who is in which scene. The known ones are; a tag makes someone likely; the rest lean the way
  // those they are bound to do, a few steps out.
  const fits = new Map<number, Map<string, number>>()
  const known = new Map<number, Map<string, number>>()
  for (const id of here) {
    const e = new Map<string, number>()
    const anchored = byArtist.get(keys[id]!)
    for (const [t, share] of tags.get(id)!) for (const s of byTag.get(t) ?? []) e.set(s, Math.max(e.get(s) ?? 0, (anchored ? 0.25 : 0.4) + 0.2 * share))
    // A record tagged with everything is of no scene in particular.
    const many = Math.sqrt(e.size)
    for (const [s, n] of e) e.set(s, n / many)
    for (const s of anchored ?? []) e.set(s, 1)
    known.set(id, e)
    fits.set(id, new Map(e))
  }
  for (let step = 0; step < 6; step++) {
    const next = new Map<number, Map<string, number>>()
    for (const id of here) {
      if (byArtist.has(keys[id]!)) continue
      const lean = new Map<string, number>()
      let sum = 0.25
      for (const [o, b] of bonds.get(id)!) {
        const w = either(b.songs, b.plays) ** 1.5
        if (w < 0.02) continue
        sum += w
        for (const [s, f] of fits.get(o)!) lean.set(s, (lean.get(s) ?? 0) + w * f)
      }
      const e = new Map(known.get(id))
      for (const [s, n] of lean) e.set(s, either(e.get(s) ?? 0, (0.9 * n) / sum))
      next.set(id, e)
    }
    for (const [id, e] of next) fits.set(id, e)
  }
  const scenesOf = new Map<number, Array<[string, number]>>()
  for (const id of here) {
    const all = [...fits.get(id)!].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    const top = all[0]?.[1] ?? 0
    scenesOf.set(id, all.filter(([, f]) => f >= IN && f >= top * 0.55).slice(0, 4))
  }

  // Two of one scene are a little alike, whatever else is known.
  const members = new Map<string, Array<[id: number, fit: number]>>()
  for (const [id, l] of scenesOf) for (const [s, f] of l) members.set(s, [...(members.get(s) ?? []), [id, f]])
  for (const l of members.values())
    every(l, ([a, x], [b, y]) => {
      const bond = bonds.get(a)!.get(b) ?? { ...NONE }
      bond.style = Math.max(bond.style, x * y * STYLE)
      bonds.get(a)!.set(b, bond)
      bonds.get(b)!.set(a, bond)
    })
  for (const of of bonds.values()) for (const b of of.values()) b.w = either(b.songs, b.plays, b.style)

  const split = new Map<string, number[]>()
  const of = (name: string) => {
    let l = split.get(name)
    if (!l) split.set(name, (l = people.named(name).flatMap((k) => ids.get(k) ?? [])))
    return l
  }
  // For someone with no album here (a guest, a name only the history has) from what is known of them.
  const strange = (a: number, b: number) => {
    const x = base(a, b)
    return { ...x, w: either(x.songs, x.plays, x.style) }
  }
  const bond = (a: string, b: string): Bond => {
    let best = NONE
    const [xs, ys] = [of(a), of(b)]
    // "A & B" next to "A": the same person, whom the callers know how to treat.
    for (const x of xs) for (const y of ys) {
      if (x === y) continue
      const n = bonds.get(x)?.get(y) ?? (own.has(x) && own.has(y) ? NONE : strange(x, y))
      if (n.w > best.w) best = n
    }
    return best
  }

  const tagsOf = new Map<string, string[]>()
  const fitOf = (album: Album, scene: string) => {
    const fit = Math.max(0, ...(byAlbum.get(album.id) ?? []).map((id) => new Map(scenesOf.get(id)).get(scene) ?? 0))
    let own = tagsOf.get(album.id)
    if (!own) tagsOf.set(album.id, (own = [...new Set(nicheTags(album).flatMap((t) => byTag.get(t) ?? []))]))
    if (!own.length) return fit
    // A record can be of a scene its artist mostly isn't, or the odd one out; the tag alone doesn't decide.
    return own.includes(scene) ? Math.max(either(fit, 0.3), fit ? 0 : 0.45) : fit * 0.75
  }

  const scenes = SCENES.flatMap(({ name }): SceneHere[] => {
    const artists = here
      .flatMap((id) => {
        const fit = scenesOf.get(id)!.find(([s]) => s === name)?.[1]
        return fit ? [{ id, key: keys[id]!, name: names.get(id)!, fit }] : []
      })
      .sort((a, b) => b.fit - a.fit || (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0) || (a.key < b.key ? -1 : 1))
    const n = artists.reduce((sum, a) => sum + (songsBy.get(a.id) ?? own.get(a.id)!.reduce((t, al) => t + al.songCount, 0)), 0)
    if (artists.length < LEAST.artists || n < LEAST.songs) return []
    return [{ name, artists: artists.map(({ id: _, ...a }) => a), songs: n, plays: artists.reduce((sum, a) => sum + a.fit ** 2 * (count.get(a.id) ?? 0), 0) }]
  }).sort((a, b) => b.plays - a.plays || b.songs - a.songs)

  return {
    bond,
    people: (artist, title) => people.named(artist, title),
    nameOf: (key) => names.get(ids.get(key) ?? -1) ?? key,
    near: (a, b) => bond(a, b).w,
    around: (a) => {
      const all = new Map<string, Bond>()
      for (const x of of(a)) for (const [y, b] of bonds.get(x) ?? []) if (b.w > (all.get(keys[y]!)?.w ?? 0)) all.set(keys[y]!, b)
      return [...all].map(([key, bond]) => ({ key, bond })).sort((x, y) => y.bond.w - x.bond.w || (x.key < y.key ? -1 : 1))
    },
    scenesOf: (name) => {
      const best = new Map<string, number>()
      for (const id of of(name)) for (const [s, f] of scenesOf.get(id) ?? []) best.set(s, Math.max(best.get(s) ?? 0, f))
      return [...best].sort((a, b) => b[1] - a[1])
    },
    fitOf,
    scenes,
  }
}

interface Kept {
  albums: Album[]
  songs?: Song[]
  rows?: Scrobble[]
  taste: Taste
}
let kept: Kept[] = []
/** So many new plays say nothing new about years of them: working it all out again after each song would only cost. */
const FEW = 25
const alike = (a?: Scrobble[], b?: Scrobble[]) => a === b || (!!a?.length && !!b?.length && a.length >= 40 * FEW && Math.abs(a.length - b.length) < FEW && a.at(-1)!.uts === b.at(-1)!.uts)
/** tasteOf, kept for the lists it was made from: the radio, home and the pages ask for the same ones. */
export function tasteFor(albums: Album[], songs?: Song[], rows?: Scrobble[]): Taste {
  const had = kept.find((k) => k.albums === albums && k.songs === songs && alike(k.rows, rows))
  if (had) return had.taste
  const taste = tasteOf(albums, songs, rows)
  // With the songs and without, no more: each holds a whole library.
  kept = [{ albums, songs, rows, taste }, ...kept.filter((k) => k.albums === albums && !k.songs !== !songs)].slice(0, 2)
  return taste
}

/** From this much of a scene an album is listed under it: what its station plays, too (lib/radio.ts). */
const OF_SCENE = 0.3
const listed = new WeakMap<Taste, Map<string, string[]>>()
/** The scenes each album is listed under, by album id. */
export function scenesByAlbum(taste: Taste, albums: Album[]): Map<string, string[]> {
  let had = listed.get(taste)
  if (!had) listed.set(taste, (had = new Map(albums.map((a) => [a.id, SCENES.flatMap(({ name }) => (taste.fitOf(a, name) >= OF_SCENE ? [name] : []))]))))
  return had
}
