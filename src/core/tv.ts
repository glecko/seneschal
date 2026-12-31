import { powerReference } from '../../wod_system/src/rules'
import type { AppState, Id, StatisticsChoice, Tv } from './model'

/**
 * What the TV shows is a base with, at times, something over it that is looked at for a moment.
 * The base is the fight that is going on or, without one, the minigame that was sent or, without one, an image.
 * A fight and a minigame keep the image sent while they are there, so it leaves with them and they come back as they were.
 */
export type Base =
  | { kind: 'combat' | 'image'; image: Id | null }
  | { kind: 'minigame'; id: Id; image: Id | null }

export function baseOf({ campaign, live: { tv, combat, minigames } }: AppState): Base {
  if (combat?.phase === 'running') return { kind: 'combat', image: combat.image }
  if (tv.minigame && campaign.minigames[tv.minigame.id] && minigames[tv.minigame.id]) return { kind: 'minigame', ...tv.minigame }
  return { kind: 'image', image: tv.image }
}

/** A power can go to the TV with the manual's text, a house rule or both. */
const hasRuleText = (key: string): boolean => {
  const power = powerReference(key)?.power
  return Boolean(power?.bookText || power?.customRules)
}

/** What is over the base. A rule that has lost its text is not there any more. */
export const overOf = ({ live: { tv } }: AppState): Tv['over'] => (tv.over?.kind === 'rule' && !hasRuleText(tv.over.key) ? undefined : tv.over)

/** The image that was sent and is showing right now: during a fight or a minigame, only one sent while it was there. */
export const imageOnTv = (state: AppState): Id | null => (state.live.tv.blank || overOf(state) ? null : baseOf(state).image)

export type TvAction =
  | { type: 'tv/show'; image: Id }
  | { type: 'tv/rule'; key: string }
  | { type: 'tv/rulePage'; key: string; page: number }
  /** Only the figures of the players ever reach the TV. */
  | ({ type: 'tv/statistics' } & StatisticsChoice)
  /** Only what the players can see of a minigame reaches the TV. Null takes it away, whatever is over it. */
  | { type: 'tv/minigame'; minigame: Id | null }
  /** Takes away one thing: what is over the base, then its image, then the minigame. */
  | { type: 'tv/clear' }
  | { type: 'tv/blank' }

const withTv = (state: AppState, tv: Tv): AppState => ({ ...state, live: { ...state.live, tv } })

/** Leaves an image, or none, in the base, with nothing over it. */
export function showImage(state: AppState, image: Id | null): AppState {
  const { live } = state
  const { over: _, ...tv } = { ...live.tv, blank: false }
  const base = baseOf(state)
  if (base.kind === 'combat') return { ...state, live: { ...live, tv, combat: { ...live.combat!, image } } }
  return withTv(state, base.kind === 'minigame' ? { ...tv, minigame: { id: base.id, image } } : { ...tv, image })
}

export const withoutMinigame = ({ minigame, ...tv }: Tv, id: Id): Tv => (minigame && minigame.id !== id ? { ...tv, minigame } : tv)

export const withoutStatistics = ({ over, ...tv }: Tv): Tv => (over && over.kind !== 'statistics' ? { ...tv, over } : tv)

export function changeTv(state: AppState, action: TvAction): AppState {
  const { tv, minigames } = state.live
  switch (action.type) {
    case 'tv/show':
      return showImage(state, action.image)
    case 'tv/rule':
      return hasRuleText(action.key) ? withTv(state, { ...tv, blank: false, over: { kind: 'rule', key: action.key, page: 0 } }) : state
    case 'tv/rulePage':
      return tv.over?.kind === 'rule' && tv.over.key === action.key && Number.isSafeInteger(action.page) && action.page >= 0
        ? withTv(state, { ...tv, over: { ...tv.over, page: action.page } })
        : state
    case 'tv/statistics':
      return withTv(state, { ...tv, blank: false, over: { kind: 'statistics', fight: action.fight, perTurn: action.perTurn } })
    case 'tv/minigame': {
      const { minigame: id } = action
      const { over: _, minigame: shown, ...rest } = tv
      if (id === null) return shown ? withTv(state, { ...rest, blank: false }) : state
      return minigames[id] ? withTv(state, { ...rest, blank: false, minigame: shown?.id === id ? shown : { id, image: null } }) : state
    }
    case 'tv/clear': {
      if (overOf(state)) {
        const { over: _, ...rest } = tv
        return withTv(state, rest)
      }
      const base = baseOf(state)
      return base.kind === 'minigame' && base.image === null ? withTv(state, withoutMinigame({ ...tv, blank: false }, base.id)) : showImage(state, null)
    }
    case 'tv/blank':
      return withTv(state, { ...tv, blank: !tv.blank })
  }
}
