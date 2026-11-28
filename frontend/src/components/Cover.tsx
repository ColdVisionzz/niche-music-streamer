import { useState } from 'react'
import { useApp } from '../AppContext'
import { cx } from '../lib/format'
import { Disc } from './Icons'

// Request sizes snap to a few buckets so the browser and Navidrome caches get reused.
const BUCKETS = [64, 128, 256, 512, 1024]

export function Cover({ id, size, className, alt = '' }: { id?: string; size: number; className?: string; alt?: string }) {
  const { client } = useApp()
  const [failedSrc, setFailedSrc] = useState<string>()
  const want = size * Math.min(2, window.devicePixelRatio || 1)
  const px = BUCKETS.find((b) => b >= want) ?? 1024
  const src = client.coverArtUrl(id, px)

  if (!src || failedSrc === src)
    return (
      <div className={cx('cover', 'cover-missing', className)} aria-hidden="true">
        <Disc />
      </div>
    )
  return <img className={cx('cover', className)} src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailedSrc(src)} />
}
