import { gameOf } from '../../core/minigames/read'
import { withInvented } from '../../core/minigames/engine'
import { diceOf } from '../../core/minigames/rolls'
import { simulate, type Forecast } from '../../core/minigames/simulate'
import type { Pool } from '../../../wod_system/src/dice'
import { d10, seeded } from '../../../wod_system/src/rolls'
import type { Minigame, RunningMinigame } from '../../core/model'

/** The rules go as they are written, because what they become cannot be sent. */
export interface ToSimulate {
  minigame: Minigame
  from: Pick<RunningMinigame, 'turn' | 'values' | 'every' | 'invented'>
  /** Who can roll each check. */
  pools: [check: string, pools: Pool[]][]
}

/** Enough for the chances to be right to within some three points. */
const GAMES = 1000

onmessage = ({ data: { minigame, from, pools } }: MessageEvent<ToSimulate>) => {
  // Always the same dice, so that a change in the figures comes from a change in the game.
  const random = seeded(1)
  const known = new Map(pools)
  postMessage(simulate(withInvented(gameOf(minigame), from), from, (check) => known.get(check) ?? [], diceOf(() => d10(random)), GAMES) satisfies Forecast)
}
