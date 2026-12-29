// Downloads (lib/offline.ts): the ↓ on an album and on the liked songs, the mark on what is here, and `>download`.
import type { CSSProperties } from 'react'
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
    if (on) notify(`downloading ${name}`)
    else notify(`removed the download of ${name}`, 'info', { action: { label: 'undo', run: () => pin(what, true) } })
  }
}

/** The ↓: off, then a ring and a count while the songs come in, then full. Nothing where the browser can't keep music (plain http). */
export function KeepButton({ of }: { of: Album | 'liked' }) {
  const kept = useKept()
  const keep = useKeep()
  const { songs } = useHearts()
  if (!canKeep()) return null
  const { on, here, total, all } = standing(kept, of, songs)
  const label = !on ? 'download' : all ? 'downloaded: remove from this device' : `downloading, ${here} of ${total}: stop`
  const coming = kept.busy && (of === 'liked' ? songs && kept.busy.song.id in songs : kept.busy.song.albumId === of.id) ? kept.busy.part : 0
  return (
    <>
      <button className={cx('icon-button', on && 'is-on')} aria-pressed={on} aria-label={label} title={label} onClick={() => keep(of, !on)}>
        {on && !all && <span className={s.ring} style={{ '--part': total ? (here + coming) / total : 0 } as CSSProperties} aria-hidden="true" />}
        {all ? <I.Kept /> : <I.Keep />}
      </button>
      {on && !all && (
        <span className={s.keeping}>
          {here}/{total}
        </span>
      )}
    </>
  )
}

/** Beside a name in a list: it is on this device. */
export const KeptMark = () => (
  <span className={s.keptMark} role="img" aria-label="downloaded" title="downloaded">
    <I.Kept />
  </span>
)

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
  title: 'download',
  keywords: ['keep offline', 'offline', 'save', 'device'],
  run: ({ player: p, notify }) => {
    if (!canKeep()) return 'this needs https'
    const album = p.current && loadedAlbum(p.current.albumId)
    if (!album) return 'nothing is playing: downloads the album that is'
    pin(album, true)
    notify(`downloading “${album.name}”`)
  },
})
commands.push({ id: 'go-offline', title: 'go downloads', keywords: ['offline', 'device', 'kept'], run: (c) => c.go('/offline') })
