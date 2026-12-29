import { useEffect, useState } from 'react'
import type { NicheClient, Wish } from '../api/niche'
import { useApp } from '../AppContext'

// Home asks once per visit, for its news and its wishlist tile together; the wishlist page loads its own.
const FRESH = 5000
let cache: { niche: NicheClient; at: number; wishes: Promise<Wish[]> } | undefined
function load(niche: NicheClient) {
  if (cache?.niche !== niche || Date.now() - cache.at > FRESH) {
    const wishes = niche.wishlist().then((r) => r.wishes)
    cache = { niche, at: Date.now(), wishes }
    wishes.catch(() => cache?.wishes === wishes && (cache = undefined)) // the next visit tries again
  }
  return cache.wishes
}

/** The wishlist page changed it, or may have: home asks again. */
export const forgetWishes = () => void (cache = undefined)

/** The wishlist as home needs it; undefined until it is here, or when it can't be had. */
export function useWishes(): Wish[] | undefined {
  const { niche } = useApp()
  const [wishes, setWishes] = useState<Wish[]>()
  useEffect(() => {
    let live = true
    load(niche).then((w) => live && setWishes(w), () => {})
    return () => void (live = false)
  }, [niche])
  return wishes
}
