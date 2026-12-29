import { useMemo } from 'react'
import { useApp } from '../AppContext'
import { usePlayer } from '../player/PlayerContext'
import { AlbumGrid } from '../components/AlbumGrid'
import { CharBar, KeepButton } from '../components/Keep'
import * as I from '../components/Icons'
import lib from '../components/Library.module.css'
import { cx, plural } from '../lib/format'
import { useHearts } from '../lib/hearts'
import { useLibrary } from '../lib/library'
import { canKeep, formatBytes, pin, standing, unpinAll, useKept } from '../lib/offline'
import { useOnline } from '../lib/online'
import { href } from '../lib/router'
import { shuffled } from '../lib/sort'
import s from './Offline.module.css'

/** Downloads, at `#/offline`: what is kept on this device: how much, what is on its way, and the albums. */
export function OfflineView() {
  const kept = useKept()
  const { notify } = useApp()
  const { playSongs } = usePlayer()
  const { albums } = useLibrary()
  const hearts = useHearts().songs
  const online = useOnline()
  const songs = Object.values(kept.songs)
  const bytes = songs.reduce((t, x) => t + x.bytes, 0)
  const { busy } = kept
  // Newest choice first.
  const chosen = useMemo(() => {
    const byId = new Map(albums?.map((a) => [a.id, a]))
    return kept.pins.albums.flatMap((id) => byId.get(id) ?? []).reverse()
  }, [albums, kept.pins.albums])
  const liked = standing(kept, 'liked', hearts)
  const missing = (liked.on && !liked.all) || chosen.some((a) => !standing(kept, a).all)
  const any = chosen.length > 0 || kept.pins.liked

  return (
    <section>
      <header className={lib.pageHead}>
        <div>
          <h1 className={lib.pageTitle}>downloads</h1>
          <p className={lib.pageSub}>{songs.length ? `${plural(songs.length, 'song')} · ${formatBytes(bytes)} on this device` : 'music that plays without a connection'}</p>
        </div>
        {songs.length > 0 && (
          <div className={lib.headActions}>
            <a className="btn" href={href('songs') + '?downloaded=1'}>
              <I.Songs /> songs
            </a>
            <button className="btn btn-primary" onClick={() => playSongs(shuffled(songs.map((x) => x.song)))}>
              <I.Shuffle /> shuffle all
            </button>
          </div>
        )}
      </header>

      {!canKeep() ? (
        <p>downloads need a secure address: open the app over https.</p>
      ) : (
        <>
          {busy && (
            <p className={s.busy} role="status">
              <CharBar value={(busy.done + busy.part) / busy.total} />
              <span>
                {busy.done} of {busy.total}
              </span>
              <span className={s.now}>{busy.song.title}</span>
            </p>
          )}
          {!busy && kept.problem && <p className={s.problem}>{kept.problem}.</p>}
          <div className={s.liked}>
            <a className={s.likedName} href={href('songs') + '?liked=1'}>
              <span className={s.heart}>
                <I.Heart filled />
              </span>
              <span>
                liked songs
                <small>{liked.on ? (liked.all ? `${plural(liked.here, 'song')}, and each new one` : `${liked.here} of ${liked.total} here`) : 'download them, and each new one you like'}</small>
              </span>
            </a>
            <KeepButton of="liked" />
          </div>
          {chosen.length > 0 && (
            <>
              <h2 className={cx('section-title', lib.shelfTitle)}>albums</h2>
              <AlbumGrid albums={chosen} />
            </>
          )}
          {!chosen.length && (
            <p className={s.empty}>
              no albums here yet. the <I.Keep /> on an album downloads it: for a train, a plane, or a cellar.{' '}
              <a href={href('albums')}>find one</a>
            </p>
          )}
          {any && (
            <p className={s.foot}>
              <button
                className="btn"
                onClick={() => {
                  const { pins } = kept
                  unpinAll()
                  notify('removed all downloads', 'info', {
                    action: {
                      label: 'undo',
                      run: () => {
                        if (pins.liked) pin('liked', true)
                        for (const id of pins.albums) pin({ id }, true)
                      },
                    },
                  })
                }}
              >
                remove all downloads
              </button>
              {!online && missing && <span>what is missing comes when the connection does.</span>}
            </p>
          )}
        </>
      )}
    </section>
  )
}
