import { useEffect, useRef, type ReactNode } from 'react'
import { useApp } from '../AppContext'
import { Loudness, openSound } from '../components/Sound'
import { openShortcuts, PalettePicker } from '../components/Shortcuts'
import * as I from '../components/Icons'
import lib from '../components/Library.module.css'
import { useIsAdmin } from '../lib/admin'
import { serverHost } from '../lib/desktop'
import { useEq } from '../lib/eq'
import { cx } from '../lib/format'
import { native } from '../lib/native'
import { href } from '../lib/router'
import { changeServer } from './LoginView'
import s from './Settings.module.css'

const TABS = [
  { key: 'settings', label: 'general' },
  { key: 'offline', label: 'offline' },
  { key: 'bring', label: 'history' },
]
// The sidecar refuses anyone else anyway.
const ADMIN_TABS = [
  { key: 'admin', label: 'admin' },
  { key: 'tidy', label: 'library check' },
  { key: 'import', label: 'import ratings' },
]

const ALL_TABS = [...TABS, ...ADMIN_TABS]

/** The pages that make up settings. Each keeps the address it had when it stood in the menu by itself. */
export const isSettings = (section: string) => ALL_TABS.some((t) => t.key === section)

/** The way between the settings' pages, over each of them. */
export function SettingsTabs({ section }: { section: string }) {
  const tabs = useIsAdmin() ? ALL_TABS : TABS
  const nav = useRef<HTMLElement>(null)
  // On a phone the row slides: the page you are on is in view.
  useEffect(() => {
    const el = nav.current
    const on = el?.querySelector<HTMLElement>('[aria-current]')
    if (el && on) el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2
  }, [section, tabs])
  return (
    <nav className={s.tabs} aria-label="Settings" ref={nav}>
      {tabs.map((t) => (
        <a key={t.key} className="chip" href={href(t.key)} aria-current={t.key === section ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className={s.section} aria-labelledby={`settings-${id}`}>
      <h2 className="section-title" id={`settings-${id}`}>
        {title}
      </h2>
      <div className={s.card}>{children}</div>
    </section>
  )
}

/** What this app does on this device, and who is signed in. */
export function SettingsView() {
  const { client, signOut } = useApp()
  const eq = useEq()
  return (
    <section>
      <header className={lib.pageHead}>
        <h1 className={lib.pageTitle}>settings</h1>
      </header>
      <div className={s.page}>
        <Section id="look" title="look">
          <PalettePicker />
        </Section>
        <Section id="sound" title="sound">
          <div className={s.row}>
            <div>
              <h3>equalizer</h3>
              <p>{eq.on ? `on${eq.profile ? `, for ${eq.profile.name}` : ''}` : 'off: the music plays as it is in the file'}</p>
            </div>
            <button className="btn" aria-haspopup="dialog" onClick={openSound}>
              <I.Faders /> open
            </button>
          </div>
          <Loudness />
        </Section>
        <div className={s.keys}>
          <Section id="keys" title="keyboard">
            <div className={s.row}>
              <div>
                <h3>shortcuts</h3>
                <p>every key, here and in the search</p>
              </div>
              <button className="btn" aria-haspopup="dialog" onClick={openShortcuts}>
                <I.Keyboard /> show
              </button>
            </div>
          </Section>
        </div>
        <Section id="account" title="account">
          <div className={s.row}>
            <div>
              <h3>{client.credentials.username}</h3>
              <p>on {serverHost()}</p>
            </div>
            <div className={s.buttons}>
              {native && (
                <button className="btn" onClick={changeServer}>
                  change server
                </button>
              )}
              <button className="btn" onClick={() => signOut()}>
                <I.SignOut /> sign out
              </button>
            </div>
          </div>
        </Section>
      </div>
      <p className={cx(lib.faint, s.build)}>
        niche music streamer · {__GIT_COMMIT__} · {new Date(__BUILD_TIME__).toLocaleDateString('sv-SE')}
      </p>
    </section>
  )
}
