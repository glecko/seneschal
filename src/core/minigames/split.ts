import type { Id } from '../model'
import type { Pair } from './definition'

type Values = Readonly<Record<Id, number>>

/** Leaves the same percentage of everything in the second place, and the rest in the first. */
export const splitAt = (values: Values, pairs: readonly Pair[], percent: number): Record<Id, number> =>
  Object.fromEntries(pairs.flatMap(([from, to]) => {
    const all = (values[from] ?? 0) + (values[to] ?? 0)
    const there = Math.min(all, Math.round((all * percent) / 100))
    return [[from, all - there], [to, there]]
  }))

/** The percentage that is in the second place. If it is not the same for everything, the average. */
export function percentOf(values: Values, pairs: readonly Pair[]): number {
  const shares = pairs.flatMap(([from, to]) => {
    const all = (values[from] ?? 0) + (values[to] ?? 0)
    return all > 0 ? [(100 * (values[to] ?? 0)) / all] : []
  })
  const average = shares.reduce((a, b) => a + b, 0) / (shares.length || 1)
  // Nobody is cut in two, so the average of an even split can be a little off.
  const even = (percent: number) => Object.entries(splitAt(values, pairs, percent)).every(([id, n]) => n === (values[id] ?? 0))
  const near = [...Array(101).keys()].sort((a, b) => Math.abs(a - average) - Math.abs(b - average))
  return near.find(even) ?? Math.round(average)
}
