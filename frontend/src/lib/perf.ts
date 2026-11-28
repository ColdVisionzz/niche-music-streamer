// User Timing marks for the performance baseline. They cost next to nothing,
// so they are always on. See them in the DevTools Performance panel, or run nichePerf() in
// the console for a table of every measure with its median.

export function mark(name: string) {
  performance.mark(name)
}

/** Measures from the latest `start` mark to now. Does nothing if `start` was never marked. */
export function measure(name: string, start: string) {
  try {
    performance.measure(name, start)
  } catch {
    /* start mark missing */
  }
}

function report() {
  const byName = new Map<string, number[]>()
  for (const m of performance.getEntriesByType('measure')) byName.set(m.name, [...(byName.get(m.name) ?? []), m.duration])
  const rows = [...byName].map(([name, ds]) => {
    const sorted = [...ds].sort((a, b) => a - b)
    return { name, count: ds.length, median: Math.round(sorted[Math.floor((sorted.length - 1) / 2)]!), last: Math.round(ds.at(-1)!) }
  })
  console.table(rows)
}
;(window as unknown as { nichePerf: () => void }).nichePerf = report

/** Start time of the latest `name` mark, or -1. */
export function lastMark(name: string) {
  return performance.getEntriesByName(name, 'mark').at(-1)?.startTime ?? -1
}
