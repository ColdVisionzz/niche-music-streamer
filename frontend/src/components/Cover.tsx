import { memo, useEffect, useRef, useState } from 'react'
import { useApp } from '../AppContext'
import { cx } from '../lib/format'
import { useSongCover } from '../lib/library'
import { usePlaceholder } from '../lib/placeholders'
import { Disc } from './Icons'

/** CSS size of a cover in album grids. */
export const GRID_COVER = 220

/**
 * The screen's pixel ratio rounded up to 1, 1.25, 1.5 or 2, so every screen of one kind shares
 * cached sizes. Read per call: a window can move to another screen.
 */
const ratio = () => [1, 1.25, 1.5, 2].find((r) => r >= (window.devicePixelRatio || 1)) ?? 2

/**
 * Requested size for large art (Now Playing and album pages): 680 CSS px times the ratio, and
 * never under 1000, for Now Playing on a big 1x screen, whose cover grows with the window
 * (Player.module.css). Near native on the main screens: 1000 on a 1440p desktop at 1x, 1360 on a
 * MacBook Pro at 2x. Originals run to 17 MB; these are WebPs of a few hundred KB at most.
 */
export const largePx = () => Math.max(1000, 680 * ratio())

/**
 * The pixel size actually requested for a cover shown at `size` CSS px.
 * Navidrome extracts and resizes each size separately, so every new size is a
 * cold miss. The app asks for two only: the grid size (220, 275, 330 or 440), which the
 * library warm-up preloads, and largePx(). Smaller art scales the grid image down in CSS.
 */
export function coverPx(size: number) {
  return size > GRID_COVER ? largePx() : GRID_COVER * ratio()
}

// Lazy covers start loading two screens before they scroll into view: native lazy loading's
// margin is small (in Firefox, about none), so a fast scroll met covers still downloading.
// Switching `loading` to eager starts the load. One observer for every cover.
const nearby = new Map<Element, () => void>()
let observer: IntersectionObserver | undefined
function whenNear(el: Element, cb: () => void) {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) nearby.get(e.target)?.()
    },
    { rootMargin: '200% 0px' },
  )
  nearby.set(el, cb)
  observer.observe(el)
  return () => {
    nearby.delete(el)
    observer!.unobserve(el)
  }
}

/**
 * Pass `albumId` for a song's cover, so it reuses the album's cached image (see useSongCover).
 * Memoised: a grid of 500 re-renders when ratings or plays arrive, and the covers needn't.
 */
export const Cover = memo(function Cover({ id: ownId, albumId, size, className, alt = '', eager = false }: { id?: string; albumId?: string; size: number; className?: string; alt?: string; eager?: boolean }) {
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
  const src = client.coverArtUrl(id, coverPx(size))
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
  const ref = useRef<HTMLImageElement>(null)
  const [near, setNear] = useState(false)
  const lazy = !(eager || progressive || near)
  useEffect(() => {
    if (lazy && ref.current) return whenNear(ref.current, () => setNear(true))
  }, [lazy, shown])

  if (songCover === null) return <div className={cx('cover', className)} aria-hidden="true" />
  if (!shown || failedSrc === shown)
    return (
      <div className={cx('cover', 'cover-missing', className)} aria-hidden="true">
        <Disc />
      </div>
    )
  return (
    <img
      ref={ref}
      className={cx('cover', className)}
      src={shown}
      alt={alt}
      loading={lazy ? 'lazy' : 'eager'}
      decoding="async"
      data-loaded={loadedId === id || undefined}
      data-placeholder={waiting || undefined}
      // Three times: the layers of the loaded cover's background (global.css).
      style={placeholder ? { backgroundImage: Array(3).fill(`url("${placeholder}")`).join() } : undefined}
      onLoad={() => setLoadedId(id)}
      onError={() => setFailedSrc(shown)}
    />
  )
})
