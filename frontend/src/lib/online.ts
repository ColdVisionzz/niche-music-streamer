import { useSyncExternalStore } from 'react'

function subscribe(cb: () => void) {
  addEventListener('online', cb)
  addEventListener('offline', cb)
  return () => {
    removeEventListener('online', cb)
    removeEventListener('offline', cb)
  }
}

/** False only when the browser is sure there is no connection. */
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine)
