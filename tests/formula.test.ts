import { describe, expect, it } from 'vitest'
import { FormulaError, compile, type Scope } from '../src/core/minigames/formula'

const VALUES: Record<string, number> = { pan: 12, agua: 0, turn: 3 }
const GROUPS: Record<string, number[]> = { gente: [10, 0, 5] }

const scope: Scope = {
  members: (name) => GROUPS[name] ?? [VALUES[name] ?? 0],
  value: (name) => VALUES[name] ?? (GROUPS[name] ?? []).reduce((a, b) => a + b, 0),
  roll: (_, what) => ({ total: 7, rollers: 3, fails: 2 })[what],
  at: (place) => place === 'torre',
  short: (name) => (name === 'agua' ? 4 : 0),
}
const run = (source: string) => compile(source).run(scope)

describe('formulas', () => {
  it.each([
    ['1 + 2 * 3', 7], ['(1 + 2) * 3', 9], ['10 - 4 - 3', 3], ['12 / 4 / 3', 1], ['-2 + 5', 3], ['17 % 5', 2],
    ['pan * 2', 24], ['turn', 3], ['min(pan, 5)', 5], ['max(1, 2, 9)', 9], ['floor(7 / 2)', 3], ['ceil(7 / 2)', 4],
    ['sum(gente)', 15], ['avg(gente)', 7.5], ['short(agua)', 4], ['rollers(tirada)', 3], ['fails(tirada)', 2],
    ['pan > 10 and agua == 0', 1], ['pan > 10 and not agua == 0', 0], ['pan < 10 or at(torre)', 1], ['at(ciudad)', 0],
    ['if(agua == 0, 25, 1) + if(pan == 0, 10, 0)', 25],
  ])('%s is %d', (source, value) => expect(Number(run(source))).toBe(value))

  it.each(['1 +', '(1', 'pan pan', 'nada(3)', 'min(', ''])('«%s» is an error', (source) => expect(() => compile(source)).toThrow(FormulaError))
})
