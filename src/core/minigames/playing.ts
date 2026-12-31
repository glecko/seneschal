import type { Id, Minigame, RunningMinigame } from '../model'
import type { Deed, Game } from './definition'
import { allows, boardOf, valuesOf, withInvented } from './engine'
import { gameOf } from './read'

/** A minigame with everything that its screens need to know about it. */
export interface Playing {
  id: Id
  game: Game
  running: RunningMinigame
  values: Record<Id, number>
}

export function playing(minigame: Minigame | undefined, running: RunningMinigame | undefined): Playing | undefined {
  if (!minigame || !running) return undefined
  const game = withInvented(gameOf(minigame), running)
  return { id: minigame.id, game, running, values: valuesOf(game, running) }
}

/** Where something can be done now. Without places, once and nowhere in particular. */
export const placesFor = ({ game, running, values }: Playing, deed: Deed): (string | undefined)[] => {
  const board = boardOf(running.turn, values)
  return (deed.places.length > 0 ? deed.places : [undefined]).filter((place) => allows(game, board, deed.if, place))
}
