import type { Id } from '../model'
import { LEVELS, rollsOf, type Deed, type Level, type Resource } from './definition'
import { apply, boardOf, maximumOf } from './engine'
import { placesFor, type Playing } from './playing'
import { isKnown, type Pools } from './rolls'
import { changesOf, foretell } from './step'

/** What only the DM sees of a minigame. None of it may reach the TV, which has `onTv.ts`. */

/** Every level that a resource can be shown at, from the least. */
export const levelsOf = (r: Resource): Level[] => LEVELS.filter((level) => r.levels.includes(level))

/** What can be seen of something as it grows: the last of each list that it has reached. */
export function phrasesOf({ game, running, values }: Playing, r: Resource): { title: string; text: string }[] {
  const part = (values[r.id] ?? 0) / maximumOf(game, boardOf(running.turn, values), r)
  return r.phrases.flatMap(({ title, texts }) => {
    const text = texts[Math.floor(part * texts.length + 1e-9) - 1]
    return text ? [{ title, text }] : []
  })
}

export interface Outlook {
  values: Record<Id, number>
  /** Some of what has to be rolled is not known yet, so it counts as what is to be expected. */
  about: boolean
  /** What will happen, once everything is known. */
  says: string[]
}

/** How everything will be when the turn ends, with what has been rolled so far. */
export function outlookOf({ game, running, values }: Playing, pools: Pools): Outlook {
  const from = { ...running, values }
  const { board, fields } = foretell(game, from, undefined, running.sheet, pools)
  const about = fields.some((f) => !isKnown(f, running.sheet))
  return { values: board.values, about, says: about ? [] : board.says }
}

/** What the DM should bear in mind as things are now. */
export function remindersOf({ game, running, values }: Playing): string[] {
  const board = boardOf(running.turn, { ...values })
  apply(game, game.turn.remind, board)
  return board.says
}

export interface DeedEffect {
  changes: { resource: Resource; before: number; after: number }[]
  /** Something has to be rolled first, so it is what is to be expected. */
  about: boolean
}

/** What something would do if it happened now. An action with rolls depends too much on them to say. */
export function effectOf(p: Playing, deed: Deed, pools: Pools): DeedEffect {
  const { game, running, values } = p
  const about = rollsOf(deed).length > 0
  if (about && deed.side !== 'event') return { changes: [], about }
  const from = { ...running, values }
  const step = { deed, place: placesFor(p, deed)[0] ?? deed.places[0] }
  const { board } = foretell(game, from, step, { who: {}, dice: {} }, pools)
  return { about, changes: changesOf(game, values, board.values).map(({ id, ...change }) => ({ resource: game.resource(id)!, ...change })) }
}

/** Resources one after another, but with those of the same row together. */
export function inRows(resources: readonly Resource[]): { row?: string; items: Resource[] }[] {
  const rows: { row?: string; items: Resource[] }[] = []
  for (const r of resources) {
    const known = r.row === undefined ? undefined : rows.find(({ row }) => row === r.row)
    if (known) known.items.push(r)
    else rows.push({ ...(r.row !== undefined && { row: r.row }), items: [r] })
  }
  return rows
}
