import { useState } from 'react'
import s from './Library.module.css'

const KEY = 'niche.tip.v1'

function dismissed() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

/** One line on home for new listeners: the keys on a desktop, the gestures on a phone. Gone for good after ×. */
export function Tip() {
  const [hidden, setHidden] = useState(dismissed)
  if (hidden) return null
  const touch = matchMedia('(pointer: coarse)').matches
  return (
    <p className={s.hint}>
      tip:{' '}
      {touch ? (
        'long-press a cover for more · swipe the player to skip'
      ) : (
        <>
          <kbd>/</kbd> search · <kbd>&gt;</kbd> commands · <kbd>?</kbd> keys · right-click a cover for more
        </>
      )}{' '}
      <button
        className="link-button"
        aria-label="Dismiss the tip"
        onClick={() => {
          setHidden(true)
          try {
            localStorage.setItem(KEY, '1')
          } catch {
            /* storage blocked: hidden until the next visit */
          }
        }}
      >
        ×
      </button>
    </p>
  )
}
