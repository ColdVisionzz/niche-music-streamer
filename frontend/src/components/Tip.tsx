import { useState } from 'react'
import * as I from './Icons'
import s from '../views/Home.module.css'

const KEY = 'niche.tip.v1'

function dismissed() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

/** A quiet card on home for new listeners: the keys on a desktop, the gestures on a phone. Gone for good after ×. */
export function Tip() {
  const [hidden, setHidden] = useState(dismissed)
  if (hidden) return null
  const touch = matchMedia('(pointer: coarse)').matches
  return (
    <aside className={s.tip} aria-label="Tip">
      <span className={s.tipIcon}>{touch ? <I.More /> : <I.Keyboard />}</span>
      <p>
        {touch ? (
          'long-press a cover for more · swipe the player to skip'
        ) : (
          <>
            <kbd>/</kbd> search · <kbd>&gt;</kbd> commands · <kbd>?</kbd> all keys · right-click a cover for more
          </>
        )}
      </p>
      <button
        className="icon-button"
        aria-label="Dismiss the tip"
        title="dismiss"
        onClick={() => {
          setHidden(true)
          try {
            localStorage.setItem(KEY, '1')
          } catch {
            /* storage blocked: hidden until the next visit */
          }
        }}
      >
        <I.Close />
      </button>
    </aside>
  )
}
