import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useApp } from '../AppContext'
import type { Wish } from '../api/niche'
import { useIsAdmin } from '../lib/admin'
import { useLibrary } from '../lib/library'
import { matchLibrary } from '../lib/matchLibrary'
import { href } from '../lib/router'
import { cx, plural } from '../lib/format'
import { Status } from '../components/Status'
import l from '../components/Library.module.css'
import s from './Wishlist.module.css'

const score = (w: Wish) => w.up - w.down
const posted = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * The wishlist: album requests as one forum thread. Anyone posts and votes;
 * admins lock a request as added or declined. Open requests sort by score, then oldest first.
 */
export function WishlistView() {
  const { niche, notify } = useApp()
  const isAdmin = useIsAdmin()
  const library = useLibrary()
  const [wishes, setWishes] = useState<Wish[]>()
  const [error, setError] = useState<Error>()
  const [load, setLoad] = useState(0)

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
    void change(() => niche.voteWish(w.id, next), 'Couldn’t vote', wishes?.map((x) => (x.id === w.id ? moved : x)))
  }

  if (!wishes) return <Status error={error} loading onRetry={() => (setError(undefined), setLoad((n) => n + 1))} />

  // Thread numbers follow posting order, whatever the sort.
  const number = new Map(wishes.map((w, i) => [w.id, i + 1]))
  const posts = new Map<string, number>()
  for (const w of wishes) posts.set(w.by, (posts.get(w.by) ?? 0) + 1)
  const open = wishes.filter((w) => !w.resolved).sort((a, b) => score(b) - score(a) || a.at.localeCompare(b.at))
  const closed = wishes.filter((w) => w.resolved).sort((a, b) => b.resolved!.at.localeCompare(a.resolved!.at))

  const post = (w: Wish) => (
    <Post
      key={w.id}
      wish={w}
      n={number.get(w.id)!}
      posts={posts.get(w.by)!}
      albumId={inLibrary.get(w.id)}
      isAdmin={isAdmin === true}
      onVote={(v) => vote(w, v)}
      onResolve={(outcome) => void change(() => niche.resolveWish(w.id, outcome), 'Couldn’t update the request')}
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
          <span>
            {open.length} open · {closed.length} resolved
          </span>
        </div>
        {open.length ? open.map(post) : <p className={s.empty}>No open requests. Be the first to post one.</p>}
        <Reply onPost={(wish) => change(() => niche.addWish(wish), 'Couldn’t post the request')} />
        {closed.length > 0 && (
          <details className={s.archive}>
            <summary>archive: {plural(closed.length, 'locked thread')}</summary>
            {closed.map(post)}
          </details>
        )}
      </div>
    </section>
  )
}

function Post({ wish: w, n, posts, albumId, isAdmin, onVote, onResolve }: {
  wish: Wish
  n: number
  posts: number
  albumId?: string
  isAdmin: boolean
  onVote: (v: 1 | -1) => void
  onResolve: (outcome: 'added' | 'declined' | null) => void
}) {
  const title = `${w.artist} — ${w.name}${w.year ? ` (${w.year})` : ''}`
  const locked = !!w.resolved
  return (
    <article className={cx(s.post, locked && s.locked)} aria-label={`#${n}: ${title}`}>
      <div className={s.postBar}>
        <span>#{n}</span>
        <time dateTime={w.at}>{posted(w.at)}</time>
      </div>
      <div className={s.postGrid}>
        <div className={s.votes} role="group" aria-label={`Votes: ${score(w)}`}>
          <button aria-pressed={w.mine === 1} aria-label="Upvote" disabled={locked} onClick={() => onVote(1)}>
            ▲
          </button>
          <strong className={cx(score(w) > 0 && s.plus, score(w) < 0 && s.minus)}>{score(w)}</strong>
          <button aria-pressed={w.mine === -1} aria-label="Downvote" disabled={locked} onClick={() => onVote(-1)}>
            ▼
          </button>
        </div>
        <div className={s.author}>
          <strong>{w.by}</strong>
          <span>member</span>
          <span>requests: {posts}</span>
        </div>
        <div className={s.content}>
          <h3 className={s.subject}>
            {w.resolved && <span className={cx(s.tag, w.resolved.outcome === 'added' ? s.added : s.declined)}>[{w.resolved.outcome}]</span>}
            {title}
          </h3>
          {w.note && <p className={s.message}>{w.note}</p>}
          <p className={s.sig}>
            +{w.up} / −{w.down}
            {albumId && (
              <>
                {' · '}
                <a href={href('album', albumId)}>in the library »</a>
              </>
            )}
          </p>
          {w.resolved && (
            <p className={s.modNote}>
              Locked by {w.resolved.by}, {posted(w.resolved.at)}: {w.resolved.outcome === 'added' ? 'added to the library.' : 'declined.'}
            </p>
          )}
          {isAdmin && (
            <div className={s.modTools}>
              <span className="label">mod tools</span>
              {locked ? (
                <button className="btn" onClick={() => onResolve(null)}>
                  reopen
                </button>
              ) : (
                <>
                  <button className="btn" onClick={() => onResolve('added')}>
                    mark added
                  </button>
                  <button className="btn" onClick={() => onResolve('declined')}>
                    decline
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  )
}

function Reply({ onPost }: { onPost: (wish: { artist: string; name: string; year?: number; note?: string }) => Promise<boolean> }) {
  const [artist, setArtist] = useState('')
  const [name, setName] = useState('')
  const [year, setYear] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    const ok = await onPost({ artist: artist.trim(), name: name.trim(), ...(year && { year: Number(year) }), ...(note.trim() && { note: note.trim() }) })
    setBusy(false)
    if (ok) [setArtist, setName, setYear, setNote].forEach((set) => set(''))
  }

  return (
    <form className={s.reply} onSubmit={submit}>
      <div className={s.postBar}>
        <span>post a request</span>
      </div>
      <div className={s.fields}>
        <label className={s.field}>
          <span className="label">artist</span>
          <input required maxLength={1000} value={artist} onChange={(e) => setArtist(e.target.value)} />
        </label>
        <label className={s.field}>
          <span className="label">album</span>
          <input required maxLength={1000} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={cx(s.field, s.year)}>
          <span className="label">year</span>
          <input type="number" min={1900} max={2100} step={1} value={year} onChange={(e) => setYear(e.target.value)} />
        </label>
        <label className={cx(s.field, s.wide)}>
          <span className="label">message (optional)</span>
          <textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Which edition, why it belongs here…" />
        </label>
      </div>
      <button className="btn btn-primary" disabled={busy || !artist.trim() || !name.trim()}>
        {busy ? 'posting…' : 'submit request'}
      </button>
    </form>
  )
}
