/**
 * The arithmetic of the minigames: numbers, names, + - * / %, comparisons, `and`, `or`, `not` and a few functions.
 * There is no chance in it on purpose. Dice are only declared as rolls, so that each of them has a field to write in.
 */

export class FormulaError extends Error {}

/** What the names of a formula mean where it is used. */
export interface Scope {
  value(name: string): number
  /** Of a group, or of something that is in several places. */
  members(name: string): number[]
  roll(name: string, what: 'rollers' | 'fails'): number
  at(place: string): boolean
  /** How much was missing of something this turn. */
  short(name: string): number
}

export type NameUse = { name: string; as: 'value' | 'members' | 'roll' | 'place' | 'short' }

export interface Formula {
  source: string
  run(scope: Scope): number
  uses: NameUse[]
}

type Run = Formula['run']

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|([\p{L}_][\p{L}\d_]*(?:\.[\p{L}_][\p{L}\d_]*)?)|(==|!=|<=|>=|[-+*/%<>(),]))/uy
const WORDS = ['and', 'or', 'not']
/** What a sum of fractions leaves over is not a unit more. */
const TINY = 1e-9

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  '==': (a, b) => Math.abs(a - b) < TINY, '!=': (a, b) => Math.abs(a - b) >= TINY,
  '<': (a, b) => a < b - TINY, '>': (a, b) => a > b + TINY, '<=': (a, b) => a <= b + TINY, '>=': (a, b) => a >= b - TINY,
}

const PLAIN: Record<string, { args: [number, number]; run: (...values: number[]) => number }> = {
  min: { args: [1, Infinity], run: Math.min },
  max: { args: [1, Infinity], run: Math.max },
  floor: { args: [1, 1], run: (n) => Math.floor(n! + TINY) },
  ceil: { args: [1, 1], run: (n) => Math.ceil(n! - TINY) },
  round: { args: [1, 1], run: (n) => Math.round(n!) },
}

/** Functions whose argument is a name and not a number. */
const NAMED: Record<string, { as: NameUse['as']; run: (scope: Scope, name: string) => number }> = {
  sum: { as: 'members', run: (s, name) => s.members(name).reduce((a, b) => a + b, 0) },
  /** Whatever is at zero is not there, so it does not count. */
  avg: {
    as: 'members',
    run: (s, name) => {
      const there = s.members(name).filter((n) => n > 0)
      return there.length === 0 ? 0 : there.reduce((a, b) => a + b, 0) / there.length
    },
  },
  rollers: { as: 'roll', run: (s, name) => s.roll(name, 'rollers') },
  fails: { as: 'roll', run: (s, name) => s.roll(name, 'fails') },
  at: { as: 'place', run: (s, name) => Number(s.at(name)) },
  short: { as: 'short', run: (s, name) => s.short(name) },
}

export const FUNCTIONS = [...Object.keys(PLAIN), ...Object.keys(NAMED), 'if']

function tokensOf(source: string): string[] {
  const tokens: string[] = []
  TOKEN.lastIndex = 0
  const text = source.trimEnd()
  while (TOKEN.lastIndex < text.length) {
    const match = TOKEN.exec(text)
    if (!match) throw new FormulaError(source)
    tokens.push(match[0].trim())
  }
  return tokens
}

export function compile(source: string): Formula {
  const tokens = tokensOf(source)
  const uses: NameUse[] = []
  let at = 0
  const fail = (): never => {
    throw new FormulaError(source)
  }
  const take = (...options: string[]): string | undefined => (options.includes(tokens[at] ?? '') ? tokens[at++] : undefined)
  const isName = (token: string | undefined): token is string => token !== undefined && /^[\p{L}_]/u.test(token) && !WORDS.includes(token)

  const either = (): Run => {
    let left = both()
    while (take('or')) {
      const [a, b] = [left, both()]
      left = (s) => (a(s) ? 1 : b(s) ? 1 : 0)
    }
    return left
  }
  const both = (): Run => {
    let left = negated()
    while (take('and')) {
      const [a, b] = [left, negated()]
      left = (s) => (a(s) && b(s) ? 1 : 0)
    }
    return left
  }
  const negated = (): Run => {
    if (!take('not')) return comparison()
    const inner = negated()
    return (s) => (inner(s) ? 0 : 1)
  }
  const comparison = (): Run => {
    const a = added()
    const sign = take(...Object.keys(COMPARE))
    if (!sign) return a
    const [compare, b] = [COMPARE[sign]!, added()]
    return (s) => Number(compare(a(s), b(s)))
  }
  const added = (): Run => {
    let left = multiplied()
    for (let sign = take('+', '-'); sign; sign = take('+', '-')) {
      const [a, b] = [left, multiplied()]
      left = sign === '+' ? (s) => a(s) + b(s) : (s) => a(s) - b(s)
    }
    return left
  }
  const multiplied = (): Run => {
    let left = single()
    for (let sign = take('*', '/', '%'); sign; sign = take('*', '/', '%')) {
      const [a, b] = [left, single()]
      if (sign === '*') left = (s) => a(s) * b(s)
      // Nothing shared among nobody is nothing: a game never stops because of it.
      else if (sign === '/') left = (s) => a(s) / (b(s) || Infinity)
      else left = (s) => a(s) % (b(s) || Infinity)
    }
    return left
  }
  const single = (): Run => {
    if (take('-')) {
      const inner = single()
      return (s) => -inner(s)
    }
    if (take('(')) {
      const inner = either()
      return take(')') ? inner : fail()
    }
    const token = tokens[at++]
    if (token === undefined) return fail()
    if (/^\d/.test(token)) {
      const number = Number(token)
      return () => number
    }
    if (!isName(token)) return fail()
    if (!take('(')) {
      uses.push({ name: token, as: 'value' })
      return (s) => s.value(token)
    }
    const named = NAMED[token]
    if (named) {
      const name = tokens[at++]
      if (!isName(name) || !take(')')) return fail()
      uses.push({ name, as: named.as })
      return (s) => named.run(s, name)
    }
    const args = [either()]
    while (take(',')) args.push(either())
    if (!take(')')) return fail()
    if (token === 'if') {
      const [test, yes, no] = args
      return args.length === 3 ? (s) => (test!(s) ? yes!(s) : no!(s)) : fail()
    }
    const plain = Object.hasOwn(PLAIN, token) ? PLAIN[token]! : fail()
    if (args.length < plain.args[0] || args.length > plain.args[1]) return fail()
    return (s) => plain.run(...args.map((arg) => arg(s)))
  }

  const run = either()
  return at === tokens.length ? { source, run, uses } : fail()
}
