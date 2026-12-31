import type { Fields, Value } from '../../../wod_system/src/reader'
import { FieldError, isFields } from '../../../wod_system/src/reader'
import { passDays } from '../calendar'
import type { AppState, Id, Minigame, MinigameEntry, RollSheet, RunningMinigame } from '../model'
import { fold } from '../text'
import { withoutMinigame } from '../tv'
import { rollsOf, type Level } from './definition'
import { blanksOf, boardOf, derive, openingValues, put, type Board } from './engine'
import { placesFor, playing } from './playing'
import { gameOf, readGame } from './read'
import { diceOf, obstacle, poolsIn, rollField, settle, type Settled } from './rolls'
import { changesOf, fieldsIn, play, type Step } from './step'

/** A value of the file of a minigame, by the keys that lead to it. */
export interface Change {
  at: string[]
  value: Value
}

export type MinigameAction =
  | { type: 'minigame/start'; minigame: Id }
  | { type: 'minigame/end'; minigame: Id }
  /** What was not written in the fields of the turn is rolled by the app. With something impossible in them, nothing happens. */
  | { type: 'minigame/turn'; minigame: Id }
  /** An action or an event. If something has to be rolled for it, it waits until it is done. */
  | { type: 'minigame/deed'; minigame: Id; deed: string; place?: string }
  | { type: 'minigame/do' | 'minigame/drop'; minigame: Id; open: Id }
  /** What came out at the table. Without `open`, for the end of the turn. */
  | { type: 'minigame/roll'; minigame: Id; open?: Id; field: string; text: string }
  | { type: 'minigame/who'; minigame: Id; open?: Id; roll: string; players: Id[] }
  | { type: 'minigame/level'; minigame: Id; resource: Id; level: Level }
  /** Improvised: leaves a resource at a value, or changes it now, or changes it every turn from now on. */
  | { type: 'minigame/set'; minigame: Id; resource: Id; value: number }
  | { type: 'minigame/add' | 'minigame/every'; minigame: Id; resource: Id; amount: number; why?: string }
  | { type: 'minigame/stop'; minigame: Id; every: Id }
  | { type: 'minigame/invent'; minigame: Id; name: string; value: number; shown: boolean }
  | { type: 'minigame/forget'; minigame: Id; resource: Id }
  /** Changes some values of its file at once. */
  | { type: 'minigame/change'; minigame: Id; changes: Change[] }

const REMEMBERED = 30

const FRESH: RunningMinigame = { turn: 1, values: {}, levels: {}, every: [], invented: {}, sheet: { who: {}, dice: {} }, open: [], log: [], nextId: 1 }

/** The same fields with the one at a path changed. */
function withField(data: Fields, [key, ...rest]: string[], value: Value): Fields {
  if (key === undefined) return data
  const inside = data[key]
  return { ...data, [key]: rest.length === 0 ? value : withField(isFields(inside) ? inside : {}, rest, value) }
}

/** The path in the file of the value a resource starts with. */
export const startPath = (minigame: Minigame, resource: Id): string[] => {
  const { base, place } = gameOf(minigame).resource(resource)!
  const own = minigame.data['resources']
  const value = isFields(own) && isFields(own[base]) ? own[base]['value'] : undefined
  return ['resources', base, 'value', ...(isFields(value) && place ? [place] : [])]
}

/** A minigame with some values of its file changed, or nothing if it would not make sense. */
export function withChanges(minigame: Minigame, changes: readonly Change[]): Minigame | undefined {
  const data = changes.reduce((all, { at, value }) => withField(all, at, value), minigame.data)
  const title = typeof data['title'] === 'string' ? data['title'] : minigame.title
  try {
    readGame(minigame.id, title, data)
  } catch (error) {
    if (error instanceof FieldError) return undefined
    throw error
  }
  return { id: minigame.id, title, data }
}

/** Those that are not in the file already. */
export const pendingOf = (minigame: Minigame, changes: readonly Change[]): Change[] => changes.filter(({ at, value }) => {
  const own = at.reduce<Value | undefined>((inside, key) => (isFields(inside) ? inside[key] : undefined), minigame.data)
  return JSON.stringify(own) !== JSON.stringify(value)
})

export function changeMinigame(state: AppState, action: MinigameAction, d10: () => number): AppState {
  const { campaign, live } = state
  const id = action.minigame
  const minigame = campaign.minigames[id]
  if (!minigame) return state
  const running = live.minigames[id]
  const withRunning = (next: RunningMinigame): AppState => ({ ...state, live: { ...live, minigames: { ...live.minigames, [id]: next } } })

  if (action.type === 'minigame/start') {
    if (running) return state
    const game = gameOf(minigame)
    const blank = blanksOf(game)
    const next = withRunning({ ...FRESH, values: openingValues(game), ...(blank.length > 0 && { blank }) })
    // The players see it at once, as with a fight.
    return { ...next, live: { ...next.live, tv: { image: live.tv.image, blank: false, minigame: { id, image: null } } } }
  }
  if (action.type === 'minigame/change') {
    const changed = withChanges(minigame, action.changes)
    return changed ? { ...state, campaign: { ...campaign, minigames: { ...campaign.minigames, [id]: changed } } } : state
  }

  const p = playing(minigame, running)
  if (!p || !running) return state
  const { game, values } = p
  const from = { ...running, values }

  /** Whatever gets a value does not have to be filled in any more. */
  const filled = (ids: Id[]): Partial<RunningMinigame> => (running.blank ? { blank: running.blank.filter((b) => !ids.includes(b)) } : {})

  /** Writes down what a board has become. */
  const record = (board: Board, entry: Omit<MinigameEntry, 'id' | 'turn' | 'changes' | 'says'>, patch: Partial<RunningMinigame> = {}, told: Settled['told'] = []): AppState => {
    const changes = changesOf(game, values, board.values)
    const done: MinigameEntry = {
      id: `m${running.nextId}`, turn: running.turn, ...entry, ...(told.length > 0 && { rolls: told }), changes, ...(board.says.length > 0 && { says: board.says }),
    }
    return withRunning({ ...running, ...filled(changes.map((c) => c.id)), values: board.values, nextId: running.nextId + 1, log: [...running.log, done].slice(-REMEMBERED), ...patch })
  }
  /** Does a step with what is written in a sheet, and writes it down. */
  const done = (step: Step | undefined, sheet: RollSheet, patch?: Partial<RunningMinigame>): AppState => {
    const pools = poolsIn(state)
    if (obstacle(fieldsIn(game, from, step, sheet, pools), sheet)) return state
    const roll = rollField(diceOf(d10))
    const { board, told } = play(game, from, step, sheet, pools, (fields) => settle(fields, sheet, roll))
    const entry = step ? { kind: 'deed' as const, name: step.deed.name, ...(step.place !== undefined && { place: step.place }) } : { kind: 'turn' as const }
    return record(board, entry, patch, told)
  }
  const withSheet = (open: Id | undefined, change: (sheet: RollSheet) => Partial<RollSheet>): AppState =>
    open === undefined
      ? withRunning({ ...running, sheet: { ...running.sheet, ...change(running.sheet) } })
      : withRunning({ ...running, open: running.open.map((o) => (o.id === open ? { ...o, ...change(o) } : o)) })
  const named = ({ why }: { why?: string }) => (why?.trim() ? { name: why.trim() } : {})

  switch (action.type) {
    case 'minigame/end': {
      const { [id]: _, ...minigames } = live.minigames
      return { ...state, live: { ...live, minigames, tv: withoutMinigame(live.tv, id) } }
    }
    case 'minigame/turn': {
      // Those who took part are likely to do it again.
      const next = done(undefined, running.sheet, { turn: running.turn + 1, sheet: { who: running.sheet.who, dice: {} } })
      const { name, days } = game.turn
      if (next === state || !days) return next
      return { ...next, live: { ...next.live, calendar: passDays(live.calendar, days, `${game.title}, ${name.toLowerCase()} ${running.turn}`) } }
    }
    case 'minigame/deed': {
      const deed = game.deeds.find((d) => d.id === action.deed)
      if (!deed || !placesFor(p, deed).includes(action.place)) return state
      const place = action.place === undefined ? {} : { place: action.place }
      if (rollsOf(deed).length === 0) return done({ deed, ...place }, { who: {}, dice: {} })
      return withRunning({ ...running, open: [...running.open, { id: `o${running.nextId}`, deed: deed.id, ...place, who: {}, dice: {} }], nextId: running.nextId + 1 })
    }
    case 'minigame/do': {
      const open = running.open.find((o) => o.id === action.open)
      const deed = game.deeds.find((d) => d.id === open?.deed)
      return open && deed ? done({ deed, place: open.place }, open, { open: running.open.filter((o) => o !== open) }) : state
    }
    case 'minigame/drop':
      return withRunning({ ...running, open: running.open.filter((o) => o.id !== action.open) })
    case 'minigame/roll':
      return withSheet(action.open, ({ dice }) => ({ dice: { ...dice, [action.field]: action.text } }))
    case 'minigame/who':
      return withSheet(action.open, ({ who }) => ({ who: { ...who, [action.roll]: action.players } }))
    case 'minigame/level':
      return withRunning({ ...running, levels: { ...running.levels, [action.resource]: action.level } })
    case 'minigame/set':
    case 'minigame/add': {
      if (!game.resource(action.resource) || game.resource(action.resource)!.is) return state
      const board = boardOf(running.turn, { ...values })
      put(game, board, action.resource, action.type === 'minigame/set' ? action.value : (values[action.resource] ?? 0) + action.amount)
      derive(game, board)
      // Leaving it at 0 on purpose is also filling it in.
      if (board.values[action.resource] === values[action.resource]) return running.blank?.includes(action.resource) ? withRunning({ ...running, ...filled([action.resource]) }) : state
      return record(board, { kind: 'change', ...(action.type === 'minigame/add' && named(action)) })
    }
    case 'minigame/every': {
      const { resource, amount } = action
      if (!game.resource(resource) || game.resource(resource)!.is || amount === 0) return state
      const { name } = named(action)
      return withRunning({ ...running, every: [...running.every, { id: `v${running.nextId}`, resource, amount, ...(name && { why: name }) }], nextId: running.nextId + 1 })
    }
    case 'minigame/stop':
      return withRunning({ ...running, every: running.every.filter((e) => e.id !== action.every) })
    case 'minigame/invent': {
      const name = action.name.trim()
      if (name === '' || game.resources.some((r) => fold(r.name) === fold(name) && r.place === undefined)) return state
      const resource = `new-${running.nextId}`
      return withRunning({
        ...running, invented: { ...running.invented, [resource]: { name, shown: action.shown } }, values: { ...values, [resource]: Math.max(0, action.value) }, nextId: running.nextId + 1,
      })
    }
    case 'minigame/forget': {
      const { resource } = action
      if (!running.invented[resource]) return state
      const { [resource]: _, ...invented } = running.invented
      const { [resource]: __, ...left } = running.values
      return withRunning({ ...running, invented, values: left, every: running.every.filter((e) => e.resource !== resource) })
    }
  }
}
