import s from './Shell.module.css'

export interface Toast {
  id: number
  message: string
  tone: 'info' | 'error'
}

export function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className={s.toasts} role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={t.tone === 'error' ? `${s.toast} ${s.toastError}` : s.toast}>
          {t.message}
        </div>
      ))}
    </div>
  )
}
