import { Reader, isFields, type Fields, type Value } from '../../../wod_system/src/reader'
import type { Id, Minigame } from '../model'
import { checkNames, wrong } from './check'
import { LEVELS, finder, type Adjust, type Deed, type Effect, type Game, type Level, type Pair, type Plan, type Resource, type Roll, type Statement } from './definition'
import { FUNCTIONS, FormulaError, compile, type Formula } from './formula'

const NAME = /^[\p{L}_][\p{L}\d_]*$/u
const RESERVED = ['and', 'or', 'not', 'turn', 'let', ...FUNCTIONS]

/** A misspelt word would go unnoticed and spoil the game, so it is an error. */
function only(data: Fields, where: string, keys: readonly string[]): void {
  const strange = Object.keys(data).find((key) => !keys.includes(key))
  if (strange) wrong(where ? `${where}.${strange}` : strange)
}

function formula(value: Value | undefined, where: string): Formula {
  if (typeof value === 'number' || typeof value === 'boolean') return { source: String(value), run: () => Number(value), uses: [] }
  if (typeof value !== 'string') return wrong(where)
  try {
    return compile(value)
  } catch (error) {
    if (error instanceof FormulaError) return wrong(`${where}: ${value}`)
    throw error
  }
}
const maybe = (data: Fields, key: string, where: string): Formula | undefined => (data[key] === undefined ? undefined : formula(data[key], `${where}.${key}`))

const listOf = (value: Value | undefined): Value[] => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value])
const inside = (value: Value | undefined, where: string): Fields => (value === null || value === undefined ? {} : isFields(value) ? value : wrong(where))

const RESOURCE = [
  'name', 'icon', 'place', 'group', 'value', 'is', 'if', 'start', 'min', 'max', 'steps', 'show', 'unit', 'levels', 'feel', 'words', 'empty', 'endless', 'uses', 'zero', 'setup', 'row', 'as', 'phrases',
]

function readResources(data: Fields, places: Game['places']): Resource[] {
  return Object.keys(data).flatMap((base): Resource[] => {
    const where = `resources.${base}`
    if (!NAME.test(base) || RESERVED.includes(base)) wrong(where)
    const own = inside(data[base], where)
    only(own, where, RESOURCE)
    const r = new Reader(own, where)
    const is = maybe(own, 'is', where)
    // What is worked out can be in several places at once.
    const named = r.texts('place')
    if (named.some((name) => !places.some((p) => p.id === name)) || (named.length > 1 && !is)) wrong(`${where}.place`)
    if (is && 'value' in own) wrong(`${where}.value`)
    const place = named[0]
    // Nothing is told to the players unless the file says so.
    const readLevels = (from: Reader, key: string): Level[] => {
      const levels = from.texts(key).map((level) => LEVELS.find((l) => l === level) ?? wrong(`${where}.levels`))
      return levels.length > 0 ? levels : ['hidden']
    }
    const byPlace = isFields(own['levels']) ? r.inside('levels') : undefined
    const levelsIn = (at: string | undefined) => (byPlace ? readLevels(byPlace, at ?? '') : readLevels(r, 'levels'))
    const strange = Object.keys(byPlace?.data ?? {}).find((at) => !isFields(own['value']) || !(at in own['value']))
    if (strange) wrong(`${where}.levels.${strange}`)
    const levels = byPlace ? Object.keys(byPlace.data).flatMap(levelsIn) : levelsIn(place)
    const steps = 'steps' in own ? r.texts('steps') : undefined
    const feel = r.list('feel')
    if (feel.length !== 0 && feel.length !== 2) wrong(`${where}.feel`)
    const words = r.texts('words')
    if (levels.includes('feel') && (feel.length === 0 || words.length === 0)) wrong(`${where}.${feel.length === 0 ? 'feel' : 'words'}`)
    const max = maybe(own, 'max', where)
    const show = r.oneOf('show', ['number', 'turns', 'percent'] as const) ?? 'number'
    const setup = r.oneOf('setup', ['filled', 'blank'] as const)
    const shared = {
      base, opening: r.number('start') ?? (setup === 'blank' ? 0 : undefined), name: r.text('name') ?? base, icon: r.text('icon'), groups: r.texts('group'), min: maybe(own, 'min', where), max, steps, show, is, if: maybe(own, 'if', where), uses: maybe(own, 'uses', where),
      unit: r.text('unit') ?? (show === 'percent' && !max ? '%' : undefined),
      feel: feel.length === 2 ? ([formula(feel[0], `${where}.feel`), formula(feel[1], `${where}.feel`)] as [Formula, Formula]) : undefined,
      words, empty: r.text('empty'), endless: r.text('endless'), hideZero: r.oneOf('zero', ['hide', 'show'] as const) === 'hide',
      setup, row: r.text('row'), as: r.text('as'),
      phrases: Object.entries(r.fields('phrases')).map(([title, texts]) => ({ title, texts: listOf(texts).map(String) })),
    }
    if (named.length > 1) return named.map((at) => ({ ...shared, id: `${at}.${base}`, place: at, levels, start: 0 }))
    if (!isFields(own['value'])) return [{ ...shared, id: base, place, levels, start: r.number('value') ?? 0 }]
    if (place) wrong(`${where}.place`)
    return Object.entries(r.numbers('value')).map(([where_, start]) => {
      if (!places.some((p) => p.id === where_)) wrong(`${where}.value.${where_}`)
      return { ...shared, id: `${where_}.${base}`, place: where_, levels: levelsIn(where_), start }
    })
  })
}

const ROLL = ['name', 'dice', 'difficulty', 'total', 'players', 'who', 'amount']

function readRolls(data: Fields, where: string): Roll[] {
  return Object.keys(data).map((id): Roll => {
    const here = `${where}.${id}`
    if (!NAME.test(id) || RESERVED.includes(id)) wrong(here)
    const own = inside(data[id], here)
    only(own, here, ROLL)
    const r = new Reader(own, here)
    const everyone = r.oneOf('who', ['all', 'some'] as const) === 'all'
    const base = { id, name: r.text('name') ?? '', everyone }
    const check = r.text('players')
    if (check !== undefined) return { ...base, kind: 'players', check }
    if (own['amount'] !== undefined) return { ...base, name: base.name || id, kind: own['amount'] === true ? 'amount' : wrong(`${here}.amount`) }
    const total = r.text('total')
    if (total !== undefined) {
      const count = Number(/^([1-9]\d?)D10$/i.exec(total)?.[1])
      return { ...base, name: base.name || id, kind: 'total', count: count || wrong(`${here}.total`) }
    }
    return { ...base, name: base.name || id, kind: 'dice', dice: formula(own['dice'], `${here}.dice`), difficulty: formula(own['difficulty'], `${here}.difficulty`) }
  })
}

const SET = /^([\p{L}_][\p{L}\d_]*(?:\.[\p{L}_][\p{L}\d_]*)?)\s*([-+*/]?)=(?!=)\s*(.+)$/u
const LET = /^let\s+([\p{L}_][\p{L}\d_]*)\s*=(?!=)\s*(.+)$/u
const FROM = /^(take|strike)\((.+)\)$/u
/** Which part of them is struck, if not all, and how many hits it takes to be rid of one: `caballeros * armados / 5`. */
const STRUCK = /^([^\s*/]+)(?:\s*\*\s*([^\s*/]+))?(?:\s*\/\s*(\d+(?:\.\d+)?))?$/u

function readStatement(value: Value, where: string): Statement {
  if (typeof value !== 'string') return wrong(where)
  const text = value.trim()
  const local = LET.exec(text)
  if (local) return { kind: 'let', name: RESERVED.includes(local[1]!) ? wrong(`${where}: ${text}`) : local[1]!, to: formula(local[2], where) }
  const taken = FROM.exec(text)
  if (taken) {
    // The first comma that is not inside parentheses ends the amount.
    let depth = 0
    const inner = taken[2]!
    const end = [...inner].findIndex((c) => ((depth += c === '(' ? 1 : c === ')' ? -1 : 0), c === ',' && depth === 0))
    const from = end < 0 ? [] : inner.slice(end + 1).split(',').map((name) => name.trim())
    if (from.length === 0) wrong(`${where}: ${text}`)
    const amount = formula(inner.slice(0, end), where)
    if (taken[1] === 'take') return { kind: 'take', amount, from }
    return {
      kind: 'strike', amount,
      from: from.map((one) => {
        const [, name, part, each = '1'] = STRUCK.exec(one) ?? wrong(`${where}: ${text}`)
        return { name: name!, ...(part !== undefined && { part: formula(part, where) }), each: Number(each) || wrong(`${where}: ${text}`) }
      }),
    }
  }
  const set = SET.exec(text)
  if (!set) return wrong(`${where}: ${text}`)
  return { kind: 'set', target: set[1]!, sign: (set[2] || '=') as '=', to: formula(set[3], where) }
}

function readEffects(value: Value | undefined, where: string, places: Game['places']): Effect[] {
  return listOf(value).map((item, i): Effect => {
    const here = `${where}[${i + 1}]`
    if (!isFields(item)) return { places: [undefined], do: [readStatement(item, here)] }
    only(item, here, ['if', 'in', 'do', 'say'])
    const named = listOf(item['in']).map(String)
    const strange = named.find((name) => !places.some((p) => p.id === name))
    if (strange) wrong(`${here}.in`)
    const say = item['say'] === undefined ? undefined : String(item['say']).split(/\{([^}]*)\}/).map((part, n) => (n % 2 === 0 ? part : formula(part, `${here}.say`)))
    return { if: maybe(item, 'if', here), places: named.length > 0 ? named : [undefined], do: listOf(item['do']).map((s) => readStatement(s, `${here}.do`)), say }
  })
}

const DEED = ['name', 'section', 'text', 'effect', 'side', 'if', 'in', 'first', 'rolls', 'do']

const readDeeds = (data: Fields, where: string, places: Game['places'], event: boolean): Deed[] =>
  Object.keys(data).map((id): Deed => {
    const here = `${where}.${id}`
    const own = inside(data[id], here)
    only(own, here, DEED)
    const r = new Reader(own, here)
    const named = r.texts('in')
    if (named.some((name) => !places.some((p) => p.id === name))) wrong(`${here}.in`)
    const rolls = readRolls(r.fields('rolls'), `${here}.rolls`)
    const before = own['first'] === undefined ? undefined : inside(own['first'], `${here}.first`)
    if (before) only(before, `${here}.first`, ['rolls', 'do'])
    // What is decided cannot wait for what is rolled.
    const late = before && rolls.find((roll) => roll.kind === 'amount')
    if (late) wrong(`${here}.rolls.${late.id}.amount`)
    return {
      id, name: r.text('name') ?? id, sections: r.texts('section'), text: r.text('text'), effect: r.text('effect'), side: event ? 'event' : (r.oneOf('side', ['players', 'enemy'] as const) ?? 'players'),
      if: maybe(own, 'if', here), places: named,
      ...(before && { first: { rolls: readRolls(inside(before['rolls'], `${here}.first.rolls`), `${here}.first.rolls`), do: readEffects(before['do'], `${here}.first.do`, places) } }), rolls, do: readEffects(own['do'], `${here}.do`, places),
    }
  })

/** A slider that shares out several resources between two places. */
function readSplit(id: string, data: Fields, where: string, { places, find, resource }: Pick<Game, 'places' | 'find' | 'resource'>): Adjust {
  only(data, where, ['name', 'split', 'in'])
  const r = new Reader(data, where)
  const [from, to, ...more] = r.texts('in').map((name) => (places.some((p) => p.id === name) ? name : wrong(`${where}.in`)))
  if (from === undefined || to === undefined || from === to || more.length > 0) return wrong(`${where}.in`)
  const pairs = r.texts('split').flatMap((name) => {
    const here = find(name, from).map((found) => resource(found)!).filter((x) => x.place === from && !x.is && !x.steps)
    if (here.length === 0) wrong(`${where}.split: ${name}`)
    return here.map(({ id: own, base }): Pair => [own, resource(`${to}.${base}`)?.id ?? wrong(`${where}.split: ${name}`)])
  })
  return pairs.length > 0 ? { kind: 'split', id, name: r.text('name') ?? id, pairs } : wrong(`${where}.split`)
}

function readPlan(data: Fields, last: number | undefined, deeds: Deed[], rolls: Roll[], game: Pick<Game, 'places' | 'find' | 'resource'>): Plan {
  only(data, 'simulate', ['turns', 'stop', 'actions', 'who', 'results', 'adjust', 'chart'])
  const r = new Reader(data, 'simulate')
  const { find } = game
  const known = (id: string, where: string): Id => (find(id).length === 1 ? find(id)[0]! : wrong(where))
  return {
    turns: r.number('turns') ?? last ?? 30,
    stop: maybe(data, 'stop', 'simulate'),
    deeds: Object.keys(r.fields('actions')).map((id) => {
      const here = `simulate.actions.${id}`
      const deed = deeds.find((d) => d.id === id && d.side !== 'event') ?? wrong(here)
      const own = inside(r.fields('actions')[id], here)
      only(own, here, ['every', 'from', 'in', 'who'])
      const a = new Reader(own, here)
      const where = own['in']
      const places = isFields(where) ? Object.keys(where).map((place) => ({ place, if: formula(where[place], `${here}.in.${place}`) })) : [{ place: a.text('in') ?? deed.places[0] }]
      if (places.some(({ place }) => place && !deed.places.includes(place))) wrong(`${here}.in`)
      return { deed: id, places, every: a.number('every') ?? 1, from: a.number('from') ?? 1, who: a.number('who') ?? 1 }
    }),
    who: Object.fromEntries(Object.entries(r.numbers('who')).map(([id, n]) => (rolls.some((x) => x.id === id) ? [id, n] : wrong(`simulate.who.${id}`)))),
    results: r.items('results').map(({ data: own }, i) => {
      const here = `simulate.results[${i + 1}]`
      only(own, here, ['name', 'if', 'ever', 'value'])
      if (own['value'] !== undefined) {
        if (own['ever'] !== undefined) wrong(`${here}.ever`)
        return { name: String(own['name'] ?? ''), if: maybe(own, 'if', here), ever: false, value: formula(own['value'], `${here}.value`) }
      }
      return { name: String(own['name'] ?? ''), if: formula(own['ever'] ?? own['if'], here), ever: own['ever'] !== undefined }
    }),
    adjust: Object.entries(r.fields('adjust')).map(([id, range]): Adjust => {
      if (isFields(range)) return readSplit(id, range, `simulate.adjust.${id}`, game)
      const [min, max] = listOf(range)
      return typeof min === 'number' && typeof max === 'number' && min < max ? { kind: 'value', id: known(id, `simulate.adjust.${id}`), min, max } : wrong(`simulate.adjust.${id}`)
    }),
    chart: r.text('chart') === undefined ? undefined : known(r.text('chart')!, 'simulate.chart'),
  }
}

/** Understands the file of a minigame. Complains about the field that makes no sense. */
export function readGame(id: Id, title: string, data: Fields): Game {
  only(data, '', ['id', 'title', 'image', 'sides', 'turn', 'places', 'resources', 'actions', 'events', 'simulate'])
  const r = new Reader(data)
  const turnData = r.fields('turn')
  only(turnData, 'turn', ['name', 'last', 'days', 'end', 'heading', 'rolls', 'do', 'remind'])
  const t = r.inside('turn')
  only(r.fields('sides'), 'sides', ['players', 'enemy'])
  const sides = r.inside('sides')
  const places = Object.entries(r.fields('places')).map(([place, name]) => (NAME.test(place) ? { id: place, name: String(name ?? place) } : wrong(`places.${place}`)))
  const resources = readResources(r.fields('resources'), places)
  const deeds = [...readDeeds(r.fields('actions'), 'actions', places, false), ...readDeeds(r.fields('events'), 'events', places, true)]
  const repeated = deeds.find((d, i) => deeds.findIndex((other) => other.id === d.id) !== i)
  if (repeated) wrong(`events.${repeated.id}`)
  const found = finder(resources)
  const remind = readEffects(turnData['remind'], 'turn.remind', places)
  if (remind.some((e) => e.do.length > 0)) wrong('turn.remind')
  const turnRolls = readRolls(t.fields('rolls'), 'turn.rolls')
  const asked = turnRolls.find((roll) => roll.kind === 'amount')
  if (asked) wrong(`turn.rolls.${asked.id}.amount`)
  const days = t.number('days')
  if (days !== undefined && !(Number.isSafeInteger(days) && days > 0)) wrong('turn.days')
  const turn = {
    name: t.text('name') ?? 'Turno', last: t.number('last'), days, end: t.text('end'), heading: t.text('heading'),
    rolls: turnRolls, do: readEffects(turnData['do'], 'turn.do', places), remind,
  }
  const game: Game = {
    id, title, image: r.text('image'), sides: { players: sides.text('players'), enemy: sides.text('enemy') }, turn, places, resources, deeds, ...found, plan: readPlan(r.fields('simulate'), turn.last, deeds, turn.rolls, { places, ...found }),
  }
  checkNames(game)
  return game
}

const read = new WeakMap<Minigame, Game>()

/** The minigame of a file that is already known to make sense. */
export function gameOf(minigame: Minigame): Game {
  let game = read.get(minigame)
  if (!game) read.set(minigame, (game = readGame(minigame.id, minigame.title, minigame.data)))
  return game
}
