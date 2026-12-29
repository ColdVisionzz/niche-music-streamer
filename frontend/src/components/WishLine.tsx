import { href } from '../lib/router'
import * as I from './Icons'
import s from './Library.module.css'

/** Under the albums: what isn't there can be asked for. `album` fills in the request. */
export const WishLine = ({ album = '' }: { album?: string }) => (
  <p className={s.wishLine}>
    <I.Wishlist />
    <span>
      don’t have what you were searching for? <a href={`${href('wishlist')}?${new URLSearchParams({ artist: '', album })}`}>add it to the wishlist</a>
    </span>
  </p>
)
