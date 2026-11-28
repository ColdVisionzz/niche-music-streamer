import { useState } from 'react'
import { useApp } from '../AppContext'
import { cx } from '../lib/format'
import { Disc } from './Icons'

// Request sizes snap to a few buckets so the browser and Navidrome caches get reused.
const BUCKETS = [64, 128, 256, 512, 1024]

/** CSS size of a cover in album grids. */
export const GRID_COVER = 220

/** The pixel size actually requested for a cover shown at `size` CSS px. */
export function coverPx(size: number) {
  const want = size * Math.min(2, window.devicePixelRatio || 1)
  return BUCKETS.find((b) => b >= want) ?? 1024
}

export function Cover({ id, size, className, alt = '', eager = false }: { id?: string; size: number; className?: string; alt?: string; eager?: boolean }) {
  const { client } = useApp()
  const [failedSrc, setFailedSrc] = useState<string>()
  const src = client.coverArtUrl(id, coverPx(size))

  if (!src || failedSrc === src)
    return (
      <div className={cx('cover', 'cover-missing', className)} aria-hidden="true">
        <Disc />
      </div>
    )
  return <img className={cx('cover', className)} src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setFailedSrc(src)} />
}
