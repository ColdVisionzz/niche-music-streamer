import { useCallback } from 'react'
import { useApp } from '../AppContext'
import { usePagedList } from '../lib/useAsync'
import { TrackList } from '../components/TrackList'
import { Status } from '../components/Status'
import s from '../components/Library.module.css'

export function SongsView() {
  const { client } = useApp()
  const fetchPage = useCallback((offset: number) => client.getSongs(100, offset), [client])
  const { items, done, error, sentinel, retry } = usePagedList(fetchPage, 100)
  return (
    <section>
      <header className={s.pageHead}>
        <h1 className={s.pageTitle}>songs</h1>
      </header>
      <TrackList songs={items} />
      <Status error={error} onRetry={retry} loading={!done && !error} empty={done && !items.length ? 'No songs yet.' : undefined} />
      <div ref={sentinel} />
    </section>
  )
}
