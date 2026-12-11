import { useEffect, useState } from 'react'
import { cx } from '../lib/format'
import s from './Shell.module.css'

/** A toast's one button, e.g. `[ undo ]`. */
export interface ToastAction {
  label: string
  run: () => void
}

export interface Toast {
  id: number
  message: string
  tone: 'info' | 'error'
  action?: ToastAction
}

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return (
    <div className={s.toasts} role="status" aria-live="polite">
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} dismiss={dismiss} />
      ))}
    </div>
  )
}

/** One toast, gone after 5 s (6 s with a button, to reach it); the clock waits while it is hovered or focused. */
function ToastItem({ t, dismiss }: { t: Toast; dismiss: (id: number) => void }) {
  const [hover, setHover] = useState(false)
  const [focus, setFocus] = useState(false)
  const held = hover || focus
  useEffect(() => {
    if (held) return
    const timer = setTimeout(() => dismiss(t.id), t.action ? 6000 : 5000)
    return () => clearTimeout(timer)
  }, [held, t, dismiss])
  return (
    <div
      className={cx(s.toast, t.tone === 'error' && s.toastError, t.action && s.toastWithAction)}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocus(false)}
    >
      {t.message}
      {t.action && (
        <button className={cx('btn', s.toastAction)} onClick={() => (t.action!.run(), dismiss(t.id))}>
          {t.action.label}
        </button>
      )}
    </div>
  )
}
