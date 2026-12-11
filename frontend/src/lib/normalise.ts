// Matches albums across Navidrome, Last.fm and RateYourMusic, which spell the same record
// differently ("CRASH (Deluxe)" vs "Crash", "Björk" vs "Bjork", "&" vs "and").

const QUALIFIER = /deluxe|remaster(ed)?|expanded|anniversary|bonus tracks?|explicit|edition|^\s*\d{4}\s*$/i

export function clean(s: string): string {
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

// Every match pass, play count and radio pick normalises the same few thousand names again: once each.
// grows with every distinct name seen (library and history, some 10k strings); never cleared.
const keyMemo = [new Map<string, string>(), new Map<string, string>()]

/** Normalised form of a name. Names made only of symbols (♡, ✝) keep their symbols, so they never collapse to "". */
function key(s: string, album = false): string {
  const memo = keyMemo[+album]!
  let k = memo.get(s)
  if (k === undefined) {
    k = clean(album ? stripQualifiers(s) : s) || s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
    memo.set(s, k)
  }
  return k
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

// Track titles and artists credit guests in many ways: "X (feat. Y)", "X [feat. Y]", "X ft. Y".
const FEAT_BRACKET = /\s*[([]\s*(?:feat\.?|ft\.?|featuring)\s[^)\]]*[)\]]/gi
const FEAT_TAIL = /\s+(?:feat\.?|ft\.|featuring)\s.*$/i
const stripFeat = (s: string) => s.replace(FEAT_BRACKET, '').replace(FEAT_TAIL, '').trim() || s

/** Drop trailing version suffixes: "X - Remastered 2011", "X (Live)", "X (Live at Carnegie Hall)". */
function stripVersion(title: string): string {
  let s = title.trim()
  for (;;) {
    const bracket = s.match(/^(.+?)\s*[([]([^()[\]]*)[)\]]$/)
    const dash = s.match(/^(.+?)\s+[-–—]\s+([^-–—]+)$/)
    const m = [bracket, dash].find((x) => x && /remaster|\blive\b/i.test(x[2]!))
    if (!m) return s
    s = m[1]!.trim()
  }
}

/**
 * Match keys for a track: `exact` keeps a version suffix ("- Live", "(Remastered 2011)"), `base`
 * drops it. Guest credits are always dropped. Try `exact` first, so a live take only falls
 * back to the studio one when the other side has no live take.
 */
export function trackKeys(artist: string, title: string): { exact: string; base: string } {
  const id = `${artist}\u0000${title}`
  let k = trackMemo.get(id)
  if (!k) {
    const a = tight(key(stripFeat(artist)))
    const t = stripFeat(title)
    trackMemo.set(id, (k = { exact: `${a}\u0000${tight(key(t))}`, base: `${a}\u0000${tight(key(stripVersion(t)))}` }))
  }
  return k
}
// like keyMemo, an entry per distinct artist and title seen; the objects are shared, so never changed.
const trackMemo = new Map<string, { exact: string; base: string }>()

/** The artists credited in "A & B", "A, B", "A x B", "A / B" (the whole name first). */
export function creditedArtists(artist: string): string[] {
  return [...new Set([artist, ...artist.split(/\s*(?:\/|,|&| x |•)\s*/i).filter(Boolean)])]
}

/**
 * Finds a library album by an outside artist and album name (a Last.fm scrobble): the normalised
 * key, tried with every credited artist on both sides. The first album with a key wins.
 */
export function albumFinder<T extends Matchable & { artists?: Array<{ name: string }> }>(albums: T[]): (artist: string, name: string) => T | undefined {
  const byKey = new Map<string, T>()
  for (const a of albums)
    for (const artist of new Set([a.artist, ...(a.artists ?? []).map((x) => x.name), ...creditedArtists(a.artist)])) {
      const k = normalise(artist, a.name)
      if (!byKey.has(k)) byKey.set(k, a)
    }
  return (artist, name) => {
    if (!name) return undefined
    for (const part of creditedArtists(artist)) {
      const hit = byKey.get(normalise(part, name))
      if (hit) return hit
    }
    return undefined
  }
}

/**
 * Finds a library artist by an outside name (a Last.fm artist): its id and the cover of its
 * first album in `albums`, as the search overlay shows artists. Credited artists count.
 */
export function artistFinder(albums: Array<{ artist: string; artistId?: string; coverArt?: string; artists?: Array<{ id?: string; name: string }> }>) {
  const byKey = new Map<string, { id: string; coverArt?: string }>()
  const add = (name: string, id: string | undefined, coverArt: string | undefined) => {
    const k = tight(key(name))
    if (id && !byKey.has(k)) byKey.set(k, { id, coverArt })
  }
  for (const a of albums) {
    add(a.artist, a.artistId, a.coverArt)
    for (const x of a.artists ?? []) add(x.name, x.id, a.coverArt)
  }
  return (name: string) => {
    for (const part of creditedArtists(name)) {
      const hit = byKey.get(tight(key(part)))
      if (hit) return hit
    }
    return undefined
  }
}
