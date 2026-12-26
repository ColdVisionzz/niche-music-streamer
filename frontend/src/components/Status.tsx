import { SubsonicError } from '../api/subsonic'
import { href } from '../lib/router'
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

/** An album or artist page without its album or artist: gone from the library, or not to be had right now. */
export function Missing({ what, error, loading, onRetry }: { what: 'album' | 'artist'; error?: Error; loading: boolean; onRetry: () => void }) {
  if (!error) return <Status loading={loading} />
  const gone = error instanceof SubsonicError && error.code === 70
  return (
    <section role="alert">
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>{gone ? `no such ${what}` : `couldn't open this ${what}`}</h1>
      </header>
      <p>{gone ? `it isn't in the library: removed, or filed anew under another address.` : error.message}</p>
      <p className={s.missing}>
        {!gone && (
          <button className="btn btn-primary" onClick={onRetry}>
            try again
          </button>
        )}
        <a className="btn" href={href(what + 's')}>
          all {what}s
        </a>
      </p>
    </section>
  )
}
