import { poolsFor, type Check, type Pool } from '../../../wod_system/src/dice'
import { netChances } from '../../../wod_system/src/rolls'
import { traitKind } from '../../../wod_system/src/traits'
import { findChecks } from '../checks'
import { getActor } from '../creatures'
import type { AppState, RollSheet } from '../model'
import type { Game, Roll } from './definition'
import { NOT_ROLLED, evaluate, type Board, type Rolled } from './engine'

/** Whoever throws the dice when nobody has written what came out. */
export interface Dice {
  d10(): number
  /** Net successes, never fewer than none. */
  net(dice: number, difficulty: number): number
}

export const diceOf = (d10: () => number): Dice => ({
  d10,
  net(dice, difficulty) {
    let net = 0
    for (let i = 0; i < dice; i++) {
      const die = d10()
      net += die >= difficulty ? 1 : die === 1 ? -1 : 0
    }
    return Math.max(0, net)
  },
})

/** One thing to roll at the table, with a field for what comes out. */
export interface Field {
  /** Of the roll and, if a player rolls it, of who. */
  key: string
  roll: Roll
  player?: Asked
  dice: number
  difficulty: number
  /** What can be written in it. */
  min: number
  max: number
  /** Its dice hang on something that is not known yet, so nothing can be written in it until then. */
  waits?: true
}

/** A check as it is written in a text: "Astucia + Senescal D7". */
export const checkOf = (text: string): Check | undefined => findChecks(text)[0]?.check

/** Somebody who can be asked for a check. Without dice they are sure to fail, but for the resolución they may spend. */
export interface Asked extends Pool {
  /** Their sheet has no abilities yet, so there is no character to play. They only take part if they are chosen. */
  unmade?: true
}

/** Whom each check of the game can be asked of, with the dice that each of them rolls. */
export type Pools = (check: string) => Asked[]

export const poolsIn = (state: AppState): Pools => (text) => {
  const check = checkOf(text)
  if (!check) return []
  const rollers = state.campaign.players.map((p) => {
    const actor = getActor(state, p.id)!
    return { id: p.id, name: p.name, traits: actor.stats.traits, penalty: actor.penalty }
  })
  const able = poolsFor(check, rollers)
  return rollers.map(({ id, name, traits }): Asked => {
    const pool = able.find((a) => a.id === id)
    const unmade = !Object.entries(traits).some(([trait, score]) => score > 0 && traitKind(trait) === 'ability')
    return { id, name, dice: pool?.dice ?? 0, difficulty: pool?.difficulty ?? check.difficulty, cap: pool?.cap, ...(unmade && { unmade }) }
  })
}

/** Resolución, or a merit, can go beyond the dice. */
const BEYOND = 10

/** Who takes part in a roll of the players. */
export const rollersOf = (roll: Roll, { who }: RollSheet, pools: Pools): Asked[] => {
  const all = pools(roll.check ?? '')
  const chosen = who[roll.id]
  return chosen ? all.filter((p) => chosen.includes(p.id)) : roll.everyone ? all.filter((p) => !p.unmade) : []
}

/** Everything that has to be rolled. What has no dice has no field. */
export function fieldsOf(game: Game, board: Board, rolls: readonly Roll[], sheet: RollSheet, pools: Pools, place?: string): Field[] {
  return rolls.flatMap((roll): Field[] => {
    if (roll.kind === 'amount') return [{ key: roll.id, roll, dice: 0, difficulty: 0, min: 0, max: Infinity }]
    if (roll.kind === 'total') return [{ key: roll.id, roll, dice: roll.count!, difficulty: 0, min: roll.count!, max: 10 * roll.count! }]
    if (roll.kind === 'players') {
      return rollersOf(roll, sheet, pools).map((player) => ({
        key: `${roll.id}:${player.id}`, roll, player, dice: player.dice, difficulty: player.difficulty, min: 0, max: player.dice + BEYOND,
      }))
    }
    const dice = Math.max(0, Math.floor(evaluate(game, board, roll.dice!, place)))
    const difficulty = Math.min(10, Math.max(2, Math.round(evaluate(game, board, roll.difficulty!, place))))
    return dice > 0 ? [{ key: roll.id, roll, dice, difficulty, min: 0, max: dice }] : []
  })
}

/** What is written in a field. An amount may have its thousands apart. */
const writtenIn = ({ key, roll, waits }: Field, { dice }: RollSheet): string => {
  if (waits) return ''
  const text = dice[key]?.trim() ?? ''
  return roll.kind === 'amount' && /^\d{1,3}(\.\d{3})+$/.test(text) ? text.replaceAll('.', '') : text
}

/** Whether what is written in a field can be used. Of whoever has no dice, nothing has to be written: it is a failure. */
export function fieldState(field: Field, sheet: RollSheet): 'empty' | 'none' | 'good' | 'bad' {
  const { min, max, player, dice } = field
  const text = writtenIn(field, sheet)
  if (text === '') return player && dice === 0 ? 'none' : 'empty'
  return /^\d+$/.test(text) && Number(text) >= min && Number(text) <= max ? 'good' : 'bad'
}

/** Whether what comes out of a field is known already. */
export const isKnown = (field: Field, sheet: RollSheet): boolean => ['good', 'none'].includes(fieldState(field, sheet))

/** Why nothing can go on: something impossible is written, or the DM has yet to decide an amount. The app rolls what is empty, but it never replaces what somebody wrote. */
export function obstacle(fields: readonly Field[], sheet: RollSheet): 'wrong' | 'undecided' | undefined {
  if (fields.some((f) => fieldState(f, sheet) === 'bad')) return 'wrong'
  return fields.some((f) => f.roll.kind === 'amount' && fieldState(f, sheet) === 'empty') ? 'undecided' : undefined
}

export interface Settled {
  rolls: Record<string, Rolled>
  /** For the record: who got what, and whether the app had to roll it. */
  told: { name: string; player?: string; value: number; auto?: true }[]
}

/** What came out of everything, once `missing` says what to do with the fields that are empty. */
export function settle(fields: readonly Field[], sheet: RollSheet, missing: (field: Field) => number): Settled {
  const rolls: Record<string, Rolled> = {}
  const told: Settled['told'] = []
  for (const field of fields) {
    const { roll, player } = field
    const auto = !isKnown(field, sheet)
    const value = auto ? missing(field) : Number(writtenIn(field, sheet))
    const before = rolls[roll.id] ?? NOT_ROLLED
    rolls[roll.id] = { total: before.total + value, rollers: before.rollers + 1, fails: before.fails + Number(value === 0) }
    told.push({ name: roll.name, ...(player && { player: player.name }), value, ...(auto && { auto }) })
  }
  return { rolls, told }
}

/** What the app rolls for an empty field. */
export const rollField = (dice: Dice) => ({ roll, player, dice: n, difficulty }: Field): number => {
  if (roll.kind === 'amount') return 0
  if (roll.kind === 'total') return Array.from({ length: n }, () => dice.d10()).reduce((a, b) => a + b, 0)
  const net = dice.net(n, difficulty)
  return player?.cap === undefined ? net : Math.min(net, player.cap)
}

/** What is to be expected of some fields that may be empty yet. */
export function expected(fields: readonly Field[], sheet: RollSheet): Record<string, Rolled> {
  const rolls: Record<string, Rolled> = {}
  for (const field of fields) {
    const { roll, player, dice, difficulty } = field
    const written = isKnown(field, sheet) ? Number(writtenIn(field, sheet)) : undefined
    const odds = roll.kind === 'total' || roll.kind === 'amount' ? [] : netChances(dice, difficulty)
    const total = written ?? (roll.kind === 'total' ? 5.5 * dice : odds.reduce((sum, chance, n) => sum + chance * Math.min(n, player?.cap ?? n), 0))
    const fails = written !== undefined ? Number(written === 0) : (odds[0] ?? 0)
    const before = rolls[roll.id] ?? NOT_ROLLED
    rolls[roll.id] = { total: before.total + total, rollers: before.rollers + 1, fails: before.fails + fails }
  }
  return rolls
}
