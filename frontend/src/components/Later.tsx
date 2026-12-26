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
import { laterStore, shelf } from '../lib/later'
import { loadedAlbum, useLibrary } from '../lib/library'
import { AlbumStrip } from './AlbumStrip'
import * as I from './Icons'

type What = Pick<Album, 'id' | 'artist' | 'name' | 'year'>
type App = { niche: NicheClient; notify: AppContextValue['notify'] }

async function change({ niche, notify }: App, what: What, on: boolean) {
  const was = laterStore.get().albums?.[what.id]
  laterStore.put(what.id, on ? { at: new Date().toISOString(), ...snapshotOf(what) } : undefined)
  try {
    if (on) laterStore.put(what.id, await niche.addLater(what.id, snapshotOf(what)))
    else await niche.dropLater(what.id)
    return true
  } catch (err) {
    laterStore.put(what.id, was)
    notify(`couldn’t change your shelf${err instanceof Error ? `: ${err.message}` : ''}`, 'error')
  }
}

export function useLater() {
  const { niche, notify } = useApp()
  const { albums } = laterStore.use()
  const app = { niche, notify }
  return {
    /** Not known yet: nothing to change. */
    ready: !!albums,
    isLater: (id: string) => !!albums && Object.hasOwn(albums, id),
    toggle: async (what: What) => {
      const on = !(albums && Object.hasOwn(albums, what.id))
      if (!(await change(app, what, on))) return
      if (on) notify(`“${what.name}” is on your shelf for later`)
      else notify(`“${what.name}” is off your shelf`, 'info', { action: { label: 'undo', run: () => void change(app, what, true) } })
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

/** Home's row. What has been heard since goes off the shelf, with a word. */
export function ForLater({ plays }: { plays?: AlbumPlay[] }) {
  const { niche, notify } = useApp()
  const { albums } = laterStore.use()
  const library = useLibrary().albums
  const { items, heard } = useMemo(() => (albums && library && plays ? shelf(albums, library, plays) : { items: [], heard: [] }), [albums, library, plays])
  const done = heard.map((a) => a.id).join()
  useEffect(() => {
    if (!heard.length) return
    const app = { niche, notify }
    void Promise.all(heard.map((a) => change(app, a, false))).then((ok) => {
      if (!ok.every(Boolean)) return
      const what = heard.length > 1 ? `${heard.length} albums` : `“${heard[0]!.name}”`
      notify(`heard ${what}: off your shelf`, 'info', { action: { label: 'keep', run: () => heard.forEach((a) => void change(app, a, true)) } })
    })
  }, [done])
  if (!items.length) return null
  return <AlbumStrip id="home-later" label="for later" how="what you put on your shelf" items={items.slice(0, 40)} />
}

let app: App | undefined
export function LaterKeeper() {
  const { niche, notify } = useApp()
  const { albums } = laterStore.use()
  const library = useLibrary().albums
  useEffect(() => {
    app = { niche, notify }
    return () => void (app = undefined)
  }, [niche, notify])
  // Albums whose tags changed have a new id: the shelf follows, once per sign-in.
  const followed = useRef<NicheClient>(undefined)
  useEffect(() => {
    if (!albums || !library?.length || followed.current === niche) return
    followed.current = niche
    for (const { from, to } of rekeyMoves(albums, library)) {
      const { at: _, ...snap } = albums[from]!
      niche.addLater(to, { ...snap, was: from }).then(
        (entry) => (laterStore.put(from, undefined), laterStore.put(to, entry)),
        () => {},
      )
    }
  }, [albums, library, niche])
  return null
}

commands.push({
  id: 'later',
  title: 'hear later',
  keywords: ['for later', 'shelf', 'save', 'bookmark', 'listen later'],
  run: ({ player: p }) => {
    const album = p.current && loadedAlbum(p.current.albumId)
    if (!album || !app) return 'nothing is playing: puts its album on your shelf'
    const { notify } = app
    void change(app, album, true).then((ok) => ok && notify(`“${album.name}” is on your shelf for later`))
  },
})
