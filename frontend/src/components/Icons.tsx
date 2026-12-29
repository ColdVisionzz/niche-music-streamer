// Small stroke icon set, drawn on a 24px grid with a 1.6px line.
import type { SVGProps } from 'react'

function Svg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props} />
  )
}

export const Play = () => (
  <Svg>
    <path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />
  </Svg>
)
export const Pause = () => (
  <Svg>
    <path d="M7 4.5h3.5v15H7zM13.5 4.5H17v15h-3.5z" fill="currentColor" stroke="none" />
  </Svg>
)
export const Next = () => (
  <Svg>
    <path d="M5 5l10 7-10 7z" fill="currentColor" stroke="none" />
    <path d="M18.5 5v14" strokeWidth="2" />
  </Svg>
)
export const Prev = () => (
  <Svg>
    <path d="M19 5L9 12l10 7z" fill="currentColor" stroke="none" />
    <path d="M5.5 5v14" strokeWidth="2" />
  </Svg>
)
export const Shuffle = () => (
  <Svg>
    <path d="M3 7h3.5c4.5 0 6.5 10 11 10H21M3 17h3.5c1.6 0 2.8-1.3 3.8-3M21 7h-3.5c-1.6 0-2.8 1.3-3.8 3M18 4l3 3-3 3M18 14l3 3-3 3" />
  </Svg>
)
export const Radio = () => (
  <Svg>
    <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
    <path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8" />
  </Svg>
)
export const Repeat = ({ one }: { one?: boolean }) => (
  <Svg>
    <path d="M4 11V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H4M7 21l-3-3 3-3" />
    {one && <text x="12" y="14.6" fontSize="7.5" textAnchor="middle" fill="currentColor" stroke="none" fontFamily="inherit" fontWeight="700">1</text>}
  </Svg>
)
export const Volume = ({ muted }: { muted?: boolean }) => (
  <Svg>
    <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
    {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
  </Svg>
)
export const Heart = ({ filled }: { filled?: boolean }) => (
  <Svg>
    <path d="M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0 1 12 7a4.2 4.2 0 0 1 7.5 2.5c0 5.6-7.5 10-7.5 10z" fill={filled ? 'currentColor' : 'none'} />
  </Svg>
)
export const Queue = () => (
  <Svg>
    <path d="M4 6h16M4 11h16M4 16h9M17 15v5l4-2.5z" />
  </Svg>
)
/** A window with a smaller one in its corner: the mini player. */
/** The queue with the arrow at its top: play next. */
export const PlayNext = () => (
  <Svg>
    <path d="M13 6h8M4 12h17M4 18h17" />
    <path d="M4 2.8v6.4L9.4 6z" fill="currentColor" stroke="none" />
  </Svg>
)
export const Mini = () => (
  <Svg>
    <path d="M20 11V6a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h5" />
    <rect x="13" y="14" width="8" height="6" rx="1" fill="currentColor" stroke="none" />
  </Svg>
)
export const More = () => (
  <Svg>
    <circle cx="5.5" cy="12" r="1.2" fill="currentColor" />
    <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    <circle cx="18.5" cy="12" r="1.2" fill="currentColor" />
  </Svg>
)
export const Grip = () => (
  <Svg>
    {[9, 15].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.2" fill="currentColor" stroke="none" />))}
  </Svg>
)
export const Search = () => (
  <Svg>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4.5 4.5" />
  </Svg>
)
export const Disc = () => (
  <Svg strokeWidth="1.2">
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="2" />
  </Svg>
)
export const Close = () => (
  <Svg>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
)
export const Down = () => (
  <Svg>
    <path d="M6 9l6 6 6-6" />
  </Svg>
)

// Navigation and page icons (premium pass). Same grid and line as above.
export const Home = () => (
  <Svg>
    <path d="M4 10.5L12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z" />
  </Svg>
)
/** Two records leaning on each other: the album shelf. */
export const Albums = () => (
  <Svg>
    <rect x="3.5" y="6.5" width="13" height="13" rx="1.5" />
    <path d="M7.5 3.5h11a2 2 0 0 1 2 2v11" />
    <circle cx="10" cy="13" r="2" />
  </Svg>
)
export const Artists = () => (
  <Svg>
    <circle cx="12" cy="8.5" r="4" />
    <path d="M4.5 20c.8-3.8 3.8-6 7.5-6s6.7 2.2 7.5 6" />
  </Svg>
)
export const Songs = () => (
  <Svg>
    <path d="M9 18V5.5l10-2V16" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="16.5" cy="16" r="2.5" />
  </Svg>
)
export const Stats = () => (
  <Svg>
    <path d="M5 20V12M10 20V5M15 20v-9M20 20v-5" />
  </Svg>
)
/** A bookmark: albums someone asked to have added. */
export const Wishlist = () => (
  <Svg>
    <path d="M6.5 4h11a1 1 0 0 1 1 1v15.5L12 16l-6.5 4.5V5a1 1 0 0 1 1-1z" />
  </Svg>
)
export const Settings = () => (
  <Svg>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </Svg>
)
export const Lyrics = () => (
  <Svg>
    <path d="M4.5 5.5h15v10h-9l-4 3.5v-3.5h-2z" />
    <path d="M8 9h8M8 12h5" />
  </Svg>
)
export const Back = () => (
  <Svg>
    <path d="M15 5l-7 7 7 7" />
  </Svg>
)
export const Forward = () => (
  <Svg>
    <path d="M9 5l7 7-7 7" />
  </Svg>
)
/** Sleep timer. */
export const Moon = () => (
  <Svg>
    <path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" />
  </Svg>
)
export const Plus = () => (
  <Svg>
    <path d="M12 5v14M5 12h14" />
  </Svg>
)
export const Check = () => (
  <Svg>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Svg>
)
export const SignOut = () => (
  <Svg>
    <path d="M10 4.5H5.5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1H10M15 8l4 4-4 4M19 12H9.5" />
  </Svg>
)
export const Keyboard = () => (
  <Svg>
    <rect x="3" y="6" width="18" height="12" rx="1.5" />
    <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
  </Svg>
)
export const Upload = () => (
  <Svg>
    <path d="M12 15V4.5M7.5 9L12 4.5 16.5 9M5 15v3.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V15" />
  </Svg>
)
export const Clock = () => (
  <Svg>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
)
/** Gift box: wrapped, the year in review. */
export const Gift = () => (
  <Svg>
    <rect x="4" y="9" width="16" height="11" rx="1" />
    <path d="M3 9h18M12 9v11M12 9c-1.5-3.5-5-4-5-1.5S10 9 12 9zM12 9c1.5-3.5 5-4 5-1.5S14 9 12 9z" />
  </Svg>
)
/** A question: guess the song. */
export const Guess = () => (
  <Svg>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.6 9.8a2.4 2.4 0 1 1 3.6 2.1c-.8.5-1.2.9-1.2 1.8M12 16.4v.1" />
  </Svg>
)
/** Two circles that meet: a blend. */
export const Blend = () => (
  <Svg>
    <circle cx="9" cy="12" r="5.5" />
    <circle cx="15" cy="12" r="5.5" />
  </Svg>
)
/** A paper plane: send it to someone. */
export const Send = () => (
  <Svg>
    <path d="M20.5 3.5L10.5 13.5M20.5 3.5L14 20.5l-3.5-7-7-3.5z" />
  </Svg>
)
/** Three faders: the sound sheet. */
export const Faders = () => (
  <Svg>
    <path d="M6 4v7M6 15v5M12 4v2M12 10v10M18 4v9M18 17v3M3.5 13h5M9.5 8h5M15.5 15h5" />
  </Svg>
)
/** Two people with one sound between them. */
export const Together = () => (
  <Svg>
    <circle cx="7" cy="8" r="3" />
    <circle cx="17" cy="8" r="3" />
    <path d="M2 19c0-3.3 2.2-5.5 5-5.5 1.3 0 2.5.5 3.3 1.3M22 19c0-3.3-2.2-5.5-5-5.5-1.3 0-2.5.5-3.3 1.3M12 13v7" />
  </Svg>
)
/** Two places and the winding way between them: a journey. */
/** A drawing pin: a staff pick, up on the board. */
export const Pin = ({ filled }: { filled?: boolean }) => (
  <Svg>
    <path d="M9 4h6l-.75 6 3 3.5H6.75l3-3.5z" fill={filled ? 'currentColor' : undefined} />
    <path d="M12 13.5V20" />
  </Svg>
)
/** An hourglass: for later. */
export const Later = ({ filled }: { filled?: boolean }) => (
  <Svg>
    <path d="M6.5 4h11M6.5 20h11M8 4v3.5l4 4.5 4-4.5V4M8 20v-3.5l4-4.5 4 4.5V20" fill={filled ? 'currentColor' : undefined} />
  </Svg>
)
export const Fit = () => (
  <Svg>
    <path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15" />
  </Svg>
)
export const Map = () => (
  <Svg>
    <path d="M9 4.5 3.5 7v12.5L9 17l6 2.5 5.5-2.5V4.5L15 7zM9 4.5V17M15 7v12.5" />
  </Svg>
)
export const Journey = () => (
  <Svg>
    <circle cx="5.5" cy="18.5" r="2" />
    <circle cx="18.5" cy="5.5" r="2" fill="currentColor" />
    <path d="M7.5 18.5H15a3.25 3.25 0 0 0 0-6.5H9a3.25 3.25 0 0 1 0-6.5h7.5" />
  </Svg>
)
/** Down into a tray: kept on this device. `filled` once it is. */
/** Lines shortening downwards: order and filters. */
export const Sort = () => (
  <Svg>
    <path d="M4 7h16M7 12h10M10 17h4" />
  </Svg>
)
/** Up and down: the other way round. */
export const Swap = () => (
  <Svg>
    <path d="M8 19V5M4.5 8.5L8 5l3.5 3.5M16 5v14M12.5 15.5L16 19l3.5-3.5" />
  </Svg>
)
/** On this device, all of it: the ↓ in a full circle. */
export const Kept = () => (
  <Svg>
    <circle cx="12" cy="12" r="9.5" fill="currentColor" stroke="none" />
    <path d="M12 7v9.5M8 12.5l4 4 4-4" stroke="var(--bg)" strokeWidth="2" />
  </Svg>
)
export const Keep = ({ filled }: { filled?: boolean }) => (
  <Svg>
    <path d="M12 4.5V15M7.5 10.5L12 15l4.5-4.5" />
    <path d="M5 15v3.5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V15" fill={filled ? 'currentColor' : 'none'} />
  </Svg>
)
/** A flag at a moment of a song: a note. */
export const Note = () => (
  <Svg>
    <path d="M6 20V4.5M6 5h12.5l-3 4 3 4H6" />
  </Svg>
)
