// Matches albums across Navidrome, Last.fm and RateYourMusic, which spell the same record
// differently ("CRASH (Deluxe)" vs "Crash", "Björk" vs "Bjork", "&" vs "and").

const QUALIFIER = /deluxe|remaster(ed)?|expanded|anniversary|bonus tracks?|explicit|edition|^\s*\d{4}\s*$/i

function clean(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // combining marks: ö -> o
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}\s]/gu, '') // punctuation, symbols, zero-width characters
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '')
}

/** Drop trailing edition qualifiers: "X (Deluxe Edition)", "X [2011 Remaster]", "X - Remastered", "X (1998)". */
function stripQualifiers(name: string): string {
  let s = name.trim()
  for (;;) {
    const bracket = s.match(/^(.+?)\s*[([<]([^()[\]<>]*)[)\]>]$/)
    const dash = s.match(/^(.+?)\s+[-–—]\s+([^-–—]+)$/)
    const m = [bracket, dash].find((x) => x && QUALIFIER.test(x[2]!))
    if (!m) return s
    s = m[1]!.trim()
  }
}

/** Normalised form of a name. Names made only of symbols (♡, ✝) keep their symbols, so they never collapse to "". */
function key(s: string, album = false): string {
  const k = clean(album ? stripQualifiers(s) : s)
  return k || s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

const tight = (s: string) => s.replace(/ /g, '')

/** The match key for an album. Spaces are ignored too: sources disagree on "MM..FOOD" vs "MM.. Food". */
export function normalise(artist: string, album: string): string {
  return `${tight(key(artist))}\u0000${tight(key(album, true))}`
}

export interface Matchable {
  artist: string
  name: string
  /** MusicBrainz release-group/album id, when known. */
  mbid?: string
}

export interface MatchResult<L, R> {
  /** Every match found. Names that collide (two editions of one album) can put an item in several pairs. */
  pairs: Array<[L, R]>
  unmatchedLocal: L[]
  unmatchedRemote: R[]
}

/**
 * Matching order: 1. MusicBrainz id when both sides have one. 2. The exact normalised key.
 * 3. Normalised album plus the first word of the artist, only when that is unique on both sides.
 */
export function matchAlbums<L extends Matchable, R extends Matchable>(local: L[], remote: R[]): MatchResult<L, R> {
  const pairs: Array<[L, R]> = []
  const doneL = new Set<L>()
  const doneR = new Set<R>()
  const pair = (l: L, r: R) => {
    pairs.push([l, r])
    doneL.add(l)
    doneR.add(r)
  }
  const group = <T>(items: T[], k: (t: T) => string | undefined) => {
    const m = new Map<string, T[]>()
    for (const t of items) {
      const key = k(t)
      if (key) m.set(key, [...(m.get(key) ?? []), t])
    }
    return m
  }

  const byMbid = group(local, (l) => l.mbid || undefined)
  for (const r of remote) for (const l of (r.mbid && byMbid.get(r.mbid)) || []) pair(l, r)

  const byKey = group(
    local.filter((l) => !doneL.has(l)),
    (l) => normalise(l.artist, l.name),
  )
  for (const r of remote) if (!doneR.has(r)) for (const l of byKey.get(normalise(r.artist, r.name)) ?? []) pair(l, r)

  const loose = (x: Matchable) => `${key(x.artist).split(' ')[0]}\u0000${tight(key(x.name, true))}`
  const looseL = group(
    local.filter((l) => !doneL.has(l)),
    loose,
  )
  const looseR = group(
    remote.filter((r) => !doneR.has(r)),
    loose,
  )
  for (const [k, rs] of looseR) {
    const ls = looseL.get(k)
    if (rs.length === 1 && ls?.length === 1) pair(ls[0]!, rs[0]!)
  }

  return { pairs, unmatchedLocal: local.filter((l) => !doneL.has(l)), unmatchedRemote: remote.filter((r) => !doneR.has(r)) }
}
