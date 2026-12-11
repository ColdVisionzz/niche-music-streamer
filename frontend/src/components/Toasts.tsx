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
        <div key={t.id} className={cx(s.toast, t.tone === 'error' && s.toastError, t.action && s.toastWithAction)}>
          {t.message}
          {t.action && (
            <button className={cx('btn', s.toastAction)} onClick={() => (t.action!.run(), dismiss(t.id))}>
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
