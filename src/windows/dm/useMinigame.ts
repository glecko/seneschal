import { useMemo } from 'react'
import type { Game, Resource } from '../../core/minigames/definition'
import type { MinigameAction } from '../../core/minigames/play'
import { playing, type Playing } from '../../core/minigames/playing'
import { poolsIn, type Pools } from '../../core/minigames/rolls'
import type { Id } from '../../core/model'
import { useApp } from './app'

/** The game that is on the screen, if there is one being played. */
export function usePlaying(): Playing | undefined {
  const { state, minigame } = useApp()
  const { campaign: { minigames }, live } = state
  const at = (id: Id | null | undefined) => (id ? playing(minigames[id], live.minigames[id]) : undefined)
  // Null asks for another one, if there is any. One that is over leaves its place to the next.
  if (minigame === null && Object.keys(minigames).some((id) => !live.minigames[id])) return undefined
  return at(minigame) ?? at(Object.keys(live.minigames).find((id) => minigames[id]))
}

/** What can be asked of the game without saying which one every time. */
type Act = MinigameAction extends infer A ? (A extends { minigame: Id } ? Omit<A, 'minigame'> : never) : never
export function useAct(id: Id) {
  const { dispatch } = useApp()
  return (action: Act) => dispatch({ ...action, minigame: id } as MinigameAction)
}

/** Who can be asked for each check, worked out only once. */
export const usePools = (): Pools => {
  const { state } = useApp()
  return useMemo(() => {
    const find = poolsIn(state)
    const known = new Map<string, ReturnType<Pools>>()
    return (check) => {
      if (!known.has(check)) known.set(check, find(check))
      return known.get(check)!
    }
  }, [state])
}

/** The name of a place. */
export const placeName = (game: Game, place: string | undefined): string | undefined => game.places.find((x) => x.id === place)?.name

/** A resource by its name and, as another place may have the same, where it is. */
export const nameIn = (game: Game, r: Resource): string => (r.place ? `${r.name} (${placeName(game, r.place)})` : r.name)
