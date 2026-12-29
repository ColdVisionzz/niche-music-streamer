import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { SearchResult, Song } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { FIELDS } from '../player/persist'
import { useLibrary } from '../lib/library'
import { peopleOf } from '../lib/people'
import { fuzzy, mergeHits, splitArtists, searchMove, topResult, type Hit } from '../lib/fuzzy'
import { filterHits, parseQuery, partialKeys, pushRecent, readRecent, removeFilter, searchFiltered, wishFromSearch, withKey, type Filter, type Recent } from '../lib/query'
import { matchCommands, type CommandMatch } from '../lib/commands'
import { useBackCloses } from '../lib/router'
import { showModal } from '../lib/modal'
import { cx, formatTime } from '../lib/format'
import { enqueueFrom, playNextFrom } from '../lib/queueOrigin'
import { Cover } from './Cover'
import { useMenu } from '../lib/useMenu'
import { playOne } from './Radio'
import { Key, MOD, openShortcuts } from './Shortcuts'
import * as I from './Icons'
import s from './Library.module.css'

type Place = 'next' | 'last'
type Mods = { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }
/** Shift + Enter (or click) plays next, Ctrl or ⌘ + Enter adds to the end of the queue. */
const placeOf = (e: Mods): Place | undefined => (e.shiftKey ? 'next' : e.ctrlKey || e.metaKey ? 'last' : undefined)

/** Matched characters of `text` wrapped in <mark>: those of `query`, or the given `indices`. */
function Highlight({ text, query = '', indices }: { text: string; query?: string; indices?: number[] }) {
  const at = indices ?? fuzzy(query, text)?.indices
  if (!at) return <>{text}</>
  const hit = new Set(at)
  let i = 0
  return (
    <>
      {[...text].map((ch, k) => {
        const at = i
        i += ch.length
        return hit.has(at) ? <mark key={k}>{ch}</mark> : ch
      })}
    </>
  )
}

const EXAMPLES = { year: '1997 · 90s · 1990-1995', genre: 'shoegaze · "dream pop"', artist: 'slowdive' }

const filterLabel = (f: Filter) => (f.years ? (f.years[0] === f.years[1] ? `${f.years[0]}` : `${f.years[0]}–${f.years[1]}`) : f.value)

/** A song as the saved queue keeps it (player/persist.ts), without the API's paths and sizes. */
function trimSong(song: Song): Song {
  const out: Record<string, unknown> = {}
  for (const k of FIELDS) if (song[k] !== undefined) out[k] = song[k]
  return out as unknown as Song
}

/**
 * Type-to-search. Local fuzzy matches over the library index show at once;
 * the server's search3 results replace and extend them when they arrive. A native modal
 * <dialog> traps focus and closes on Esc; focus returns to where it was. Typed filters
 * (`genre:`, `year:`, `artist:`) narrow both, and an empty search lists recent picks.
 */
export function SearchOverlay({ initial, onClose }: { initial: string; onClose: () => void }) {
  const { client, notify } = useApp()
  const player = usePlayer()
  const { playSongs } = player
  const { albums } = useLibrary()
  const ref = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  // Recent picks, per user; sign-out clears them (session.ts).
  const recentKey = `niche.recent.${client.credentials.username}`
  const [recent, setRecent] = useState<Recent[]>(() => {
    try {
      return readRecent(localStorage.getItem(recentKey))
    } catch {
      return []
    }
  })
  const [query, setQuery] = useState(initial)
  const [server, setServer] = useState<{ q: string; r: SearchResult } | null>(null)
  const [active, setActive] = useState(0)
  /** Songs and albums queued from this overlay, by `kind:id`, and where: their rows say so. */
  const [queued, setQueued] = useState<Record<string, Place>>({})
  /** The last one queued, announced until the query changes. */
  const [added, setAdded] = useState<string>()
  const listId = useId()
  const opener = useRef<HTMLElement | null>(null)
  const leave = useBackCloses(() => ref.current?.close())

  useEffect(() => {
    opener.current = document.activeElement as HTMLElement | null
    showModal(ref.current)
    // After the letter that opened it. WebKit puts the caret before it, and the next ones too.
    input.current?.setSelectionRange(initial.length, initial.length)
    return () => opener.current?.focus?.({ preventScroll: true })
  }, [])

  // A leading `>` is command mode: commands instead of search results.
  const command = query.startsWith('>')
  const q = command ? '' : query.trim()
  const parsed = useMemo(() => parseQuery(command ? '' : query), [command, query])
  /** What search3 is asked: the query without its filters. */
  const text = parsed.text
  const keys = command ? [] : partialKeys(query)
  const commands = useMemo(() => (command ? matchCommands(query.slice(1)) : []), [command, query])
  /** What the last command said was wrong with its argument. */
  const [problem, setProblem] = useState<string>()
  useEffect(() => {
    if (!text) return
    let live = true
    // Debounce: wait for a pause in typing before asking the server.
    const t = setTimeout(() => {
      client.search(text).then(
        (r) => live && setServer({ q: text, r }),
        () => {
          /* the local results stay */
        },
      )
    }, 150)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [client, text])

  const hits = useMemo(() => {
    const local = albums ? searchFiltered(albums, parsed) : []
    const found = text && server?.q === text ? { ...server.r, artist: splitArtists(server.r.artist, text, peopleOf(albums)) } : null
    return filterHits(mergeHits(local, found), parsed.filters, albums ?? [])
  }, [albums, parsed, text, server])
  /** The best match by name across kinds, first and on Enter; the sections keep it too. */
  const top = useMemo(() => topResult(hits, text), [hits, text])
  /** What the keys move through: the top result, then the sections. */
  const rows = useMemo(() => (top ? [top, ...hits] : hits), [top, hits])
  /** An empty search lists the recent picks instead. */
  const showRecent = !command && !q
  /** No album for the text, once the server has said so: a last row offers to request it. Its index is rows.length. */
  const wish = !command && text.length >= 3 && server?.q === text && !hits.some((h) => h.kind === 'album')
  // Server hits landing above a row you arrowed or pointed to don't move you off it: Enter still
  // picks what is highlighted. The top row stays "the best match", whichever that now is.
  const [drawn, setDrawn] = useState(rows)
  if (drawn !== rows) {
    setDrawn(rows)
    const was = active > 0 && !command && !showRecent ? drawn[active] : undefined
    const j = was ? rows.findIndex((h, k) => k >= (top ? 1 : 0) && h.kind === was.kind && h.id === was.id) : -1
    if (j > 0 && j !== active) setActive(j)
  }
  useEffect(() => {
    setActive(0)
    setAdded(undefined)
    setProblem(undefined)
  }, [query])

  function saveRecent(next: Recent[]) {
    setRecent(next)
    try {
      localStorage.setItem(recentKey, JSON.stringify(next))
    } catch {
      /* storage full or unavailable: the list lasts until the overlay closes */
    }
  }
  function forget(r: Recent) {
    const next = recent.filter((x) => x !== r)
    saveRecent(next)
    setActive((a) => Math.max(0, Math.min(a, next.length - 1)))
    input.current?.focus()
  }
  function remember(h: Hit | Recent) {
    const sub = h.kind === 'song' ? `${h.song.artist} — ${h.song.album}` : h.kind === 'album' ? h.sub : undefined
    const coverArt = h.kind === 'artist' ? artistCover.get(h.id) : 'album' in h ? h.album.coverArt : 'song' in h ? h.song.coverArt : h.coverArt
    const base = { id: h.id, title: h.title, sub, coverArt }
    saveRecent(pushRecent(recent, h.kind === 'song' ? { ...base, kind: 'song', song: trimSong(h.song) } : { ...base, kind: h.kind }))
  }

  /** Replaces the query from a button, and puts focus back in the field to keep typing. */
  function edit(next: string) {
    setQuery(next)
    input.current?.focus()
  }

  /**
   * Puts a song or a whole album next, or last. The overlay stays open, to queue more: closing it
   * would send focus back to the opener with a focus ring, as if Tab had moved it, and nothing
   * would show what was queued.
   */
  async function queue(h: Hit | Recent, place: Place) {
    if (h.kind === 'artist') return
    try {
      const songs = h.kind === 'song' ? [h.song] : (await client.getAlbum(h.id)).song
      ;(place === 'next' ? playNextFrom : enqueueFrom)(player, songs)
    } catch (err) {
      return notify(err instanceof Error ? err.message : 'could not load the album', 'error')
    }
    setQueued((x) => ({ ...x, [`${h.kind}:${h.id}`]: place }))
    setAdded(place === 'next' ? `“${h.title}” plays next` : `Added “${h.title}” to the queue`)
  }

  function choose(h: Hit | Recent, place?: Place) {
    if (place && h.kind !== 'artist') return void queue(h, place)
    remember(h)
    if (h.kind === 'song') playOne(h.song)
    else leave(`/${h.kind}/${h.id}`)
    ref.current?.close()
    // On a new page the opener (a sidebar link, the search button) is the wrong target. close() just
    // refocused it, and Enter would follow it instead of playing the album: drop focus.
    if (h.kind !== 'song') {
      opener.current = null
      ;(document.activeElement as HTMLElement | null)?.blur()
    }
  }

  /** The wishlist, its reply box filled in from the text. */
  function request() {
    const { artist, album } = wishFromSearch(text)
    leave(`/wishlist?${new URLSearchParams({ artist, album })}`)
    opener.current = null
    ref.current?.close()
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  function run({ command: c, arg }: CommandMatch) {
    // Enter on a command that needs an argument fills it in, to type the argument.
    if (c.args && !arg) return setQuery(`>${c.title} `)
    let away = false
    const said = c.run(
      {
        player,
        client,
        go: (path) => {
          // The same hash fires no hashchange: replacing would leave a dead Back entry.
          if (location.hash !== '#' + path) leave(path)
          away = true
        },
        // Once this overlay's Back entry is gone: opened now, the sheet's entry would go with it.
        openShortcuts: () => addEventListener('popstate', openShortcuts, { once: true }),
        notify,
      },
      arg,
    )
    if (typeof said === 'string') return setProblem(said)
    if (away) opener.current = null
    ref.current?.close()
    if (away) (document.activeElement as HTMLElement | null)?.blur()
  }

  /** The top result's play button: a song plays as on Enter, an album plays instead of opening. */
  function playTop(h: Hit) {
    if (h.kind !== 'album') return choose(h)
    remember(h)
    ref.current?.close()
    client.getAlbum(h.id).then(
      (a) => playSongs(a.song),
      (err) => notify(err instanceof Error ? err.message : 'could not load the album', 'error'),
    )
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    // Enter and the arrows are the input method's while it is composing (Japanese, Chinese, Korean).
    if (e.nativeEvent.isComposing) return
    if (command) {
      const m = commands[active]
      const next = searchMove(
        commands.map(() => 'song'),
        active,
        e.key,
      )
      if (next !== undefined) setActive(next)
      else if (e.key === 'Enter' && m) run(m)
      else if (e.key === 'Tab' && m && !e.shiftKey) setQuery(`>${m.command.title}${m.command.args ? ' ' : ''}${m.arg}`)
      else return
      e.preventDefault()
      return
    }
    // Tab completes a half-typed filter key; otherwise it moves focus as usual.
    if (e.key === 'Tab' && !e.shiftKey && q && keys[0]) {
      e.preventDefault()
      return setQuery(withKey(query, keys[0]))
    }
    const list = showRecent ? recent : rows
    const next = searchMove(
      // Recent picks are one list, newest first, whatever their kind.
      // The request row moves like one more song: after the song list, or a section of its own.
      showRecent ? recent.map(() => 'song') : [...(top ? (['top'] as const) : []), ...hits.map((h) => h.kind), ...(wish ? (['song'] as const) : [])],
      active,
      e.key,
    )
    if (next !== undefined) {
      e.preventDefault()
      setActive(next)
    } else if (e.key === 'Enter' && wish && active === rows.length) {
      e.preventDefault()
      request()
    } else if (e.key === 'Enter' && list[active]) {
      e.preventDefault()
      choose(list[active]!, placeOf(e))
    }
  }

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, listId])

  // Navidrome artist images are often empty, so an artist shows its first album's cover.
  const artistCover = useMemo(() => {
    const m = new Map<string, string | undefined>()
    const people = peopleOf(albums)
    for (const a of albums ?? []) for (const p of people.ofAlbum(a)) if (!m.has(p.id)) m.set(p.id, a.coverArt)
    return m
  }, [albums])

  // Right-click or a held touch on a song or an album: its menu, over the search.
  const menu = useMenu((el) => {
    const h = [...(top ? [top] : []), ...(showRecent ? recent : hits)].find((x) => `${x.kind}:${x.id}` === el.closest<HTMLElement>('[data-hit]')?.dataset.hit)
    if (h?.kind === 'song') return { song: h.song }
    const album = h?.kind === 'album' && albums?.find((a) => a.id === h.id)
    return album ? { album } : undefined
  })

  const options = command ? commands : showRecent ? recent : rows
  const count = options.length + (wish ? 1 : 0)
  const sections = (['artist', 'album', 'song'] as const)
    .map((kind) => ({ kind, items: hits.flatMap((h, i) => (h.kind === kind ? [{ h, i: i + (top ? 1 : 0) }] : [])) }))
    .filter((x) => x.items.length)
  const title = { artist: 'artists', album: 'albums', song: 'songs' }
  const option = (h: Hit | Recent, i: number) => ({
    id: `${listId}-${i}`,
    role: 'option',
    'data-hit': `${h.kind}:${h.id}`,
    'aria-selected': i === active,
    onPointerMove: () => setActive(i),
    onClick: (e: Mods) => choose(h, placeOf(e)),
  })
  /** What a row says once it is queued. */
  const said = (h: Hit | Recent) => ({ next: 'plays next', last: 'queued' })[queued[`${h.kind}:${h.id}`]!] as string | undefined
  /** Play next and add to queue, for the pointer: the keys have Shift and Ctrl + Enter, and an option holds no tab stop. */
  const queueButtons = (h: Hit | Recent) => (
    <span className={s.overlayQueue}>
      {(['next', 'last'] as const).map((place) => (
        <button
          key={place}
          className="icon-button"
          tabIndex={-1}
          title={place === 'next' ? 'play next' : 'add to queue'}
          aria-label={place === 'next' ? `Play ${h.title} next` : `Add ${h.title} to the queue`}
          onClick={(e) => {
            e.stopPropagation()
            void queue(h, place)
          }}
        >
          {place === 'next' ? <I.PlayNext /> : <I.Queue />}
        </button>
      ))}
    </span>
  )

  return (
    <dialog
      ref={ref}
      className={s.overlay}
      aria-label="Search"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      <div className={s.overlayHead}>
        <div className={s.overlayField}>
          {/* Command mode names itself where the search icon was; the typed `>` stays in the field. */}
          {command ? (
            <span className={s.modeChip} aria-hidden="true">
              commands
            </span>
          ) : (
            <I.Search />
          )}
          <input
            className={s.overlayInput}
            // Not type="search": Chrome uses Esc there to clear the field, and the dialog never closes.
            type="text"
            enterKeyHint="search"
            role="combobox"
            aria-expanded={count > 0}
            aria-controls={
              command
                ? `${listId}-list-command`
                : showRecent
                  ? `${listId}-list-recent`
                  : [...(top ? [`${listId}-list-top`] : []), ...sections.map((x) => `${listId}-list-${x.kind}`), ...(wish ? [`${listId}-list-wish`] : [])].join(' ') || undefined
            }
            aria-activedescendant={count ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            aria-label={command ? 'Run a command' : 'Search your library'}
            placeholder={command ? 'type a command' : 'artists, albums or songs'}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {query && (
            <button className={cx('icon-button', s.overlayClear)} aria-label="Clear the search" onClick={() => edit('')}>
              <I.Close />
            </button>
          )}
        </div>
        <button className={cx('link-button', s.overlayClose)} onClick={() => ref.current?.close()}>
          cancel
        </button>
        {(parsed.filters.length > 0 || keys.length > 0) && (
          <div className={s.queryRow}>
            {parsed.filters.map((f) => (
              <button key={f.start} className={s.queryChip} onClick={() => edit(removeFilter(query, f))} aria-label={`Remove the filter ${f.key} ${f.value}`}>
                {f.key}: <b>{filterLabel(f)}</b> <I.Close />
              </button>
            ))}
            {keys.length > 0 && (
              <p className={s.queryKeys}>
                <span className="label">filters</span>
                {keys.map((k) => (
                  <button key={k} className={s.queryKey} onClick={() => edit(withKey(query, k))}>
                    <b>{k}:</b>
                    {EXAMPLES[k]}
                  </button>
                ))}
                {q && (
                  <span className={s.overlayKeys}>
                    <kbd>Tab</kbd> completes
                  </span>
                )}
              </p>
            )}
          </div>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {problem ?? (added ?? (q ? `${hits.length} results` : command ? `${commands.length} commands` : ''))}
      </p>
      {problem && <p className={s.overlayProblem}>{problem}</p>}
      <div className={s.overlayBody} {...menu}>
        {showRecent && !recent.length && (
          <div className={s.overlayHello}>
            <I.Search />
            <p>find any artist, album or song as you type. narrow it down with a filter, or run a command.</p>
            <button className="chip" onClick={() => edit('>')}>
              <I.Keyboard /> commands
            </button>
          </div>
        )}
        {showRecent && recent.length > 0 && (
          <section className={s.overlaySection}>
            <div className={s.recentHead}>
              <h3 className={s.overlayLabel} id={`${listId}-recent`}>
                recent searches
              </h3>
              <button
                className="link-button"
                onClick={() => {
                  saveRecent([])
                  input.current?.focus()
                }}
              >
                clear all
              </button>
            </div>
            <ul id={`${listId}-list-recent`} role="listbox" aria-labelledby={`${listId}-recent`} className={cx(s.overlay_song, s.recentList)}>
              {recent.map((r, i) => (
                <li key={`${r.kind}:${r.id}`} {...option(r, i)} className={cx(s.overlayItem, i === active && s.overlayActive)}>
                  {r.kind === 'artist' && !r.coverArt ? (
                    <span className={cx(s.recentArt, s.chipInitial)} aria-hidden="true">
                      {[...r.title][0]?.toUpperCase()}
                    </span>
                  ) : (
                    <Cover id={r.coverArt} albumId={r.kind === 'song' ? r.song.albumId : undefined} size={40} className={r.kind === 'artist' ? s.recentArt : undefined} />
                  )}
                  <span className={s.overlayText}>
                    <span className={s.overlayTitle}>{r.title}</span>
                    <span className={s.overlaySub}>
                      {said(r) ?? r.kind}
                      {r.sub && ` · ${r.sub}`}
                    </span>
                  </span>
                  {r.kind !== 'artist' && queueButtons(r)}
                  <button
                    className={cx('icon-button', s.recentRemove)}
                    aria-label={`Remove “${r.title}” from recent`}
                    onClick={(e) => {
                      e.stopPropagation()
                      forget(r)
                    }}
                  >
                    <I.Close />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {command && commands.length > 0 && (
          <section className={s.overlaySection}>
            <h3 className={s.overlayLabel} id={`${listId}-command`}>
              commands
            </h3>
            <ul id={`${listId}-list-command`} role="listbox" aria-labelledby={`${listId}-command`} className={s.overlay_command}>
              {commands.map((m, i) => (
                <li
                  key={m.command.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onPointerMove={() => setActive(i)}
                  onClick={() => run(m)}
                  className={cx(s.overlayItem, i === active && s.overlayActive)}
                >
                  <span>
                    <Highlight text={m.command.title} indices={m.indices} />
                  </span>
                  {m.arg ? <span>{m.arg}</span> : m.command.args && <span className={s.commandArgs}>{m.command.args}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {top && (
          <section className={s.overlaySection}>
            <h3 className={s.overlayLabel} id={`${listId}-top`}>
              top result
            </h3>
            <ul id={`${listId}-list-top`} role="listbox" aria-labelledby={`${listId}-top`} className={s.overlayTop}>
              <li {...option(top, 0)} className={cx(s.overlayItem, active === 0 && s.overlayActive)}>
                {top.kind === 'artist' && !artistCover.get(top.id) ? (
                  <span className={cx(s.recentArt, s.chipInitial)} aria-hidden="true">
                    {[...top.title][0]?.toUpperCase()}
                  </span>
                ) : (
                  <Cover
                    id={top.kind === 'artist' ? artistCover.get(top.id) : top.kind === 'album' ? top.album.coverArt : top.song.coverArt}
                    albumId={top.kind === 'song' ? top.song.albumId : undefined}
                    size={120}
                    className={top.kind === 'artist' ? s.recentArt : undefined}
                  />
                )}
                <span className={s.overlayText}>
                  <span className={s.overlayTitle}>
                    <Highlight text={top.title} query={text} />
                  </span>
                  <span className={s.overlaySub}>
                    <span className={s.kind}>{said(top) ?? top.kind}</span>
                    {top.kind === 'album' ? top.album.artist : top.kind === 'song' ? `${top.song.artist} — ${top.song.album}` : ''}
                  </span>
                </span>
                {top.kind !== 'artist' && queueButtons(top)}
                {top.kind !== 'artist' && (
                  // For the pointer: Enter already plays a song or opens an album, and an option holds no tab stop.
                  <button
                    className={cx('play-button', s.topPlay)}
                    tabIndex={-1}
                    aria-label={`Play ${top.title}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      playTop(top)
                    }}
                  >
                    <I.Play />
                  </button>
                )}
              </li>
            </ul>
          </section>
        )}
        {sections.map(({ kind, items }) => (
          <section key={kind} className={s.overlaySection}>
            <h3 className={s.overlayLabel} id={`${listId}-${kind}`}>
              {title[kind]}
            </h3>
            <ul id={`${listId}-list-${kind}`} role="listbox" aria-labelledby={`${listId}-${kind}`} className={s[`overlay_${kind}`]}>
              {items.map(({ h, i }) => (
                <li key={`${h.kind}:${h.id}`} {...option(h, i)} className={cx(s.overlayItem, i === active && s.overlayActive)}>
                  {h.kind === 'artist' ? (
                    artistCover.get(h.id) ? (
                      <Cover id={artistCover.get(h.id)} size={120} className={s.chipArt} />
                    ) : (
                      <span className={cx(s.chipArt, s.chipInitial)} aria-hidden="true">
                        {[...h.title][0]?.toUpperCase()}
                      </span>
                    )
                  ) : (
                    <Cover id={h.kind === 'album' ? h.album.coverArt : h.song.coverArt} albumId={h.kind === 'song' ? h.song.albumId : undefined} size={h.kind === 'album' ? 120 : 40} />
                  )}
                  <span className={s.overlayText}>
                    <span className={s.overlayTitle}>
                      <Highlight text={h.title} query={text} />
                    </span>
                    {h.kind === 'artist' && <span className={s.overlaySub}>artist</span>}
                    {h.kind === 'album' && <span className={s.overlaySub}>{said(h) ?? h.album.artist}</span>}
                    {h.kind === 'song' && (
                      <span className={s.overlaySub}>
                        {h.song.artist} — {h.song.album}
                      </span>
                    )}
                  </span>
                  {h.kind !== 'artist' && queueButtons(h)}
                  {h.kind === 'song' && <span className={s.overlayTime}>{said(h) ?? formatTime(h.song.duration)}</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {q && !hits.length && (text ? server?.q === text : parsed.filters.length > 0) && <p className={s.overlayEmpty}>no matches for “{q}”</p>}
        {command && !commands.length && <p className={s.overlayEmpty}>no command matches “{query.slice(1).trim()}”</p>}
      </div>
      {wish && (
        <ul id={`${listId}-list-wish`} role="listbox" aria-label="Not in the library" className={cx(s.overlay_command, s.overlayWish)}>
          <li
            id={`${listId}-${rows.length}`}
            role="option"
            aria-selected={active === rows.length}
            onPointerMove={() => setActive(rows.length)}
            onClick={request}
            className={cx(s.overlayItem, active === rows.length && s.overlayActive)}
          >
            <I.Plus />
            <span>
              not here? request “<mark>{text}</mark>” on the wishlist
            </span>
          </li>
        </ul>
      )}
      {/* The keys, as a quiet footer; phones have none to press. */}
      <p className={s.overlayKeys}>
        {command ? (
          <>
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd> move
            </span>
            <span>
              <kbd>Tab</kbd> complete
            </span>
            <span>
              <kbd>Enter</kbd> run
            </span>
          </>
        ) : (
          <>
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd>
              <Key k="←" />
              <Key k="→" /> move
            </span>
            <span>
              <kbd>Enter</kbd> open or play
            </span>
            <span>
              <kbd>Shift</kbd>
              <kbd>Enter</kbd> play next
            </span>
            <span>
              <kbd>{MOD}</kbd>
              <kbd>Enter</kbd> queue
            </span>
            <span>
              <kbd>&gt;</kbd> commands
            </span>
          </>
        )}
      </p>
    </dialog>
  )
}
