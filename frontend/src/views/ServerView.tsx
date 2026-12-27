// The Android and desktop apps' first page: which server to open. A browser never sees it; its address says so already.
import { useState, type FormEvent } from 'react'
import { native } from '../lib/native'
import { Masthead } from './LoginView'
import s from './Login.module.css'

export function ServerView() {
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await native!.connect(address.trim()) // the app opens the server's page in place of this one
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className={s.page}>
      <div className={s.column}>
        <Masthead />
        <form className={s.form} onSubmit={submit}>
          <label className={s.field}>
            <span className="label">Server</span>
            <input type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus required placeholder="music.example.com" value={address} onChange={(e) => setAddress(e.target.value)} />
          </label>
          {error && (
            <p className={s.error} role="alert">
              {error}
            </p>
          )}
          <button className={`btn btn-primary ${s.submit}`} disabled={busy}>
            {busy ? 'Looking for it…' : 'Continue'}
          </button>
        </form>
      </div>
    </div>
  )
}
