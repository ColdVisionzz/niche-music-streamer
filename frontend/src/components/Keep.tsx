// Keeping music on this device (lib/offline.ts): the ↓ on an album and on the liked songs, and `>keep offline`.
import type { Album } from '../api/subsonic'
import { useApp } from '../AppContext'
import { commands } from '../lib/commands'
import { cx } from '../lib/format'
import { useHearts } from '../lib/hearts'
import { loadedAlbum } from '../lib/library'
import { canKeep, pin, standing, useKept } from '../lib/offline'
import * as I from './Icons'
import s from './Library.module.css'

/** The toast after a change, with the way back. */
export function useKeep() {
  const { notify } = useApp()
  return (what: Album | 'liked', on: boolean) => {
    pin(what, on)
    const name = what === 'liked' ? 'your liked songs' : `“${what.name}”`
    if (on) notify(`keeping ${name} on this device`)
    else notify(`${name} no longer kept offline`, 'info', { action: { label: 'undo', run: () => pin(what, true) } })
  }
}

/** The ↓: off, then a count while the songs come in, then lit. Nothing where the browser can't keep music (plain http). */
export function KeepButton({ of }: { of: Album | 'liked' }) {
  const kept = useKept()
  const keep = useKeep()
  const { songs } = useHearts()
  if (!canKeep()) return null
  const { on, here, total, all } = standing(kept, of, songs)
  const label = !on ? 'keep offline' : all ? 'kept offline: remove from this device' : `keeping offline, ${here} of ${total}: stop`
  return (
    <>
      <button className={cx('icon-button', on && 'is-on')} aria-pressed={on} aria-label={label} title={label} onClick={() => keep(of, !on)}>
        <I.Keep filled={all} />
      </button>
      {on && !all && (
        <span className={s.keeping} role="status">
          {here}/{total}
        </span>
      )}
    </>
  )
}

/** A bar of characters, as a terminal draws one: [######----] */
export function CharBar({ value, width = 24 }: { value: number; width?: number }) {
  const full = Math.round(Math.max(0, Math.min(1, value)) * width)
  return (
    <span className={s.charBar} aria-hidden="true">
      [<b>{'#'.repeat(full)}</b>
      {'-'.repeat(width - full)}]
    </span>
  )
}

commands.push({
  id: 'keep',
  title: 'keep offline',
  keywords: ['download', 'offline', 'save', 'device'],
  run: ({ player: p, notify }) => {
    if (!canKeep()) return 'this needs https'
    const album = p.current && loadedAlbum(p.current.albumId)
    if (!album) return 'nothing is playing: keeps the album that is'
    pin(album, true)
    notify(`keeping “${album.name}” on this device`)
  },
})
commands.push({ id: 'go-offline', title: 'go offline', keywords: ['downloads', 'device'], run: (c) => c.go('/offline') })
