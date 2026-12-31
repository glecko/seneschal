import { FieldError } from '../../../wod_system/src/reader'
import type { Effect, Game, Roll } from './definition'
import type { Formula } from './formula'

export const wrong = (field: string): never => {
  throw new FieldError(field)
}

/** Every name in a formula has to mean something. */
export function checkNames(game: Game): void {
  type Known = { rolls: readonly Roll[]; lets: Set<string> }
  const verify = (f: Formula | undefined, where: string, { rolls, lets }: Known) => {
    for (const { name, as } of f?.uses ?? []) {
      const found = as === 'roll' ? rolls.some((r) => r.id === name)
        : as === 'place' ? game.places.some((p) => p.id === name)
        : game.find(name).length > 0 || (as === 'value' && (name === 'turn' || lets.has(name) || rolls.some((r) => r.id === name)))
      if (!found) wrong(`${where}: ${name}`)
    }
  }
  /** What is worked out cannot be changed. */
  const changes = (name: string) => game.find(name).length > 0 && !game.find(name).some((id) => game.resource(id)!.is)
  const verifyRolls = (rolls: readonly Roll[], where: string, before: Known = { rolls: [], lets: new Set() }) => {
    for (const roll of rolls) {
      if (game.find(roll.id).length > 0 || before.rolls.some((r) => r.id === roll.id)) wrong(`${where}.rolls.${roll.id}`)
      for (const f of [roll.dice, roll.difficulty]) verify(f, `${where}.rolls.${roll.id}`, before)
    }
  }
  const verifyEffects = (effects: readonly Effect[], rolls: readonly Roll[], where: string, key = 'do', before?: Known): Known => {
    const known: Known = { rolls: [...(before?.rolls ?? []), ...rolls], lets: new Set(before?.lets) }
    effects.forEach((effect, i) => {
      const here = `${where}.${key}[${i + 1}]`
      verify(effect.if, here, known)
      for (const s of effect.do) {
        if (s.kind === 'take') {
          verify(s.amount, here, known)
          for (const name of s.from) if (!changes(name)) wrong(`${here}: ${name}`)
          continue
        }
        if (s.kind === 'strike') {
          verify(s.amount, here, known)
          for (const { name, part } of s.from) {
            if (!changes(name)) wrong(`${here}: ${name}`)
            verify(part, here, known)
          }
          continue
        }
        verify(s.to, here, known)
        if (s.kind === 'let') {
          if (game.find(s.name).length > 0) wrong(`${here}: ${s.name}`)
          known.lets.add(s.name)
        } else if (!changes(s.target)) wrong(`${here}: ${s.target}`)
      }
      for (const part of effect.say ?? []) if (typeof part !== 'string') verify(part, here, known)
    })
    return known
  }
  const nothing: Known = { rolls: [], lets: new Set() }
  for (const r of game.resources) for (const f of [r.is, r.if, r.uses, r.min, r.max, ...(r.feel ?? [])]) verify(f, `resources.${r.base}`, nothing)
  // Whether something is there cannot hang on something else that may not be.
  for (const r of game.resources) for (const { name } of r.if?.uses ?? []) if (game.find(name).some((id) => game.resource(id)!.if)) wrong(`resources.${r.base}.if: ${name}`)
  verifyRolls(game.turn.rolls, 'turn')
  const turn = verifyEffects(game.turn.do, game.turn.rolls, 'turn')
  verifyEffects(game.turn.remind, [], 'turn', 'remind')
  for (const deed of game.deeds) {
    const where = `${deed.side === 'event' ? 'events' : 'actions'}.${deed.id}`
    verify(deed.if, where, nothing)
    if (deed.first) verifyRolls(deed.first.rolls, `${where}.first`)
    const before = deed.first && verifyEffects(deed.first.do, deed.first.rolls, `${where}.first`)
    verifyRolls(deed.rolls, where, before)
    verifyEffects(deed.do, deed.rolls, where, 'do', before)
  }
  verify(game.plan.stop, 'simulate.stop', nothing)
  for (const { deed, places } of game.plan.deeds) for (const { if: test } of places) verify(test, `simulate.actions.${deed}.in`, nothing)
  for (const { name, if: test, value } of game.plan.results) for (const f of [test, value]) verify(f, `simulate.results: ${name}`, turn)
}
