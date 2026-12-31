import { Reader, compact, isFields, type Fields } from '../../../wod_system/src/reader'
import type { AppState, Id, MinigameEntry, RollSheet, RunningMinigame } from '../model'

/**
 * What comes and goes at the table while a minigame is played: what has happened, and the rolls that are half written.
 * It is kept on this PC and not in the campaign, whose files say only how the game is.
 */
type Aside = Record<Id, Pick<RunningMinigame, 'nextId' | 'turn' | 'open' | 'log'> & Pick<RollSheet, 'dice'>>

export const asideOf = ({ live }: AppState): Aside =>
  Object.fromEntries(Object.entries(live.minigames).map(([id, { nextId, turn, open, log, sheet }]) => [id, { nextId, turn, open, log, dice: sheet.dice }]))

const readDice = (r: Reader): RollSheet['dice'] => {
  const dice = r.inside('dice')
  return Object.fromEntries(Object.keys(dice.data).map((field) => [field, dice.text(field) ?? '']))
}

export const readWho = (r: Reader): RollSheet['who'] => {
  const who = r.inside('who')
  return Object.fromEntries(Object.keys(who.data).map((roll) => [roll, who.texts(roll)]))
}

const readEntry = (r: Reader): MinigameEntry =>
  compact({
    id: r.text('id') ?? '', turn: r.number('turn') ?? 1, kind: r.oneOf('kind', ['turn', 'deed', 'change'] as const) ?? 'change', name: r.text('name'), place: r.text('place'),
    rolls: 'rolls' in r.data
      ? r.items('rolls').map((x) => compact({ name: x.text('name') ?? '', player: x.text('player'), value: x.number('value') ?? 0, auto: x.flag('auto') ? (true as const) : undefined }))
      : undefined,
    changes: r.items('changes').map((x) => ({ id: x.text('id') ?? '', before: x.number('before') ?? 0, after: x.number('after') ?? 0 })),
    says: 'says' in r.data ? r.texts('says') : undefined,
  })

/** The games with what was kept aside of them. That of a game that has gone on elsewhere since is of no use. */
export function withAside(state: AppState, kept: unknown): AppState {
  if (!isFields(kept as Fields)) return state
  const all = new Reader(kept as Fields)
  const minigames = Object.fromEntries(Object.entries(state.live.minigames).map(([id, running]) => {
    try {
      const r = all.inside(id)
      if (r.number('nextId') !== running.nextId || r.number('turn') !== running.turn) return [id, running]
      const open = r.items('open').map((o) => compact({ id: o.text('id') ?? '', deed: o.text('deed') ?? '', place: o.text('place'), who: readWho(o), dice: readDice(o) }))
      return [id, { ...running, open, log: r.items('log').map(readEntry), sheet: { ...running.sheet, dice: readDice(r) } }]
    } catch {
      // Written by another version. The game goes on without it.
      return [id, running]
    }
  }))
  return { ...state, live: { ...state.live, minigames } }
}
