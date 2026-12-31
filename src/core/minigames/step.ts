import type { Id, RollSheet, RunningMinigame } from '../model'
import { phasesOf, type Deed, type Game } from './definition'
import { apply, boardOf, passTurn, valuesOf, type Board } from './engine'
import { expected, fieldsOf, isKnown, type Field, type Pools, type Settled } from './rolls'

/** Where a game is, as far as its rules care. */
export type From = Pick<RunningMinigame, 'turn' | 'values' | 'every'>

/** Something that is done: an action or an event, in a place or nowhere in particular. Without one, the turn ends. */
export interface Step {
  deed: Deed
  place?: string
}

/** How a step goes: how it leaves everything, what had to be rolled for it, and what came out. */
export interface Played {
  board: Board
  fields: Field[]
  told: Settled['told']
}

/**
 * Does a step, once `come` says what comes of its rolls. Playing, foretelling and simulating all go through here.
 * What happens first is over before the dice of the rest are counted.
 */
export function play(game: Game, { turn, values, every }: From, step: Step | undefined, sheet: RollSheet, pools: Pools, come: (fields: Field[]) => Settled): Played {
  const board = boardOf(turn, { ...values })
  const fields: Field[] = []
  const told: Settled['told'] = []
  let known = true
  for (const phase of step ? phasesOf(step.deed) : [game.turn]) {
    const own = fieldsOf(game, board, phase.rolls, sheet, pools, step?.place).map((f): Field => (known ? f : { ...f, waits: true }))
    const settled = come(own)
    Object.assign(board.rolls, settled.rolls)
    if (step) apply(game, phase.do, board, step.place)
    else passTurn(game, board, every)
    fields.push(...own)
    told.push(...settled.told)
    known &&= own.every((f) => isKnown(f, sheet))
  }
  return { board, fields, told }
}

/** How a step is to be expected to go, with what has been written so far. */
export const foretell = (game: Game, from: From, step: Step | undefined, sheet: RollSheet, pools: Pools): Played =>
  play(game, from, step, sheet, pools, (fields) => ({ rolls: expected(fields, sheet), told: [] }))

/** What has to be rolled for a step. */
export const fieldsIn = (game: Game, { turn, values }: Pick<From, 'turn' | 'values'>, step: Step | undefined, sheet: RollSheet, pools: Pools): Field[] =>
  foretell(game, { turn, values, every: [] }, step, sheet, pools).fields

/** What is not as it was, in the order of the file. */
export const changesOf = (game: Game, before: Record<Id, number>, after: Record<Id, number>): { id: Id; before: number; after: number }[] =>
  game.resources.flatMap(({ id }) => {
    const [was, is] = [before[id] ?? 0, after[id] ?? 0]
    return was === is ? [] : [{ id, before: was, after: is }]
  })

/** How many turns something lasts if each of them uses up as much as this one, or Infinity. Only the rules of the turn count, without any roll. */
export function lasts(game: Game, running: From, id: Id): number {
  const values = valuesOf(game, running)
  const first = values[id] ?? 0
  const board = boardOf(running.turn, { ...values })
  passTurn(game, board, running.every)
  const used = first - board.values[id]! + (board.short[id] ?? 0)
  return used > 0 ? first / used : Infinity
}
