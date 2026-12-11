import s from './Library.module.css'

/** Shared loading / error / empty states for views. */
export function Status({ error, loading, empty, onRetry }: { error?: Error; loading?: boolean; empty?: string; onRetry?: () => void }) {
  if (error)
    return (
      <div className={s.status} role="alert">
        <p>{error.message}</p>
        {onRetry && (
          <button className="btn" onClick={onRetry}>
            try again
          </button>
        )}
      </div>
    )
  if (loading) return <div className={s.status}><span className={s.loading} aria-label="Loading" /></div>
  if (empty) return <div className={s.status}><p>{empty}</p></div>
  return null
}
