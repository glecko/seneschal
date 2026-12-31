import type { Id } from '../model'
import type { Formula } from './formula'

/** What a minigame is once its file has been understood. `README.md`, beside this, says how to write one. */

/** How much of a resource the players see: nothing, that nobody has counted it, a word in a colour, a rough figure or the figure. */
export const LEVELS = ['hidden', 'unknown', 'feel', 'range', 'exact'] as const
export type Level = (typeof LEVELS)[number]

export interface Resource {
  id: Id
  /** Shared by the same resource in several places. Otherwise the id itself. */
  base: string
  name: string
  icon?: string
  place?: string
  groups: string[]
  start: number
  /** What it really starts at when it is played, if `start` is only for the simulation. */
  opening?: number
  /** For what is worked out from the rest, so that nobody can change it. While some rules are applied it stays as it was before them. */
  is?: Formula
  /** Only while it is true is it there. Otherwise nobody sees it and its groups leave it out, but it keeps its value. */
  if?: Formula
  /** Its limits, 0 and none unless they say otherwise. When the minimum rises, it goes up with it. */
  min?: Formula
  max?: Formula
  /** The names of its values, from 0 on, for something that is in a state rather than counted. */
  steps?: string[]
  /** What goes after its figure. */
  unit?: string
  /** A `percent` is of its maximum or, without one, the value itself. */
  show: 'number' | 'turns' | 'percent'
  /** Those that make sense for it. The first is where it starts. */
  levels: Level[]
  /** Where the colour is the worst and the best. */
  feel?: [Formula, Formula]
  words: string[]
  /** Said in red to the players at zero, whatever the level. */
  empty?: string
  /** Said to the players when it is counted in turns and nothing uses it up. */
  endless?: string
  /** What a turn would use up of it otherwise, to say too how long it would last. */
  uses?: Formula
  /** Not worth telling the players at zero. */
  hideZero: boolean
  /** Settled once, before the first turn. A `blank` one starts at 0 for the DM to fill in, and its value is only for the simulation. */
  setup?: 'filled' | 'blank'
  /** Those with the same row go together in it, each with its own label. */
  row?: string
  as?: string
  /** What can be seen as it grows, each list shared out from nothing to its maximum. Only for the DM. */
  phrases: { title: string; texts: string[] }[]
}

export interface Roll {
  id: string
  name: string
  /** An `amount` is not rolled: the DM decides it, and nothing happens until it is written. */
  kind: 'dice' | 'total' | 'players' | 'amount'
  /** Of `dice`: how many and at what difficulty. They count net successes. */
  dice?: Formula
  difficulty?: Formula
  /** Of `total`: how many D10 are added up. */
  count?: number
  /** Of `players`: such as "Astucia + Senescal D7". */
  check?: string
  /** Everybody rolls unless they are taken away. */
  everyone: boolean
}

export type Statement =
  | { kind: 'set'; target: string; sign: '=' | '+' | '-' | '*' | '/'; to: Formula }
  | { kind: 'let'; name: string; to: Formula }
  | { kind: 'take'; amount: Formula; from: string[] }
  /** Shared out by how many there are of each, or by the part of them that is there to be struck. `each` is how much it takes to be rid of one. */
  | { kind: 'strike'; amount: Formula; from: { name: string; part?: Formula; each: number }[] }

export interface Effect {
  if?: Formula
  /** Where it happens. With several, once in each. */
  places: (string | undefined)[]
  do: Statement[]
  /** Words with formulas between braces. */
  say?: (string | Formula)[]
}

/** Something that the DM sets off: an action of one side, or an event. */
export interface Deed {
  id: string
  name: string
  side: 'players' | 'enemy' | 'event'
  /** The headings it goes under among those of its side, such as when it can be done. */
  sections: string[]
  /** What it is. That of an event can be read aloud. */
  text?: string
  /** What comes of it that the rules do not do by themselves. */
  effect?: string
  if?: Formula
  /** Where it can be. With several, one is chosen. */
  places: string[]
  /** What happens before the rest is rolled, so that the rest can depend on it. */
  first?: Phase
  rolls: Roll[]
  do: Effect[]
}

/** Something that is rolled and what comes of it. */
export type Phase = Pick<Deed, 'rolls' | 'do'>

export const phasesOf = (deed: Deed): Phase[] => (deed.first ? [deed.first, deed] : [deed])
export const rollsOf = (deed: Deed): Roll[] => phasesOf(deed).flatMap((phase) => phase.rolls)

/** What is worth trying: a value between two ends, or how much of several resources is in the second of two places instead of the first. */
export type Adjust = { kind: 'value'; id: Id; min: number; max: number } | { kind: 'split'; id: string; name: string; pairs: Pair[] }
/** The same resource in two places. */
export type Pair = readonly [from: Id, to: Id]

export interface Plan {
  turns: number
  stop?: Formula
  /** How often each action happens, from which turn on, and how many players take part. It goes to the first place where it can be done and that is `if` true. */
  deeds: { deed: string; places: { place?: string; if?: Formula }[]; every: number; from: number; who: number }[]
  /** How many players take part in each roll of the turn. */
  who: Record<string, number>
  /** How often something is true, at the end or `ever`. With a `value`, what it usually is at the end of the games where `if` is true. */
  results: { name: string; if?: Formula; ever: boolean; value?: Formula }[]
  adjust: Adjust[]
  chart?: Id
}

export interface Game {
  id: Id
  title: string
  image?: Id
  /** What each side is called, if it has a name of its own. */
  sides: { players?: string; enemy?: string }
  turn: {
    name: string
    last?: number
    /** How many days of the campaign's calendar each one takes. */
    days?: number
    end?: string
    /** Over what changes from turn to turn, when it is apart from what is settled before. */
    heading?: string
    rolls: Roll[]
    do: Effect[]
    /** What the DM should bear in mind while the turn lasts. It changes nothing. */
    remind: Effect[]
  }
  places: { id: string; name: string }[]
  resources: Resource[]
  deeds: Deed[]
  plan: Plan
  /** The resources a name stands for, seen from a place. */
  find(name: string, place?: string): Id[]
  resource(id: Id): Resource | undefined
  /** Those that are worked out from the rest. */
  derived: Resource[]
  /** Those whose minimum depends on the rest. */
  raised: Resource[]
}

/** The search of names among some resources, which remembers what it found. */
export function finder(resources: readonly Resource[]): Pick<Game, 'find' | 'resource' | 'derived' | 'raised'> {
  const byId = new Map(resources.map((r) => [r.id, r]))
  const known = new Map<string, Id[]>()
  return {
    resource: (id) => byId.get(id),
    derived: resources.filter((r) => r.is),
    raised: resources.filter((r) => r.min && r.min.uses.length > 0),
    find(name, place) {
      const key = `${place ?? ''}|${name}`
      let found = known.get(key)
      if (!found) {
        const all = byId.has(name) ? [byId.get(name)!] : resources.filter((r) => r.base === name || r.groups.includes(name))
        const here = place === undefined ? [] : all.filter((r) => r.place === place)
        found = (here.length > 0 ? here : all).map((r) => r.id)
        known.set(key, found)
      }
      return found
    },
  }
}
