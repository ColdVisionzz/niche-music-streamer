import type { Facet } from '../lib/facets'
import { cx } from '../lib/format'
import * as I from './Icons'
import s from './Library.module.css'

/**
 * A native picker dressed as a chip. The first option is the chip's name, so an unset one reads
 * "genre ▾"; a chosen one is filled. Nothing at all when there is nothing to choose.
 */
export function FacetPicker<K extends string | number>({ name, facets, chosen, onChoose }: { name: string; facets: Facet<K>[]; chosen: K | undefined; /** '' for any. */ onChoose: (value: string) => void }) {
  if (!facets.length && chosen === undefined) return null
  return (
    <label className={cx(s.select, chosen !== undefined && s.selectOn)}>
      <span className="sr-only">Filter by {name}</span>
      <select value={chosen ?? ''} onChange={(e) => onChoose(e.target.value)}>
        <option value="">{chosen === undefined ? name : `any ${name}`}</option>
        {/* A chosen value the facets no longer list (a shared link) still shows. */}
        {chosen !== undefined && !facets.some((f) => f.key === chosen) && <option value={chosen}>{chosen}</option>}
        {facets.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label} · {f.count.toLocaleString()}
          </option>
        ))}
      </select>
      <I.Down />
    </label>
  )
}
