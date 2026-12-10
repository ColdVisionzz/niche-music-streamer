import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { SearchResult } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useLibrary } from '../lib/library'
import { fuzzy, mergeHits, searchLocal, searchMove, type Hit } from '../lib/fuzzy'
import { matchCommands, type CommandMatch } from '../lib/commands'
import { useBackCloses } from '../lib/router'
import { cx, formatTime } from '../lib/format'
import { Cover } from './Cover'
import { openShortcuts } from './Shortcuts'
import s from './Library.module.css'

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

/**
 * Type-to-search. Local fuzzy matches over the library index show at once;
 * the server's search3 results replace and extend them when they arrive. A native modal
 * <dialog> traps focus and closes on Esc; focus returns to where it was.
 */
export function SearchOverlay({ initial, onClose }: { initial: string; onClose: () => void }) {
  const { client } = useApp()
  const player = usePlayer()
  const { playSongs, enqueue } = player
  const { albums } = useLibrary()
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState(initial)
  const [server, setServer] = useState<{ q: string; r: SearchResult } | null>(null)
  const [active, setActive] = useState(0)
  /** Ids of songs queued from this overlay: their rows say so. */
  const [queued, setQueued] = useState<string[]>([])
  /** The last song queued, announced until the query changes. */
  const [added, setAdded] = useState<string>()
  const listId = useId()
  const opener = useRef<HTMLElement | null>(null)
  const leave = useBackCloses(() => ref.current?.close())

  useEffect(() => {
    opener.current = document.activeElement as HTMLElement | null
    ref.current?.showModal()
    return () => opener.current?.focus?.({ preventScroll: true })
  }, [])

  // A leading `>` is command mode: commands instead of search results.
  const command = query.startsWith('>')
  const q = command ? '' : query.trim()
  const commands = useMemo(() => (command ? matchCommands(query.slice(1)) : []), [command, query])
  /** What the last command said was wrong with its argument. */
  const [problem, setProblem] = useState<string>()
  useEffect(() => {
    if (!q) return
    let live = true
    // Debounce: wait for a pause in typing before asking the server.
    const t = setTimeout(() => {
      client.search(q).then(
        (r) => live && setServer({ q, r }),
        () => {
          /* the local results stay */
        },
      )
    }, 150)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [client, q])

  const hits = useMemo(() => {
    if (!q) return []
    return mergeHits(albums ? searchLocal(albums, q) : [], server?.q === q ? server.r : null)
  }, [albums, q, server])
  useEffect(() => {
    setActive(0)
    setAdded(undefined)
    setProblem(undefined)
  }, [q, command && query])

  function choose(h: Hit, queue = false) {
    // Queuing keeps the overlay open, to queue more. Closing it would send focus back to the
    // opener with a focus ring, as if Tab had moved it, and nothing would show the song was queued.
    if (h.kind === 'song' && queue) {
      enqueue([h.song])
      setQueued((x) => [...x, h.id])
      setAdded(h.title)
      return
    }
    if (h.kind === 'song') playSongs([h.song])
    else leave(`/${h.kind}/${h.id}`)
    ref.current?.close()
    // On a new page the opener (a sidebar link, the search button) is the wrong target. close() just
    // refocused it, and Enter would follow it instead of playing the album: drop focus.
    if (h.kind !== 'song') {
      opener.current = null
      ;(document.activeElement as HTMLElement | null)?.blur()
    }
  }

  function run({ command: c, arg }: CommandMatch) {
    // Enter on a command that needs an argument fills it in, to type the argument.
    if (c.args && !arg) return setQuery(`>${c.title} `)
    let away = false
    const said = c.run(
      {
        player,
        go: (path) => {
          // The same hash fires no hashchange: replacing would leave a dead Back entry.
          if (location.hash !== '#' + path) leave(path)
          away = true
        },
        // Once this overlay's Back entry is gone: opened now, the sheet's entry would go with it.
        openShortcuts: () => addEventListener('popstate', openShortcuts, { once: true }),
      },
      arg,
    )
    if (typeof said === 'string') return setProblem(said)
    if (away) opener.current = null
    ref.current?.close()
    if (away) (document.activeElement as HTMLElement | null)?.blur()
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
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
    const next = searchMove(
      hits.map((h) => h.kind),
      active,
      e.key,
    )
    if (next !== undefined) {
      e.preventDefault()
      setActive(next)
    } else if (e.key === 'Enter' && hits[active]) {
      e.preventDefault()
      choose(hits[active]!, e.shiftKey)
    }
  }

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, listId])

  // Navidrome artist images are often empty, so an artist shows its first album's cover.
  const artistCover = useMemo(() => {
    const m = new Map<string, string | undefined>()
    for (const a of albums ?? []) if (a.artistId && !m.has(a.artistId)) m.set(a.artistId, a.coverArt)
    return m
  }, [albums])

  const sections = (['artist', 'album', 'song'] as const)
    .map((kind) => ({ kind, items: hits.flatMap((h, i) => (h.kind === kind ? [{ h, i }] : [])) }))
    .filter((x) => x.items.length)
  const title = { artist: 'artists', album: 'albums', song: 'songs' }
  const option = (h: Hit, i: number) => ({
    id: `${listId}-${i}`,
    role: 'option',
    'aria-selected': i === active,
    onPointerMove: () => setActive(i),
    onClick: (e: { shiftKey: boolean }) => choose(h, e.shiftKey),
  })

  return (
    <dialog
      ref={ref}
      className={s.overlay}
      aria-label="Search"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      <div className={cx(s.overlayHead, command && s.overlayCommand)}>
        <input
          className={s.overlayInput}
          // Not type="search": Chrome uses Esc there to clear the field, and the dialog never closes.
          type="text"
          enterKeyHint="search"
          role="combobox"
          aria-expanded={(command ? commands : hits).length > 0}
          aria-controls={command ? `${listId}-list-command` : sections.map((x) => `${listId}-list-${x.kind}`).join(' ') || undefined}
          aria-activedescendant={(command ? commands : hits).length ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          aria-label={command ? 'Run a command' : 'Search your library'}
          placeholder="search your library"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <button className={cx('link-button', s.overlayClose)} onClick={() => ref.current?.close()}>
          [esc] close
        </button>
        {command ? (
          <p className={cx(s.hint, s.overlayKeys)}>
            <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>Tab</kbd> complete · <kbd>Enter</kbd> run · <kbd>Esc</kbd> close
          </p>
        ) : (
          <p className={cx(s.hint, s.overlayKeys)}>
            <kbd>↑</kbd> <kbd>↓</kbd> sections and songs · <kbd>←</kbd> <kbd>→</kbd> along a row · <kbd>Enter</kbd> open or play ·{' '}
            <kbd>Shift</kbd>+<kbd>Enter</kbd> queue a song · <kbd>&gt;</kbd> commands · <kbd>Esc</kbd> close
          </p>
        )}
      </div>
      <p className="sr-only" aria-live="polite">
        {problem ?? (added ? `Added “${added}” to the queue` : q ? `${hits.length} results` : command ? `${commands.length} commands` : '')}
      </p>
      {problem && <p className={s.overlayProblem}>{problem}</p>}
      <div className={s.overlayBody}>
        {command && commands.length > 0 && (
          <section className={s.overlaySection}>
            <h3 className={cx('label', s.overlayLabel)} id={`${listId}-command`}>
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
        {sections.map(({ kind, items }) => (
          <section key={kind} className={s.overlaySection}>
            <h3 className={cx('label', s.overlayLabel)} id={`${listId}-${kind}`}>
              {title[kind]}
            </h3>
            <ul id={`${listId}-list-${kind}`} role="listbox" aria-labelledby={`${listId}-${kind}`} className={s[`overlay_${kind}`]}>
              {items.map(({ h, i }) => (
                <li key={`${h.kind}:${h.id}`} {...option(h, i)} className={cx(s.overlayItem, i === active && s.overlayActive)}>
                  {h.kind === 'artist' ? (
                    artistCover.get(h.id) ? (
                      <Cover id={artistCover.get(h.id)} size={40} className={s.chipArt} />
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
                      <Highlight text={h.title} query={q} />
                    </span>
                    {h.kind === 'album' && <span className={s.overlaySub}>{h.album.artist}</span>}
                    {h.kind === 'song' && (
                      <span className={s.overlaySub}>
                        {h.song.artist} — {h.song.album}
                      </span>
                    )}
                  </span>
                  {h.kind === 'song' && <span className={s.overlayTime}>{queued.includes(h.id) ? 'queued' : formatTime(h.song.duration)}</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {q && !hits.length && server?.q === q && <p className={s.overlayEmpty}>Nothing matches “{q}”.</p>}
      {command && !commands.length && <p className={s.overlayEmpty}>No command matches “{query.slice(1).trim()}”.</p>}
    </dialog>
  )
}
