import type { Id, RollSheet, RunningMinigame } from '../model'
import { rollsOf, type Game, type Roll } from './definition'
import { allows, boardOf, derive, evaluate, maximumOf } from './engine'
import { rollField, settle, type Dice, type Pools } from './rolls'
import { play, type Step } from './step'

/** How a minigame is likely to go. Events are left out: only the DM knows when they come. */
export interface Forecast {
  games: number
  /** What its file asks about: the chance of something, or the usual value of something, if there was any game to take it from. */
  results: ({ name: string; chance: number } | { name: string; value: number | undefined })[]
  /** What was used up at some moment: how often, and the turn it usually happens. */
  empty: { id: Id; chance: number; turn: number }[]
  /** Of one resource at the end of each turn: the low, usual and high values. */
  chart?: { id: Id; max?: number; from: number; low: number[]; middle: number[]; high: number[] }
}

const middleOf = (sorted: readonly number[], part = 0.5): number => sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))] ?? 0

/** Plays the game many times from some values, with the rules of its file and the players there are. */
export function simulate(game: Game, from: Pick<RunningMinigame, 'turn' | 'values' | 'every'>, pools: Pools, dice: Dice, games: number): Forecast {
  const { plan } = game
  const last = game.turn.last !== undefined ? Math.min(game.turn.last, from.turn + plan.turns - 1) : from.turn + plan.turns - 1
  const roll = rollField(dice)
  const after = (turn: number, values: Record<Id, number>, step: Step | undefined, sheet: RollSheet) =>
    play(game, { turn, values, every: from.every }, step, sheet, pools, (fields) => settle(fields, sheet, roll)).board
  /** Those with most dice take part. */
  const best = (rolls: readonly Roll[], many: (id: string) => number | undefined): RollSheet => ({
    dice: {},
    who: Object.fromEntries(rolls.filter((r) => r.kind === 'players').map((r) => {
      // Somebody without dice is only there when everybody is.
      const all = pools(r.check!).filter((x) => (r.everyone ? !x.unmade : x.dice > 0))
      const n = many(r.id) ?? (r.everyone ? all.length : 1)
      return [r.id, [...all].sort((a, b) => b.dice - a.dice || a.difficulty - b.difficulty).slice(0, n).map((x) => x.id)]
    })),
  })
  const turnSheet = best(game.turn.rolls, (id) => plan.who[id])
  const deeds = plan.deeds.map((d) => {
    const deed = game.deeds.find((x) => x.id === d.deed)!
    return { ...d, deed, sheet: best(rollsOf(deed), () => d.who) }
  })

  const watched = game.resources.filter((r) => r.empty && (from.values[r.id] ?? 0) > 0)
  const emptied = new Map<Id, number[]>(watched.map((r) => [r.id, []]))
  const results = plan.results.map(() => 0)
  const ends: number[][] = plan.results.map(() => [])
  const series: number[][] = Array.from({ length: Math.max(0, last - from.turn + 1) }, () => [])

  for (let n = 0; n < games; n++) {
    let values = { ...from.values }
    const gone = new Set<Id>()
    const seen = plan.results.map(() => false)
    let over = false
    let board = boardOf(from.turn, values)
    derive(game, board)
    for (let turn = from.turn; turn <= last; turn++) {
      if (!over) {
        for (const { deed, places, every, from: first, sheet } of deeds) {
          if (turn < first || (turn - first) % every !== 0) continue
          board = boardOf(turn, values)
          const at = places.find(({ place, if: test }) => allows(game, board, test, place) && allows(game, board, deed.if, place))
          if (!at) continue
          values = after(turn, values, { deed, place: at.place }, sheet).values
        }
        board = after(turn, values, undefined, turnSheet)
        values = board.values
        for (const r of watched) {
          if (gone.has(r.id) || (values[r.id] ?? 0) > 0) continue
          gone.add(r.id)
          emptied.get(r.id)!.push(turn)
        }
        plan.results.forEach((result, i) => {
          if (result.ever && !seen[i]) seen[i] = allows(game, board, result.if)
        })
        over = plan.stop !== undefined && allows(game, board, plan.stop)
      }
      if (plan.chart) series[turn - from.turn]!.push(values[plan.chart] ?? 0)
    }
    plan.results.forEach((result, i) => {
      if (!(result.ever ? seen[i] : allows(game, board, result.if))) return
      results[i]!++
      if (result.value) ends[i]!.push(evaluate(game, board, result.value))
    })
  }

  const chart = plan.chart ? game.resource(plan.chart) : undefined
  for (const turn of series) turn.sort((a, b) => a - b)
  const max = chart && maximumOf(game, boardOf(from.turn, from.values), chart)
  return {
    games,
    results: plan.results.map(({ name, value }, i) =>
      value ? { name, value: ends[i]!.length > 0 ? middleOf(ends[i]!.sort((a, b) => a - b)) : undefined } : { name, chance: results[i]! / games }),
    empty: watched.flatMap(({ id }) => {
      const turns = emptied.get(id)!.sort((a, b) => a - b)
      return turns.length > 0 ? [{ id, chance: turns.length / games, turn: middleOf(turns) }] : []
    }),
    chart: chart && {
      id: chart.id, max: max === Infinity ? undefined : max, from: from.values[chart.id] ?? 0,
      low: series.map((t) => middleOf(t, 0.1)), middle: series.map((t) => middleOf(t)), high: series.map((t) => middleOf(t, 0.9)),
    },
  }
}
