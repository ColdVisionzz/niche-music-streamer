// A blend: one mix from what two people play (server/blends.ts), the same for both of them through
// a day. Pure: `me` and `them` only name the songs' sources.
import type { Song } from '../api/subsonic'
import type { Digest } from '../api/niche'
import { trackKeys } from './normalise'
import { trackCounter } from './playcounts'
import { artistKey, seededRng } from './radio'

/** Whose a song is: one you both play, or one only one of you does. */
export type Source = 'both' | 'me' | 'them'

export interface Blend {
  /** How alike your taste is, 0 to 1. */
  match: number
  /** Artists you both play, the most shared first. */
  artists: string[]
  songs: Array<{ song: Song; from: Source; /** Plays by each. */ mine: number; theirs: number }>
}

const LENGTH = 40
const PER_ARTIST = 3

/** Each artist's weight in what someone plays: the root of the plays, so one album on repeat isn't everything. */
function weights(d: Digest) {
  const n = new Map<string, { name: string; n: number }>()
  for (const [artist, , , plays] of d) {
    const k = artistKey(artist)
    const had = n.get(k)
    if (had) had.n += plays
    else n.set(k, { name: artist, n: plays })
  }
  for (const x of n.values()) x.n = Math.sqrt(x.n)
  return n
}

/** Text to a number, for the seed. */
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)!) | 0, 7)

/**
 * Turns of three: a song you both play, one of theirs, one of yours, each kind the most played
 * first with a nudge from the day. Someone's own song counts for more when the other plays its
 * artist too. At most three songs an artist, never two in a row where there is a choice.
 */
export function blend(mine: Digest, theirs: Digest, songs: Song[], me: string, them: string, day: number): Blend {
  const a = weights(mine)
  const b = weights(theirs)
  let dot = 0
  const shared: Array<{ name: string; n: number }> = []
  for (const [k, x] of a) {
    const y = b.get(k)
    if (!y) continue
    dot += x.n * y.n
    shared.push({ name: x.name, n: Math.min(x.n, y.n) })
  }
  const size = (m: typeof a) => Math.sqrt([...m.values()].reduce((t, x) => t + x.n * x.n, 0))
  // The root spreads the low end, where most pairs with one library are.
  const match = dot ? Math.min(1, Math.sqrt(dot / (size(a) * size(b)))) : 0

  const count = (d: Digest) => trackCounter(d.map(([artist, album, name, playcount]) => ({ artist, album, name, playcount })))
  const nMine = count(mine)
  const nTheirs = count(theirs)
  // From the names in order, so both sides draw the same.
  const rng = seededRng(day ^ hash([me, them].sort().join('\0')))
  const pools: Record<Source, Array<Blend['songs'][number] & { score: number }>> = { both: [], me: [], them: [] }
  const titles = new Set<string>()
  for (const song of [...songs].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    const x = nMine(song)
    const y = nTheirs(song)
    if (!x && !y) continue
    const title = trackKeys(song.artist, song.title).base
    if (titles.has(title)) continue
    titles.add(title)
    const k = artistKey(song.artist)
    const from: Source = x && y ? 'both' : x ? 'me' : 'them'
    const near = from === 'both' || (a.has(k) && b.has(k)) ? 1.5 : 1
    const score = (from === 'both' ? Math.sqrt(x * y) : Math.sqrt(x + y)) * near * (0.6 + rng() * 0.8)
    pools[from].push({ song, from, mine: x, theirs: y, score })
  }
  for (const p of Object.values(pools)) p.sort((x, y) => y.score - x.score || (x.song.id < y.song.id ? -1 : 1))

  const out: Blend['songs'] = []
  const per = new Map<string, number>()
  const take = (from: Source) => {
    const p = pools[from]
    const last = out.at(-1) && artistKey(out.at(-1)!.song.artist)
    const free = (x: (typeof p)[number]) => (per.get(artistKey(x.song.artist)) ?? 0) < PER_ARTIST
    let i = p.findIndex((x) => free(x) && artistKey(x.song.artist) !== last)
    if (i < 0) i = p.findIndex(free)
    if (i < 0) return
    const { score: _, ...pick } = p.splice(i, 1)[0]!
    const k = artistKey(pick.song.artist)
    per.set(k, (per.get(k) ?? 0) + 1)
    out.push(pick)
  }
  // Whose turn comes first after a shared one goes by name, so the order is the same for both.
  const turns: Source[] = me < them ? ['both', 'me', 'them'] : ['both', 'them', 'me']
  for (let before = -1; out.length < LENGTH && before !== out.length; ) {
    before = out.length
    for (const t of turns) if (out.length < LENGTH) take(t)
  }
  return { match, artists: shared.sort((x, y) => y.n - x.n || (x.name < y.name ? -1 : 1)).map((x) => x.name), songs: out }
}

/** The number in words, for people who don't trust numbers. */
export const matchWords = (match: number) =>
  match >= 0.8 ? 'the same person' : match >= 0.6 ? 'close' : match >= 0.4 ? 'good neighbours' : match >= 0.2 ? 'a few places in common' : 'different planets'
