// JSON files under the data directory, kept pretty-printed so the owner can edit them by hand.
// A write goes to a temp file that is then renamed over the target, so a crash mid-write
// leaves the old file whole. All writes go through one queue, one at a time.
import { readFile, rename, stat, writeFile } from 'node:fs/promises'

let queue: Promise<unknown> = Promise.resolve()

export class JsonFile<T> {
  path: string
  empty: () => T
  #cache: { mtimeMs: number; value: T } | undefined

  constructor(path: string, empty: () => T) {
    this.path = path
    this.empty = empty
  }

  /** The current contents. Re-read from disk whenever the file's mtime changes (a hand edit). */
  async read(): Promise<T> {
    let mtimeMs: number
    try {
      mtimeMs = (await stat(this.path)).mtimeMs
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return this.empty()
      throw err
    }
    if (this.#cache?.mtimeMs !== mtimeMs) this.#cache = { mtimeMs, value: JSON.parse(await readFile(this.path, 'utf8')) as T }
    return structuredClone(this.#cache.value)
  }

  /** Read, change and write back. `change` may edit the value in place or return a new one. */
  update(change: (value: T) => T | void): Promise<T> {
    const run = queue.then(async () => {
      const value = await this.read()
      const next = change(value) ?? value
      await writeAtomic(this.path, JSON.stringify(next, null, 2) + '\n')
      this.#cache = undefined
      return next
    })
    queue = run.catch(() => {})
    return run
  }
}

export async function writeAtomic(path: string, text: string) {
  const tmp = `${path}.${process.pid}.tmp`
  await writeFile(tmp, text)
  await rename(tmp, path)
}
