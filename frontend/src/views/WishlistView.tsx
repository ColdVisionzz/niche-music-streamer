import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useApp } from '../AppContext'
import type { Wish } from '../api/niche'
import { useIsAdmin } from '../lib/admin'
import { loadedAlbum, useLibrary } from '../lib/library'
import { matchLibrary } from '../lib/matchLibrary'
import { forgetWishes } from '../lib/wishes'
import { useMenu } from '../lib/useMenu'
import { href, setQuery, useQuery } from '../lib/router'
import { cx, plural } from '../lib/format'
import { Status } from '../components/Status'
import * as I from '../components/Icons'
import l from '../components/Library.module.css'
import s from './Wishlist.module.css'

const score = (w: Wish) => w.up - w.down
const posted = (iso: string) => new Date(iso).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) // 2026-11-04 15:00

// "top" by score, then oldest first; "new" oldest first, like a thread.
const ORDERS = {
  top: (a: Wish, b: Wish) => score(b) - score(a) || a.at.localeCompare(b.at),
  new: (a: Wish, b: Wish) => a.at.localeCompare(b.at),
}
type Order = keyof typeof ORDERS
const ORDER_KEY = 'niche.wishlistOrder'

function savedOrder(): Order {
  try {
    return localStorage.getItem(ORDER_KEY) === 'new' ? 'new' : 'top'
  } catch {
    return 'top'
  }
}

/**
 * The wishlist: album requests as one forum thread on one board.
 * Anyone posts and votes; admins lock a request as added or declined.
 */
export function WishlistView() {
  useEffect(() => forgetWishes, [])
  const { client, niche, notify } = useApp()
  const me = client.credentials.username.toLowerCase()
  const isAdmin = useIsAdmin()
  const library = useLibrary()
  const [wishes, setWishes] = useState<Wish[]>()
  const [error, setError] = useState<Error>()
  const [load, setLoad] = useState(0)
  const [order, setOrder] = useState(savedOrder)

  useEffect(() => {
    let live = true
    niche.wishlist().then(
      (r) => live && setWishes(r.wishes),
      (err: Error) => live && setError(err),
    )
    return () => void (live = false)
  }, [niche, load])

  // A request already in the library links to it.
  const inLibrary = useMemo(() => {
    if (!wishes || !library.albums) return new Map<string, string>()
    const { pairs } = matchLibrary(wishes.map((w) => ({ artist: w.artist, title: w.name, id: w.id })), library.albums)
    return new Map(pairs.map(([album, w]) => [w.id, album.id]))
  }, [wishes, library.albums])

  async function change(work: () => Promise<{ wishes: Wish[] }>, failed: string, optimistic?: Wish[]) {
    const before = wishes
    if (optimistic) setWishes(optimistic)
    try {
      setWishes((await work()).wishes)
      return true
    } catch (err) {
      setWishes(before)
      notify(err instanceof Error ? `${failed}: ${err.message}` : failed, 'error')
      return false
    }
  }

  function vote(w: Wish, v: 1 | -1) {
    const next = w.mine === v ? 0 : v
    const moved = { ...w, mine: next, up: w.up - (w.mine === 1 ? 1 : 0) + (next === 1 ? 1 : 0), down: w.down - (w.mine === -1 ? 1 : 0) + (next === -1 ? 1 : 0) } as Wish
    void change(() => niche.voteWish(w.id, next), 'couldn’t vote', wishes?.map((x) => (x.id === w.id ? moved : x)))
  }

  function pick(o: Order) {
    setOrder(o)
    try {
      localStorage.setItem(ORDER_KEY, o)
    } catch {
      /* storage blocked: the choice lasts this visit */
    }
  }

  if (!wishes)
    return (
      <section>
        <header className={l.pageHead}>
          <h1 className={l.pageTitle}>wishlist</h1>
        </header>
        <Status error={error} loading={!error} onRetry={() => (setError(undefined), setLoad((n) => n + 1))} />
      </section>
    )

  const posts = new Map<string, number>()
  for (const w of wishes) posts.set(w.by, (posts.get(w.by) ?? 0) + 1)
  const open = wishes.filter((w) => !w.resolved).sort(ORDERS[order])
  const closed = wishes.filter((w) => w.resolved).sort((a, b) => b.resolved!.at.localeCompare(a.resolved!.at))

  const post = (w: Wish) => (
    <Post
      key={w.id}
      wish={w}
      posts={posts.get(w.by)!}
      albumId={inLibrary.get(w.id)}
      isAdmin={isAdmin === true}
      onVote={(v) => vote(w, v)}
      onWithdraw={w.by === me && !w.resolved ? () => void change(() => niche.withdrawWish(w.id), 'couldn’t withdraw the request').then((ok) => ok && notify(`withdrew “${w.name}”`)) : undefined}
      onResolve={(outcome) => void change(() => niche.resolveWish(w.id, outcome), 'couldn’t update the request')}
    />
  )

  return (
    <section>
      <header className={l.pageHead}>
        <h1 className={l.pageTitle}>wishlist</h1>
      </header>

      <div className={s.board}>
        <p className={s.crumbs}>
          niche <span aria-hidden="true">»</span> boards <span aria-hidden="true">»</span> album requests
        </p>
        <div className={s.threadHead}>
          <h2>thread: album requests</h2>
          <span className={s.counts}>
            {open.length} open · {closed.length} resolved
          </span>
          <div className={l.segmented} role="group" aria-label="Order">
            {(Object.keys(ORDERS) as Order[]).map((o) => (
              <button key={o} aria-pressed={order === o} onClick={() => pick(o)}>
                {o}
              </button>
            ))}
          </div>
        </div>
        {open.length ? (
          open.map(post)
        ) : (
          <div className={s.empty}>
            <I.Wishlist />
            <p>no open requests. missing an album? be the first to ask for it.</p>
            <button className="btn btn-primary" onClick={() => document.getElementById('wish-artist')?.focus()}>
              <I.Plus /> post a request
            </button>
          </div>
        )}
        {closed.length > 0 && (
          <details className={s.archive}>
            <summary>archive: {plural(closed.length, 'locked thread')}</summary>
            {closed.map(post)}
          </details>
        )}
        <Reply onPost={(wish) => change(() => niche.addWish(wish), 'couldn’t post the request')} />
      </div>
    </section>
  )
}

function Post({ wish: w, posts, albumId, isAdmin, onVote, onWithdraw, onResolve }: {
  wish: Wish
  posts: number
  albumId?: string
  isAdmin: boolean
  onVote: (v: 1 | -1) => void
  /** Your own open request. */
  onWithdraw?: () => void
  onResolve: (outcome: 'added' | 'declined' | null) => void
}) {
  const title = `${w.artist} — ${w.name}${w.year ? ` (${w.year})` : ''}`
  const locked = !!w.resolved
  const menu = useMenu(() => {
    const album = albumId && loadedAlbum(albumId)
    return album ? { album } : undefined
  })
  const tally = `Score ${score(w)}: ${w.up} up, ${w.down} down`
  return (
    <article className={cx(s.post, locked && s.locked)} aria-label={title}>
      <div className={s.postBar}>
        <strong>{w.by}</strong>
        <span>requests: {posts}</span>
        <time dateTime={w.at}>{posted(w.at)}</time>
        {onWithdraw && <Withdraw votes={w.up + w.down - 1} onWithdraw={onWithdraw} />}
        {isAdmin && (
          <span className={s.modTools}>
            mod:
            {locked ? (
              <button className="link-button" onClick={() => onResolve(null)}>
                reopen
              </button>
            ) : (
              <>
                <button className="link-button" onClick={() => onResolve('added')}>
                  mark added
                </button>
                <button className="link-button" onClick={() => onResolve('declined')}>
                  decline
                </button>
              </>
            )}
          </span>
        )}
      </div>
      <div className={s.votes} role="group" aria-label={tally} title={tally}>
        <button aria-pressed={w.mine === 1} aria-label="Upvote" disabled={locked} onClick={() => onVote(1)}>
          ▲
        </button>
        <strong className={cx(score(w) > 0 && s.plus, score(w) < 0 && s.minus)}>{score(w)}</strong>
        <button aria-pressed={w.mine === -1} aria-label="Downvote" disabled={locked} onClick={() => onVote(-1)}>
          ▼
        </button>
      </div>
      <div className={s.content}>
        <h3 className={s.subject}>
          {w.resolved && <span className={cx(s.tag, w.resolved.outcome === 'added' ? s.added : s.declined)}>{w.resolved.outcome}</span>}
          {title}
        </h3>
        {w.note && <p className={s.message}>{w.note}</p>}
        {albumId && (
          <a className={s.inLibrary} href={href('album', albumId)} {...menu}>
            in the library »
          </a>
        )}
        {w.resolved && (
          <p className={s.modNote}>
            Locked by {w.resolved.by}, {posted(w.resolved.at)}: {w.resolved.outcome === 'added' ? 'added to the library.' : 'declined.'}
          </p>
        )}
      </div>
    </article>
  )
}

/** Asks once more in place, as the votes go with it. */
function Withdraw({ votes, onWithdraw }: { votes: number; onWithdraw: () => void }) {
  const [sure, setSure] = useState(false)
  if (!sure)
    return (
      <span className={s.modTools}>
        <button className="link-button" onClick={() => setSure(true)}>
          withdraw
        </button>
      </span>
    )
  return (
    <span className={s.modTools}>
      {votes > 0 ? `${plural(votes, 'vote')} go${votes === 1 ? 'es' : ''} too.` : 'sure?'}
      <button className="link-button" autoFocus onClick={onWithdraw}>
        withdraw
      </button>
      <button className="link-button" onClick={() => setSure(false)}>
        keep
      </button>
    </span>
  )
}

function Reply({ onPost }: { onPost: (wish: { artist: string; name: string; year?: number; note?: string }) => Promise<boolean> }) {
  const [artist, setArtist] = useState('')
  const [name, setName] = useState('')
  const [year, setYear] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const query = useQuery()

  // A search that found nothing arrives as `?artist=…&album=…`: fill the box in, bring it
  // into view on its first empty field, and drop the query so a reload starts empty.
  useEffect(() => {
    const a = query.get('artist')
    const b = query.get('album')
    if (a === null && b === null) return
    setArtist(a ?? '')
    setName(b ?? '')
    setQuery(new URLSearchParams(), false)
    const el = form.current!
    const first = ([['artist', a], ['album', b], ['year', year], ['note', note]] as const).find(([, v]) => !v)?.[0] ?? 'note'
    ;(el.elements.namedItem(first) as HTMLElement).focus({ preventScroll: true })
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [query])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    const ok = await onPost({ artist: artist.trim(), name: name.trim(), ...(year && { year: Number(year) }), ...(note.trim() && { note: note.trim() }) })
    setBusy(false)
    if (ok) [setArtist, setName, setYear, setNote].forEach((set) => set(''))
  }

  const missing = [!artist.trim() && 'artist', !name.trim() && 'album'].filter(Boolean)
  const hint = missing.length ? `${missing.join(' and ')} required` : ''

  return (
    <form ref={form} className={s.reply} onSubmit={submit}>
      <div className={s.postBar}>post a request</div>
      <div className={s.fields}>
        <label className={s.field}>
          <span className="label">artist</span>
          <input id="wish-artist" name="artist" required maxLength={1000} value={artist} onChange={(e) => setArtist(e.target.value)} />
        </label>
        <label className={s.field}>
          <span className="label">album</span>
          <input name="album" required maxLength={1000} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={s.field}>
          <span className="label">year</span>
          <input name="year" type="number" min={1900} max={2100} step={1} value={year} onChange={(e) => setYear(e.target.value)} />
        </label>
        <label className={cx(s.field, s.wide)}>
          <span className="label">message (optional)</span>
          <textarea name="note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Which edition, why it belongs here…" />
        </label>
        <div className={s.send}>
          <button className={cx('btn btn-primary', s.submit)} disabled={busy || !!hint} aria-describedby="wish-hint">
            {busy ? 'posting…' : 'submit request'}
          </button>
          <span id="wish-hint" className={s.hint}>
            {hint}
          </span>
        </div>
      </div>
    </form>
  )
}
