// Who a credit names, for links and artist pages only. "Bladee & Ecco2k" is one artist to the
// server; here it is two people, each with a page. The songs and albums are never changed, so tags,
// scrobbles, the history and the stats keep the credit as it is.
//
// The rules follow the streaming services' (Apple's style guide, 2.3 and 2.4): artists who made a
// record together are separate, a band with "&" in its name (Simon & Garfunkel) is one. Tags
// don't say which it is, so a name is only split when the library has one of its halves as an artist,
// by an album of their own or by another one already split.
import type { Album, Song } from '../api/subsonic'

export interface Person {
  id: string
  name: string
}
/** A piece of a credit as shown: a name with its page, or what stands between two names. */
export interface Part {
  text: string
  id?: string
}

type Ref = { id?: string; name: string }
type Credited = Pick<Song, 'artist' | 'artistId'> & Partial<Pick<Song, 'artists' | 'albumArtists'>>

/** Marks the id of someone with no album of their own in the server's list: "~ecco2k" (Navidrome's own have no "~"). */
const LOCAL = '~'
export const isLocalId = (id: string) => id.startsWith(LOCAL)
export const keyOf = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()
/** The name in a made-up id, for a page opened before the library has loaded. */
export const localName = (id: string) => id.slice(LOCAL.length)

// Bands one half of whose name is likely to be another artist in the same library.
const BANDS = new Set(['belle & sebastian', 'angus & julia stone', 'simon & garfunkel', 'hall & oates', 'above & beyond', 'iron & wine', 'chase & status', 'nico & vinz'])
// "Nick Cave & The Bad Seeds", "Mumford & Sons", "Tyler, The Creator": goes with the name before it.
const TAIL = /^((the|his|her|their)\s|(sons|co\.?|friends|company)$)/i
// Always between two artists: Navidrome joins several artist tags with "•".
const HARD = /(\s+•\s+|\s*;\s*|\s+\/\s+|\s+[([]?(?:feat\.?|ft\.?|featuring)\s+)/i
const GUEST = /feat|ft/i
const SOFT = /(\s*,\s+|\s+&\s+)/
const AND = /(\s*,\s+|\s+and\s+)/i
const GUESTS = /(\s*,\s+|\s+(?:&|and)\s+)/i
/** Weaker signs of two artists, each with how many of the names the library must have. */
const LOOSE: Array<[RegExp, 'some' | 'every']> = [
  [/(\s*,\s+|\s+x\s+)/, 'some'],
  [AND, 'every'],
  [/(\s*\/\s*)/, 'every'],
]
// "6 ft Under" has no guests: outside brackets the short forms need their dot.
const TITLE_GUESTS = /(?:[([]\s*(?:feat\.?|ft\.?|featuring)|\s(?:feat\.|ft\.|featuring))\s+([^()[\]]+)/i

const isJoint = (name: string) => / & /.test(name) || HARD.test(name)

/** The names in `text` and what stands between them, in turns: [name, separator, name, …]. */
function pieces(text: string, known: (key: string) => boolean): string[] {
  const out: string[] = []
  const chunks = text.trim().split(HARD)
  for (let i = 0; i < chunks.length; i += 2) {
    const guests = i > 0 && GUEST.test(chunks[i - 1]!)
    if (i) out.push(chunks[i - 1]!)
    // "A (feat. B)": the bracket isn't B's.
    const close = i && /[([]/.test(chunks[i - 1]!) ? (/\s*[)\]]$/.exec(chunks[i]!)?.[0] ?? '') : ''
    out.push(...soft(close ? chunks[i]!.slice(0, -close.length) : chunks[i]!, known, guests))
    if (close && i + 1 < chunks.length) chunks[i + 1] = close + chunks[i + 1]!
    else if (close) out.push(close)
  }
  return out
}

/** Splits at "&" and the commas before it. `guests`: after "feat.", where a list is always several people. */
function soft(chunk: string, known: (key: string) => boolean, guests: boolean): string[] {
  const amp = / & /.test(chunk)
  if (BANDS.has(keyOf(chunk))) return [chunk]
  if (!amp && !guests) {
    // The library may have the whole line as one artist's name: its parts say more.
    const part = (k: string) => k !== keyOf(chunk) && known(k)
    for (const [sep, need] of LOOSE) {
      const names = joined(chunk.split(sep), part)
      if (names.length > 1 && names.filter((_, i) => i % 2 === 0)[need]((n) => part(keyOf(n)))) return names
    }
    return [chunk]
  }
  if (known(keyOf(chunk))) return [chunk]
  const names = joined(chunk.split(guests ? GUESTS : SOFT), known)
  return guests || names.some((n, i) => i % 2 === 0 && known(keyOf(n))) ? names : [chunk]
}

/** Puts names back together that hold a separator themselves: the longest one the library knows, or one with a TAIL. */
function joined(tokens: string[], known: (key: string) => boolean): string[] {
  const out: string[] = []
  for (let i = 0; i < tokens.length; ) {
    let end = i
    for (let j = tokens.length - 1; j > i; j -= 2) {
      if (known(keyOf(tokens.slice(i, j + 1).join('')))) {
        end = j
        break
      }
    }
    while (end + 2 < tokens.length && TAIL.test(tokens[end + 2]!) && !known(keyOf(tokens[end + 2]!))) end += 2
    out.push(tokens.slice(i, end + 1).join(''))
    if (end + 1 < tokens.length) out.push(tokens[end + 1]!)
    i = end + 2
  }
  return out
}

/** Whom a credit names after "feat.", by key. */
function guestsIn(text: string, known: (key: string) => boolean): Set<string> {
  const chunks = text.trim().split(HARD)
  return new Set(chunks.flatMap((c, i) => (i % 2 === 0 && i && GUEST.test(chunks[i - 1]!) ? soft(c, known, true).filter((_, n) => n % 2 === 0) : [])).map(keyOf))
}

const refsOf = (x: Credited): Ref[] => (x.artists?.length ? x.artists : [{ id: x.artistId, name: x.artist }])

/** How `n` names in a row are joined where the tag had no separator of its own: "A, B & C". */
const between = (i: number, n: number) => (i === n - 1 ? ' & ' : ', ')

export class People {
  /** Every artist the library's albums credit by themselves, by name: the server's id for them. */
  private ids = new Map<string, string>()
  /** Everyone with an album here, and how they are called. */
  private owners = new Map<string, string>()
  /** What the server calls each id, joint ones too. */
  private called = new Map<string, string>()
  private memo = new Map<string, Person[]>()
  /** Everyone the library has as an artist, by name. */
  private solo = new Set<string>()
  private known = (key: string) => this.solo.has(key)

  constructor(albums: Album[]) {
    for (const a of albums)
      for (const { id, name } of refsOf(a)) {
        if (!id || !name) continue
        this.called.set(id, name)
        if (!isJoint(name) && !this.ids.has(keyOf(name))) this.ids.set(keyOf(name), id)
      }
    for (const k of this.ids.keys()) this.solo.add(k)
    // "Yung Lean & Bladee" tells who Bladee is, which splits "Bladee & Mechatok", and so on.
    for (let had = -1; had !== this.solo.size; ) {
      had = this.solo.size
      for (const name of new Set(this.called.values())) {
        const names = pieces(name, this.known).filter((_, i) => i % 2 === 0)
        if (names.length > 1) for (const n of names) this.solo.add(keyOf(n))
      }
    }
    for (const a of albums) for (const p of this.ofAlbum(a)) if (!this.owners.has(p.id)) this.owners.set(p.id, p.name)
  }

  /** An album artist's name as the server has it: "A & B" for the id the two share. */
  nameOf = (id: string) => this.called.get(id)

  /**
   * The id whose page shows someone: theirs when they have an album here, else a made-up one, even
   * where the server has one: a guest is in one song's tags and only in the title of the next.
   */
  private idOf(name: string, own?: string): string {
    if (own && this.owners.has(own)) return own
    const key = keyOf(name)
    return this.ids.get(key) ?? LOCAL + key
  }

  /** One credited artist as the people it names; more than one for "A & B". */
  split(ref: Ref): Person[] {
    const k = `${ref.id ?? ''}\0${ref.name}`
    let out = this.memo.get(k)
    if (!out) {
      const names = pieces(ref.name, this.known).filter((_, i) => i % 2 === 0)
      // Someone credited alone keeps the server's id for them.
      out = names.length === 1 ? [{ id: ref.id ?? this.idOf(ref.name), name: ref.name }] : names.map((name) => ({ id: this.idOf(name), name }))
      this.memo.set(k, out)
    }
    return out
  }

  /** Whose album it is: it is on each one's page, but not on a guest's. None when the server names no artist for it. */
  ofAlbum(a: Album): Person[] {
    if (!a.artists?.length && !a.artistId) return []
    const all = unique(refsOf(a).flatMap((r) => this.split(r)))
    const guests = guestsIn(a.displayArtist || a.artist, this.known)
    const hosts = guests.size ? all.filter((p) => !guests.has(keyOf(p.name))) : all
    return hosts.length ? hosts : all
  }

  /** Everyone heard on a song: its artists, and the guests only its title names. */
  ofSong(s: Song): Person[] {
    const guests = TITLE_GUESTS.exec(s.title)?.[1]
    const named = guests ? soft(guests.split(' - ')[0]!.trim(), this.known, true).filter((_, i) => i % 2 === 0) : []
    return unique([...this.credit(s).flatMap((p) => (p.id ? [{ id: p.id, name: p.text }] : [])), ...named.map((name) => ({ id: this.idOf(name), name }))])
  }

  private heard = new Map<string, string[]>()
  /** Everyone a play names, by name (keyOf): its artists, and the guests in its title. */
  named(artist: string, title = ''): string[] {
    const guests = TITLE_GUESTS.exec(title)?.[1]?.split(' - ')[0]!.trim() ?? ''
    const k = `${artist}\0${guests}`
    let out = this.heard.get(k)
    if (!out) {
      const names = [...this.split({ name: artist }).map((p) => p.name), ...(guests ? soft(guests, this.known, true).filter((_, i) => i % 2 === 0) : [])]
      this.heard.set(k, (out = [...new Set(names.map(keyOf).filter(Boolean))]))
    }
    return out
  }

  /** The people a server search result or a link names, under the ids their pages have here. */
  ofArtist(ref: Ref): Person[] {
    return this.split(ref).map((p) => ({ ...p, id: this.idOf(p.name, p.id) }))
  }

  /** The artist line of a song or an album, each name with its page: "Bladee" "&" "Ecco2k". */
  credit(x: Credited): Part[] {
    const refs = refsOf(x).filter((r) => r.name)
    // A name the server lists by itself is one, whatever is in it, but for "A & B".
    const own = new Map<string, string>()
    for (const r of [...(x.albumArtists ?? []), ...refs]) if (r.id && !isJoint(r.name)) own.set(keyOf(r.name), r.id)
    const id = (name: string) => this.idOf(name, own.get(keyOf(name)))
    const parts = pieces(x.artist, (k) => own.has(k) || this.known(k))
    const names = parts.filter((_, i) => i % 2 === 0)
    const listed = unique(refs.flatMap((r) => this.split(r)))
    // Everyone listed is in the text: show it as tagged, with "&" for the separators only tags use.
    const said = new Set(names.map(keyOf))
    const inText = (name: string) => said.has(keyOf(name)) || name.split(/\s*[/,&]\s*/).every((n) => said.has(keyOf(n)))
    if (listed.length < 2 || listed.every((p) => inText(p.name))) {
      // One name: the server's id for it, whatever it is called there.
      if (names.length === 1) return x.artistId || refs[0]?.id ? [{ text: x.artist, id: this.idOf(x.artist, x.artistId ?? refs[0]!.id) }] : [{ text: x.artist }]
      return parts.map((text, i) => {
        if (i % 2 === 0) return { text, id: id(text) }
        const next = parts[i + 2] !== undefined && /^\s*([•;]|\/\s)/.test(parts[i + 2]!)
        return { text: /^\s*([•;]|\/\s)/.test(text) ? (next ? ', ' : ' & ') : text }
      })
    }
    return listed.flatMap((p, i) => [...(i ? [{ text: between(i, listed.length) }] : []), { text: p.name, id: this.idOf(p.name, p.id) }])
  }

  /** The same line as plain text. */
  line = (x: Credited): string =>
    this.credit(x)
      .map((p) => p.text)
      .join('')
}

const unique = (people: Person[]) => people.filter((p, i) => people.findIndex((q) => q.id === p.id) === i)

const made = new WeakMap<Album[], People>()
const NONE: Album[] = []
/** The people of an album list; one per list, shared by all who ask. */
export function peopleOf(albums: Album[] = NONE): People {
  let p = made.get(albums)
  if (!p) made.set(albums, (p = new People(albums)))
  return p
}

/** The server's own id for someone only this app has one for: it may know a guest, for a picture and a biography. */
export function serverIdOf(id: string, songs: Song[]): string | undefined {
  if (!isLocalId(id)) return id
  for (const s of songs) for (const r of s.artists ?? []) if (keyOf(r.name) === localName(id)) return r.id
  return undefined
}

/** Songs someone is on whose album isn't theirs, the newest album first and each in its order. */
export function appearsOn(id: string, songs: Song[], own: ReadonlySet<string>, people: People): Song[] {
  return songs
    .filter((s) => !own.has(s.albumId) && people.ofSong(s).some((p) => p.id === id))
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || (a.albumId < b.albumId ? -1 : a.albumId > b.albumId ? 1 : 0) || (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.track ?? 0) - (b.track ?? 0))
}
