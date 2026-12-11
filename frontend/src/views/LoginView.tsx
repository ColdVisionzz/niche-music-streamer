import { useState, type FormEvent } from 'react'
import { createClient, makeCredentials, SubsonicError, type Credentials } from '../api/subsonic'
import s from './Login.module.css'

export function LoginView({ notice, onSignedIn }: { notice?: string; onSignedIn: (c: Credentials, stay: boolean) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [stay, setStay] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(notice)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    // Only the salted token leaves this function; the password stays in this form's state.
    const creds = makeCredentials(username.trim(), password)
    try {
      await createClient(creds).ping()
      setPassword('')
      onSignedIn(creds, stay)
    } catch (err) {
      setError(
        err instanceof SubsonicError && err.kind === 'auth'
          ? "You're not on the list. Check your username and password."
          : err instanceof SubsonicError && err.kind === 'rate-limit'
            ? 'Too many sign-in attempts. Wait a minute and try again.'
            : err instanceof Error
            ? err.message
            : 'Sign-in failed.',
      )
      setBusy(false)
    }
  }

  return (
    <div className={s.page}>
      <div className={s.column}>
        <div className={s.masthead}>
          {/* The sidebar's mark (Shell.tsx): three level bars. */}
          <svg className={s.mark} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 16v-4M12 16V8M17 16v-6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
          <h1 className={`${s.wordmark} cursor`}>niche music streamer</h1>
          <p className={s.tagline}>invite only. you have to know the guy to get a seat.</p>
        </div>
        <form className={s.form} onSubmit={submit}>
          <label className={s.field}>
            <span className="label">Username</span>
            <input autoComplete="username" autoFocus required value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <label className={s.field}>
            <span className="label">Password</span>
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className={s.check}>
            <input type="checkbox" checked={stay} onChange={(e) => setStay(e.target.checked)} />
            Stay signed in on this device
          </label>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <button className={`btn btn-primary ${s.submit}`} disabled={busy}>
            {busy ? 'Checking the list…' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  )
}
