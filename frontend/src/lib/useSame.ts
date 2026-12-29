import { useRef } from 'react'

/** The list as it was while it holds the same things in the same order, so what draws it isn't drawn again. */
export function useSame<T>(list: T[] | undefined): T[] | undefined {
  const had = useRef(list)
  if (list !== had.current && !(list && had.current && list.length === had.current.length && list.every((x, i) => x === had.current![i]))) had.current = list
  return had.current
}
