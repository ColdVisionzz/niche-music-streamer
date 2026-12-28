import type { Song } from '../api/subsonic'
import { href } from '../lib/router'
import { usePeople } from '../lib/library'

type Credited = Pick<Song, 'artist' | 'artistId' | 'artists' | 'albumArtists'>

/** The artists of a song or an album, each name a link to its own page. */
export function Credit({ of }: { of: Credited }) {
  return usePeople()
    .credit(of)
    .map(({ text, id }, i) =>
      id ? (
        <a key={i} href={href('artist', id)}>
          {text}
        </a>
      ) : (
        <span key={i}>{text}</span>
      ),
    )
}

/** The same line without links, for a row or a card that is one already. */
export const CreditLine = ({ of }: { of: Credited }) => usePeople().line(of)
