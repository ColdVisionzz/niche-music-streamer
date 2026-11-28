import { useCallback, useEffect, useRef, useState } from 'react'

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true })
  const [nonce, setNonce] = useState(0)
  useEffect(() => {
    let live = true
    setState((s) => ({ data: s.data, loading: true }))
    fn().then(
      (data) => live && setState({ data, loading: false }),
      (error: Error) => live && setState({ error, loading: false }),
    )
    return () => {
      live = false
    }
  }, [...deps, nonce])
  return { ...state, reload: () => setNonce((n) => n + 1) }
}

/** Offset-paged list that loads the next page when `sentinel` scrolls into view. */
export function usePagedList<T>(fetchPage: (offset: number) => Promise<T[]>, pageSize: number) {
  const [items, setItems] = useState<T[]>([])
  const [done, setDone] = useState(false)
  const [error, setError] = useState<Error>()
  const loading = useRef(false)
  const sentinel = useRef<HTMLDivElement>(null)

  const loadMore = useCallback(() => {
    if (loading.current || done) return
    loading.current = true
    setError(undefined)
    fetchPage(items.length)
      .then((page) => {
        setItems((prev) => [...prev, ...page])
        if (page.length < pageSize) setDone(true)
      }, setError)
      .finally(() => (loading.current = false))
  }, [fetchPage, items.length, done, pageSize])

  useEffect(() => {
    const el = sentinel.current
    if (!el || done || error) return
    const io = new IntersectionObserver((entries) => entries[0]?.isIntersecting && loadMore(), { rootMargin: '600px' })
    io.observe(el)
    return () => io.disconnect()
  }, [loadMore, done, error])

  return { items, done, error, sentinel, retry: loadMore }
}
