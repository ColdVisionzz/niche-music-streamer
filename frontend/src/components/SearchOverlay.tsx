import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { SearchResult } from '../api/subsonic'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { useLibrary } from '../lib/library'
import { fuzzy, mergeHits, searchLocal, type Hit } from '../lib/fuzzy'
import { navigate } from '../lib/router'
import { cx } from '../lib/format'
import s from './Library.module.css'

/** Matched characters of `text` wrapped in <mark>. */
function Highlight({ text, query }: { text: string; query: string }) {
  const m = fuzzy(query, text)
  if (!m) return <>{text}</>
  const hit = new Set(m.indices)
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
  const { playList, enqueue } = usePlayer()
  const { albums } = useLibrary()
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState(initial)
  const [server, setServer] = useState<{ q: string; r: SearchResult } | null>(null)
  const [active, setActive] = useState(0)
  const listId = useId()

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    ref.current?.showModal()
    return () => opener?.focus?.({ preventScroll: true })
  }, [])

  const q = query.trim()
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
  useEffect(() => setActive(0), [q])

  function choose(h: Hit, queue = false) {
    if (h.kind === 'song') queue ? enqueue([h.song]) : playList([h.song])
    else navigate(`/${h.kind}/${h.id}`)
    ref.current?.close()
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (hits.length) setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
    } else if (e.key === 'Enter' && hits[active]) {
      e.preventDefault()
      choose(hits[active]!, e.shiftKey)
    }
  }

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, listId])

  const label = { artist: 'artist', album: 'album', song: 'song' }
  return (
    <dialog ref={ref} className={s.overlay} aria-label="Search" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <div className={s.overlayHead}>
        <input
          className={s.overlayInput}
          // Not type="search": Chrome uses Esc there to clear the field, and the dialog never closes.
          type="text"
          enterKeyHint="search"
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls={listId}
          aria-activedescendant={hits.length ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          aria-label="Search your library"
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
        <p className={cx(s.hint, s.overlayKeys)}>
          <kbd>↑</kbd> <kbd>↓</kbd> move · <kbd>Enter</kbd> open or play · <kbd>Shift</kbd>+<kbd>Enter</kbd> queue a song · <kbd>Esc</kbd> close
        </p>
      </div>
      <p className={s.srOnly} aria-live="polite">
        {q ? `${hits.length} results` : ''}
      </p>
      <ul id={listId} role="listbox" aria-label="Results" className={s.overlayList}>
        {hits.map((h, i) => (
          <li
            key={`${h.kind}:${h.id}`}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            className={cx(s.overlayItem, i === active && s.overlayActive)}
            onPointerMove={() => setActive(i)}
            onClick={(e) => choose(h, e.shiftKey)}
          >
            <span className={s.faint}>{label[h.kind]}</span>
            <span className={s.overlayTitle}>
              <Highlight text={h.title} query={q} />
            </span>
            {h.sub && <span className={s.overlaySub}>{h.sub}</span>}
          </li>
        ))}
      </ul>
      {q && !hits.length && server?.q === q && <p className={s.overlayEmpty}>Nothing matches “{q}”.</p>}
    </dialog>
  )
}
