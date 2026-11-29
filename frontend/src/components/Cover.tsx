import { useEffect, useState } from 'react'
import { useApp } from '../AppContext'
import { cx } from '../lib/format'
import { useSongCover } from '../lib/library'
import { usePlaceholder } from '../lib/placeholders'
import { Disc } from './Icons'

/** CSS size of a cover in album grids. */
export const GRID_COVER = 220

/** Requested size for hero art (album and artist pages). */
export const LARGE_PX = 1024

/**
 * Now Playing's art: the original image, unresized. Navidrome encodes every resized cover as
 * WebP (ND_ENABLEWEBPENCODING), which keeps the grid light; this one stays full quality.
 */
export const FULL_PX = 0

/**
 * The pixel size actually requested for a cover shown at `size` CSS px.
 * Navidrome extracts and resizes each size separately, so every new size is a
 * cold miss. The app asks for two only: the grid size, which the library
 * warm-up preloads, and LARGE_PX. Smaller art scales the grid image down in CSS.
 */
export function coverPx(size: number) {
  if (size > GRID_COVER) return LARGE_PX
  return GRID_COVER * Math.min(2, window.devicePixelRatio || 1) <= 256 ? 256 : 512
}

/** Pass `albumId` for a song's cover, so it reuses the album's cached image (see useSongCover). `full` asks for the original image. */
export function Cover({ id: ownId, albumId, size, className, alt = '', eager = false, full = false }: { id?: string; albumId?: string; size: number; className?: string; alt?: string; eager?: boolean; full?: boolean }) {
  const { client } = useApp()
  const songCover = useSongCover({ albumId, coverArt: ownId })
  const id = songCover ?? undefined
  const [failedSrc, setFailedSrc] = useState<string>()
  const [decoded, setDecoded] = useState<string>()
  // The cover id whose image has loaded. Until then the <img> stays transparent over the
  // placeholder background and fades in whole, instead of painting top to bottom as bytes
  // arrive. Keyed by id, so the small-to-sharp swap below doesn't hide it again.
  const [loadedId, setLoadedId] = useState<string>()
  // With a placeholder, the cover's tiny version (upscaled, so blurred) shows instead until then.
  // It stays as the background after, so a square-padded cover's transparent bars show it too.
  const placeholder = usePlaceholder(id)
  const waiting = !!placeholder && loadedId !== id
  const src = client.coverArtUrl(id, full ? FULL_PX : coverPx(size))
  const small = client.coverArtUrl(id, coverPx(GRID_COVER))
  const progressive = src !== small

  // Large art shows the cached grid-size image at once and swaps in the sharp
  // one once it has downloaded and decoded off screen.
  useEffect(() => {
    if (!progressive || !src) return
    let live = true
    const img = new Image()
    img.fetchPriority = 'high'
    img.src = src
    img.decode().then(
      () => live && setDecoded(src),
      () => {},
    )
    return () => {
      live = false
    }
  }, [progressive, src])

  const shown = progressive && decoded !== src ? small : src
  if (songCover === null) return <div className={cx('cover', className)} aria-hidden="true" />
  if (!shown || failedSrc === shown)
    return (
      <div className={cx('cover', 'cover-missing', className)} aria-hidden="true">
        <Disc />
      </div>
    )
  return (
    <img
      className={cx('cover', className)}
      src={shown}
      alt={alt}
      loading={eager || progressive ? 'eager' : 'lazy'}
      decoding="async"
      data-loaded={loadedId === id || undefined}
      data-placeholder={waiting || undefined}
      style={placeholder ? { backgroundImage: `url("${placeholder}")` } : undefined}
      onLoad={() => setLoadedId(id)}
      onError={() => setFailedSrc(shown)}
    />
  )
}
