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
