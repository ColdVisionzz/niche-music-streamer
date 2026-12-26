import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ratingFromKey, ratingFromPress, starGlyphs } from '../lib/ratings'
import s from './Library.module.css'

/** A half-star rating control drawn with glyphs (★★★½☆). ARIA slider: arrows step by 0.5. */
export function Stars({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [hover, setHover] = useState<number>()
  const shown = hover ?? value
  const at = (e: PointerEvent<HTMLSpanElement>, i: number) => e.nativeEvent.offsetX < e.currentTarget.offsetWidth / 2 && e.pointerType !== 'touch' ? i + 0.5 : i + 1

  return (
    <span
      className={s.stars}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={5}
      aria-valuenow={value}
      aria-valuetext={value ? `${value} of 5 stars` : 'not rated'}
      onKeyDown={(e: KeyboardEvent) => {
        const next = ratingFromKey(value, e.key)
        if (next === undefined) return
        e.preventDefault()
        if (next !== value) onChange(next)
      }}
      onPointerLeave={() => setHover(undefined)}
    >
      {[...starGlyphs(shown)].map((glyph, i) => (
        <span
          key={i}
          className={shown >= i + 0.5 ? s.starOn : undefined}
          onPointerMove={(e) => e.pointerType !== 'touch' && setHover(at(e, i))}
          onPointerUp={(e) => {
            if (e.button) return
            const left = e.nativeEvent.offsetX < e.currentTarget.offsetWidth / 2
            onChange(ratingFromPress(value, i, left, e.pointerType === 'touch'))
            setHover(undefined)
          }}
          aria-hidden="true"
        >
          {glyph}
        </span>
      ))}
    </span>
  )
}
