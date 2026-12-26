// The shelf of albums to hear later (lib/later.ts): the button on an album, `>hear later`, and
// home's row. Mounted once in App.tsx for the command.
import { useEffect, useMemo, useRef } from 'react'
import type { NicheClient } from '../api/niche'
import type { Album } from '../api/subsonic'
import { useApp, type AppContextValue } from '../AppContext'
import { rekeyMoves, snapshotOf } from '../lib/albumState'
import { commands } from '../lib/commands'
import { cx } from '../lib/format'
import type { AlbumPlay } from '../lib/home'
import { changeLater, laterStore, shelf } from '../lib/later'
import { href } from '../lib/router'
import { loadedAlbum, useLibrary } from '../lib/library'
import { AlbumStrip } from './AlbumStrip'
import * as I from './Icons'

type What = Pick<Album, 'id' | 'artist' | 'name' | 'year'>
type App = { niche: NicheClient; notify: AppContextValue['notify'] }

/** `at`: for one put back, when it was put there before. */
const change = ({ niche, notify }: App, what: What, on: boolean, at = new Date().toISOString()) =>
  changeLater(niche, what.id, on ? { at, ...snapshotOf(what) } : undefined, (err) => notify(`couldn’t change your shelf${err instanceof Error ? `: ${err.message}` : ''}`, 'error'))

export function useLater() {
  const { niche, notify } = useApp()
  const { albums } = laterStore.use()
  const app = { niche, notify }
  return {
    /** Not known yet: nothing to change. */
    ready: !!albums,
    isLater: (id: string) => !!albums && Object.hasOwn(albums, id),
    toggle: async (what: What) => {
      const was = laterStore.get().albums?.[what.id]
      const on = !was
      if (!(await change(app, what, on))) return
      if (on) notify(`“${what.name}” is on your shelf for later`)
      else notify(`“${what.name}” is off your shelf`, 'info', { action: { label: 'undo', run: () => void change(app, what, true, was.at) } })
    },
  }
}

export function LaterButton({ album }: { album: Album }) {
  const later = useLater()
  const on = later.isLater(album.id)
  const label = on ? 'on your shelf for later: take off' : 'hear later'
  return (
    <button className={cx('icon-button', on && 'is-on')} aria-pressed={on} aria-label={label} title={label} disabled={!later.ready} onClick={() => void later.toggle(album)}>
      <I.Later filled={on} />
    </button>
  )
}

const ROW = 24

/** Home's row. What has been heard since goes off the shelf, with a word. */
export function ForLater({ plays }: { plays?: AlbumPlay[] }) {
  const { niche, notify } = useApp()
  const { albums } = laterStore.use()
  const library = useLibrary().albums
  const { items, heard } = useMemo(() => (albums && library && plays ? shelf(albums, library, plays) : { items: [], heard: [] }), [albums, library, plays])
  const done = heard.map((h) => h.id).join()
  // Once each per visit: one that could not be taken off now is on the next.
  const tried = useRef(new Set<string>())
  useEffect(() => {
    const off = heard.filter((h) => !tried.current.has(h.id + h.at))
    if (!off.length) return
    for (const h of off) tried.current.add(h.id + h.at)
    void Promise.all(off.map((h) => changeLater(niche, h.id, undefined))).then((ok) => {
      const gone = off.filter((_, i) => ok[i])
      if (!gone.length) return
      const what = gone.length > 1 ? `${gone.length} albums` : `“${gone[0]!.album.name}”`
      notify(`heard ${what}: off your shelf`, 'info', { action: { label: 'keep', run: () => gone.forEach((h) => void change({ niche, notify }, h.album, true)) } })
    })
  }, [done])
  if (!items.length) return null
  return <AlbumStrip id="home-later" label="for later" how={items.length > ROW ? <a href={href('albums') + '?shelf=1'}>all {items.length}</a> : 'what you put on your shelf'} items={items.slice(0, ROW)} />
}

let app: App | undefined
export function LaterKeeper() {
  const { niche, notify } = useApp()
  const { albums, error, retry } = laterStore.use()
  const { albums: library, fresh } = useLibrary()
  useEffect(() => {
    app = { niche, notify }
    return () => void (app = undefined)
  }, [niche, notify])
  // The shelf did not load: again in a while.
  useEffect(() => {
    if (!error || albums) return
    const t = setTimeout(retry, 30_000)
    return () => clearTimeout(t)
  }, [error, albums])
  // Albums whose tags changed have a new id: the shelf follows, once per sign-in. By the server's
  // list: the copy of the last visit still has the old ids.
  const followed = useRef<NicheClient>(undefined)
  useEffect(() => {
    if (!albums || !library?.length || !fresh || followed.current === niche) return
    followed.current = niche
    for (const { from, to } of rekeyMoves(albums, library)) {
      const { at: _, ...snap } = albums[from]!
      niche.addLater(to, { ...snap, was: from }).then(
        (entry) => laterStore.loaded(niche) && (laterStore.put(from, undefined), laterStore.put(to, entry)),
        () => {},
      )
    }
  }, [albums, library, fresh, niche])
  return null
}

commands.push({
  id: 'later',
  title: 'hear later',
  keywords: ['for later', 'shelf', 'save', 'bookmark', 'listen later'],
  run: ({ player: p }) => {
    const album = p.current && loadedAlbum(p.current.albumId)
    if (!album || !app) return 'nothing is playing: puts its album on your shelf'
    void put(app, album)
  },
})

async function put(app: App, album: Album) {
  if (!laterStore.loaded(app.niche)) await laterStore.load(app.niche)
  if (!laterStore.loaded(app.niche)) return app.notify('couldn’t load your shelf', 'error')
  if (laterStore.get().albums![album.id]) return app.notify(`“${album.name}” is on your shelf already`)
  if (await change(app, album, true)) app.notify(`“${album.name}” is on your shelf for later`)
}
