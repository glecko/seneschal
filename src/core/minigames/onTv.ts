import type { Level, Resource } from './definition'
import { boardOf, evaluate, isThere, maximumOf } from './engine'
import type { Formula } from './formula'
import type { Playing } from './playing'
import { lasts } from './step'

/** What the players see of a minigame. Whatever reaches the TV comes from here, and nothing here says more than its level allows. */

/** What can be said of a resource, and nothing more than what is said. */
export type Shown =
  /** It is there, but the players do not know how much. */
  | { kind: 'unknown' }
  /** With `reserve`, what there would be if it stopped being endless. */
  | { kind: 'word'; text: string; colour?: string; reserve?: Shown }
  /** There is nothing left. */
  | { kind: 'empty'; text: string }
  /** A figure, or two that it is between. Without `to` after `rough`, it is at least the first. */
  | { kind: 'figure'; from: number; to?: number; rough?: true; unit?: 'percent' | 'turn' | 'week' | 'month'; measure?: string }

/** From the worst to the best, without steps between them. */
const colourOf = (part: number): string => `hsl(${Math.round(4 + 122 * part)} ${Math.round(72 - 24 * part)}% ${Math.round(63 - 3 * part)}%)`

/** Between which round numbers something is. */
function around(value: number): { from: number; to: number } {
  if (value <= 5) return { from: 1, to: 5 }
  const step = 10 ** Math.floor(Math.log10(value))
  const edges = [1, 2, 3, 5, 7.5, 10].map((n) => (step === 1 && n === 7.5 ? 7 : n * step))
  const i = edges.findIndex((edge) => value < edge)
  return { from: edges[i - 1]!, to: edges[i]! }
}

function roughTurns(turns: number, daily: boolean): Shown {
  const steps: [most: number, unit: 'turn' | 'week' | 'month', from: number, to?: number][] = daily
    ? [[2, 'turn', 1, 2], [4, 'turn', 3, 4], [7, 'turn', 5, 7], [14, 'week', 1, 2], [28, 'week', 2, 4], [60, 'month', 1, 2], [90, 'month', 2, 3], [Infinity, 'month', 3]]
    : [[2, 'turn', 1, 2], [5, 'turn', 3, 5], [10, 'turn', 6, 10], [Infinity, 'turn', 10]]
  const [, unit, from, to] = steps.find(([most]) => turns <= most)!
  return { kind: 'figure', from, ...(to !== undefined && { to }), rough: true, unit }
}

export const levelOf = ({ running }: Playing, r: Resource): Level => {
  const level = running.levels[r.id]
  return level && r.levels.includes(level) ? level : r.levels[0]!
}

/** Whether there is nothing at all in a place, but for the state it is in. */
export const isDeserted = ({ game, values }: Playing, place: string | undefined): boolean =>
  place !== undefined && game.resources.every((r) => r.place !== place || r.steps || r.is || (values[r.id] ?? 0) === 0)

/**
 * Whether it is as if it were not there, because there is none and it is not worth telling. In a deserted place nothing is.
 * What ran out before anybody counted it still counts: if it vanished, the players would know.
 */
export const isAbsent = (p: Playing, r: Resource): boolean =>
  (p.values[r.id] ?? 0) === 0 && (r.hideZero || (!r.steps && isDeserted(p, r.place))) && !(r.start > 0 && levelOf(p, r) === 'unknown')

/** How a resource is seen at a level. Nothing of it can be told from what is not returned. */
export function shownAt(p: Playing, r: Resource, level: Level): Shown | undefined {
  const { game, running, values } = p
  const board = boardOf(running.turn, values)
  if (level === 'hidden' || !isThere(game, board, r) || isAbsent(p, r)) return undefined
  if (level === 'unknown') return { kind: 'unknown' }
  const value = values[r.id] ?? 0
  const pace = r.show === 'turns' ? lasts(game, running, r.id) : undefined
  /** Nothing uses it up now, so what is told is what there is in reserve. */
  const endless = pace === Infinity && r.endless !== undefined
  const uses = endless && r.uses ? evaluate(game, board, r.uses, r.place) : 0
  if (endless && uses <= 0) return { kind: 'word', text: r.endless!, colour: colourOf(1) }
  if (value <= 0 && !r.steps && r.empty && !endless) return { kind: 'empty', text: r.empty }
  const turns = endless ? value / uses : pace
  const told = (shown: Shown): Shown => (endless ? { kind: 'word', text: r.endless!, colour: shown.kind === 'word' ? shown.colour : colourOf(1), reserve: shown } : shown)
  if (level === 'feel' && r.feel && r.words.length > 0) {
    const at = (f: Formula) => evaluate(game, board, f, r.place)
    const [worst, best] = [at(r.feel[0]), at(r.feel[1])]
    const part = Math.min(1, Math.max(0, ((turns ?? value) - worst) / (best - worst || 1)))
    return told({ kind: 'word', text: r.words[Math.min(r.words.length - 1, Math.floor(part * r.words.length))]!, colour: colourOf(part) })
  }
  if (r.steps) return { kind: 'word', text: r.steps[value] ?? '' }
  if (turns !== undefined) {
    if (turns === Infinity) return { kind: 'word', text: r.words.at(-1) ?? '∞', colour: colourOf(1) }
    const whole = Math.round(turns)
    return told(level === 'range' ? roughTurns(whole, /^d[ií]a$/i.test(game.turn.name)) : { kind: 'figure', from: whole, unit: 'turn' })
  }
  if (r.show === 'percent') {
    const percent = Math.floor(r.max ? (100 * value) / (maximumOf(game, board, r) || 1) : value)
    if (level === 'exact') return { kind: 'figure', from: percent, unit: 'percent' }
    const from = Math.min(75, Math.floor(percent / 25) * 25)
    return { kind: 'figure', from, to: from + 25, rough: true, unit: 'percent' }
  }
  const measure = r.unit === undefined ? {} : { measure: r.unit }
  return level === 'range' && value > 0 ? { kind: 'figure', ...around(value), rough: true, ...measure } : { kind: 'figure', from: Math.floor(value), ...measure }
}

export const shownOf = (p: Playing, r: Resource): Shown | undefined => shownAt(p, r, levelOf(p, r))

export interface TvResource {
  name: string
  icon?: string
  shown: Shown
}

export interface TvMinigame {
  title: string
  turn: { name: string; now: number; last?: number }
  /** By place. Those of nowhere in particular come first, without a name. */
  groups: { name?: string; items: TvResource[] }[]
}

/** What the players see of a game. Whatever is hidden leaves no trace, not even its place. */
export function minigameOnTv(p: Playing): TvMinigame {
  const { game, running } = p
  const itemsIn = (place: string | undefined) => game.resources.filter((r) => r.place === place).flatMap((r): TvResource[] => {
    const shown = shownOf(p, r)
    return shown ? [{ name: r.name, ...(r.icon && { icon: r.icon }), shown }] : []
  })
  const groups = [undefined, ...game.places].map((place) => ({ ...(place && { name: place.name }), items: itemsIn(place?.id) })).filter((g) => g.items.length > 0)
  const { name, last } = game.turn
  return { title: game.title, turn: { name, now: last ? Math.min(running.turn, last) : running.turn, ...(last !== undefined && { last }) }, groups }
}
