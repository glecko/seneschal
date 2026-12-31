import type { Id, RunningMinigame } from '../model'
import { finder, type Effect, type Game, type Resource } from './definition'
import type { Formula, Scope } from './formula'

/** What came of one roll: the successes of everybody together, or the sum of the dice. */
export interface Rolled {
  total: number
  /** Only of the players: how many rolled, and how many got nothing. */
  rollers: number
  fails: number
}

export const NOT_ROLLED: Rolled = { total: 0, rollers: 0, fails: 0 }

/** A game while its rules are applied. The rules change it in place. */
export interface Board {
  turn: number
  values: Record<Id, number>
  rolls: Record<string, Rolled>
  /** Names that last until the rules are over. */
  lets: Record<string, number>
  /** What was asked for and was not there. */
  short: Record<Id, number>
  says: string[]
}

export const boardOf = (turn: number, values: Record<Id, number>, rolls: Record<string, Rolled> = {}): Board => ({ turn, values, rolls, lets: {}, short: {}, says: [] })

const NUMBER = new Intl.NumberFormat('es', { maximumFractionDigits: 1 })

/** Whether a resource is there, as things are now. */
export const isThere = (game: Game, board: Board, r: Resource): boolean => !r.if || evaluate(game, board, r.if, r.place) !== 0

/** The resources a name stands for now. Whoever calls one by its own name finds it even when it is not there. */
function present(game: Game, board: Board, name: string, place?: string): Id[] {
  const found = game.find(name, place)
  if (game.resource(name) || !found.some((id) => game.resource(id)!.if)) return found
  return found.filter((id) => isThere(game, board, game.resource(id)!))
}

/** What the names mean from a place. With `own`, a name that several resources share is the one being changed. */
function scopeOf(game: Game, board: Board, place?: string, own?: { name: string; id: Id }): Scope {
  const members = (name: string) => present(game, board, name, place).map((id) => board.values[id] ?? 0)
  return {
    members,
    value(name) {
      if (own?.name === name) return board.values[own.id] ?? 0
      const local = board.lets[name] ?? board.rolls[name]?.total
      if (local !== undefined) return local
      if (name === 'turn') return board.turn
      return members(name).reduce((a, b) => a + b, 0)
    },
    roll: (name, what) => board.rolls[name]?.[what] ?? 0,
    at: (name) => name === place,
    short: (name) => present(game, board, name, place).reduce((sum, id) => sum + (board.short[id] ?? 0), 0),
  }
}

export const evaluate = (game: Game, board: Board, formula: Formula, place?: string): number => formula.run(scopeOf(game, board, place))

/** Whether something can be done now, in a place. */
export const allows = (game: Game, board: Board, test: Formula | undefined, place?: string): boolean => !test || evaluate(game, board, test, place) !== 0

export const minimumOf = (game: Game, board: Board, r: Resource): number => (r.min ? evaluate(game, board, r.min, r.place) : 0)

export const maximumOf = (game: Game, board: Board, r: Resource): number =>
  r.steps ? r.steps.length - 1 : r.max ? evaluate(game, board, r.max, r.place) : Infinity

/** Without what a sum of fractions leaves over. */
const tidy = (n: number) => Math.round(n * 1e4) / 1e4

/** Leaves a resource at a value, within its limits. */
export function put(game: Game, board: Board, id: Id, value: number): void {
  const r = game.resource(id)
  if (!r) return
  const wanted = tidy(value)
  const min = minimumOf(game, board, r)
  if (wanted < min) board.short[id] = (board.short[id] ?? 0) + min - wanted
  board.values[id] = Math.max(min, Math.min(maximumOf(game, board, r), r.steps ? Math.round(wanted) : wanted))
}

/** Works out what depends on the rest, once the rest is settled. */
export function derive(game: Game, board: Board): void {
  const work = () => {
    for (const r of game.derived) board.values[r.id] = tidy(evaluate(game, board, r.is!, r.place))
  }
  work()
  let moved = false
  for (const r of game.raised) {
    const min = minimumOf(game, board, r)
    if ((board.values[r.id] ?? 0) >= min) continue
    board.values[r.id] = min
    moved = true
  }
  if (moved) work()
}

/** Shares out some hits by how many there are of each. What is left over when all of one kind are gone goes to the rest. */
function strike(game: Game, board: Board, hits: number, struck: { id: Id; many: number; each: number }[]): void {
  const fall = (id: Id, dead: number) => put(game, board, id, Math.max(0, (board.values[id] ?? 0) - Math.round(dead)))
  let left = Math.max(0, hits)
  let standing = struck.filter(({ many }) => many > 0)
  for (;;) {
    const all = standing.reduce((sum, { many }) => sum + many, 0)
    // Each of them gets the same share, whatever their kind.
    const share = all > 0 ? left / all : 0
    const gone = standing.filter(({ each }) => share >= each)
    if (gone.length === 0) {
      for (const { id, many, each } of standing) fall(id, (share * many) / each)
      return
    }
    for (const { id, many, each } of gone) {
      left -= each * many
      fall(id, many)
    }
    standing = standing.filter((s) => !gone.includes(s))
  }
}

function perform(game: Game, effect: Effect, board: Board, place: string | undefined): void {
  if (!allows(game, board, effect.if, place)) return
  for (const s of effect.do) {
    if (s.kind === 'let') board.lets[s.name] = evaluate(game, board, s.to, place)
    else if (s.kind === 'take') {
      let left = Math.max(0, evaluate(game, board, s.amount, place))
      for (const id of s.from.flatMap((name) => present(game, board, name, place))) {
        const taken = Math.min(left, board.values[id] ?? 0)
        put(game, board, id, (board.values[id] ?? 0) - taken)
        left -= taken
      }
    } else if (s.kind === 'strike') {
      strike(game, board, evaluate(game, board, s.amount, place), s.from.flatMap(({ name, part, each }) => {
        const taking = part ? Math.min(1, Math.max(0, evaluate(game, board, part, place))) : 1
        return present(game, board, name, place).map((id) => ({ id, many: taking * (board.values[id] ?? 0), each }))
      }))
    } else {
      for (const id of present(game, board, s.target, place)) {
        const to = s.to.run(scopeOf(game, board, place, { name: s.target, id }))
        const now = board.values[id] ?? 0
        put(game, board, id, s.sign === '+' ? now + to : s.sign === '-' ? now - to : s.sign === '*' ? now * to : s.sign === '/' ? (to ? now / to : now) : to)
      }
    }
  }
  if (effect.say) board.says.push(effect.say.map((part) => (typeof part === 'string' ? part : NUMBER.format(evaluate(game, board, part, place)))).join(''))
}

/** Applies some rules, one after another. `place` is where they were set off. */
export function apply(game: Game, effects: readonly Effect[], board: Board, place?: string): void {
  for (const effect of effects) for (const at of effect.places) perform(game, effect, board, at ?? place)
  derive(game, board)
}

// --- A game that is being played --------------------------------------------------------------------

const extended = new WeakMap<Game, WeakMap<object, Game>>()

/** The game with the resources that were invented while playing it. */
export function withInvented(game: Game, { invented }: Pick<RunningMinigame, 'invented'>): Game {
  if (Object.keys(invented).length === 0) return game
  let known = extended.get(game)
  if (!known) extended.set(game, (known = new WeakMap()))
  let found = known.get(invented)
  if (!found) {
    const resources = [
      ...game.resources,
      ...Object.entries(invented).filter(([id]) => !game.resource(id)).map(([id, { name, shown }]): Resource => ({
        id, base: id, name, groups: [], start: 0, show: 'number', levels: shown ? ['exact', 'hidden'] : ['hidden', 'exact'], words: [], hideZero: false, phrases: [],
      })),
    ]
    known.set(invented, (found = { ...game, resources, ...finder(resources) }))
  }
  return found
}

const worked = (game: Game, values: Record<Id, number>, turn = 1): Record<Id, number> => {
  derive(game, boardOf(turn, values))
  return values
}

export const startValues = (game: Game): Record<Id, number> => worked(game, Object.fromEntries(game.resources.map((r) => [r.id, r.start])))

/** What a game that is going to be played starts with. */
export const openingValues = (game: Game): Record<Id, number> => worked(game, Object.fromEntries(game.resources.map((r) => [r.id, r.opening ?? r.start])))

/** Those that the DM has to fill in before the first turn. */
export const blanksOf = (game: Game): Id[] => game.resources.filter((r) => r.setup === 'blank').map((r) => r.id)

/** What there is of everything. What was added to the file after the game began has its first value. */
export const valuesOf = (game: Game, { turn, values }: Pick<RunningMinigame, 'turn' | 'values'>): Record<Id, number> => worked(game, { ...startValues(game), ...values }, turn)

/** The end of a turn: the rules of the game, and then the changes that were improvised for every turn. */
export function passTurn(game: Game, board: Board, every: RunningMinigame['every']): void {
  apply(game, game.turn.do, board)
  for (const { resource, amount } of every) put(game, board, resource, (board.values[resource] ?? 0) + amount)
  derive(game, board)
}
