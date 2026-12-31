import { readFileSync, readdirSync } from 'node:fs'
import { isCampaignFile, isMediaFile, readCampaign, type Read } from '../src/core/files/campaign'
import { readAppRules } from '../src/core/files/rules'
import { History } from '../src/core/history'
import { playing, type Playing } from '../src/core/minigames/playing'
import type { AppState, Id } from '../src/core/model'
import type { Action } from '../src/core/reducer'
import { setAppRules } from '../src/core/rules'

const ROOT = new URL('..', import.meta.url)

const filesIn = (folder: string): string[] =>
  readdirSync(new URL(folder, ROOT), { recursive: true, encoding: 'utf8' }).map((file) => file.replaceAll('\\', '/')).filter((file) => /\.\w+$/.test(file))
const textOf = (file: string): string => readFileSync(new URL(file, ROOT), 'utf8')

export function loadRules(): void {
  const data = 'wod_system/data/'
  setAppRules(readAppRules((file) => textOf(data + file), filesIn(data).filter((file) => file.startsWith('summons/'))))
}

/** The texts of a campaign of the repository, as they are now. */
export function textsOf(campaign: string): Map<string, string> {
  const folder = `campaigns/${campaign}/`
  return new Map(filesIn(folder).filter((file) => !isMediaFile(file) && isCampaignFile(file)).map((file) => [file, textOf(folder + file)]))
}

/** Reads a campaign, with some of its files replaced. */
export const load = (campaign: string, others: Record<string, string> = {}): Read =>
  readCampaign(new Map([...textsOf(campaign), ...Object.entries(others)]), filesIn(`campaigns/${campaign}/`).filter(isMediaFile))

/** A game that is being played, where every die that the app throws gives the same. */
export class Table {
  readonly history: History

  constructor(state: AppState, readonly id: Id, die = 10) {
    this.history = new History(state, () => die, () => 0)
    // The campaign may be in the middle of it.
    this.do({ type: 'minigame/end', minigame: id }, { type: 'minigame/start', minigame: id })
  }

  get state(): AppState {
    return this.history.state
  }

  get playing(): Playing {
    return playing(this.state.campaign.minigames[this.id], this.state.live.minigames[this.id])!
  }

  value(resource: Id): number {
    return this.playing.values[resource]!
  }

  do(...actions: Action[]): void {
    for (const action of actions) this.history.dispatch(action)
  }

  set(values: Record<Id, number>): void {
    for (const [resource, value] of Object.entries(values)) this.do({ type: 'minigame/set', minigame: this.id, resource, value })
  }

  /** Sets off an action or an event and writes what came of its rolls. */
  deed(deed: string, place: string | undefined, dice: Record<string, string> = {}, who: Record<string, Id[]> = {}): void {
    this.do({ type: 'minigame/deed', minigame: this.id, deed, ...(place !== undefined && { place }) })
    const open = this.state.live.minigames[this.id]!.open.at(-1)
    if (!open) return
    for (const [roll, players] of Object.entries(who)) this.do({ type: 'minigame/who', minigame: this.id, open: open.id, roll, players })
    for (const [field, text] of Object.entries(dice)) this.do({ type: 'minigame/roll', minigame: this.id, open: open.id, field, text })
    this.do({ type: 'minigame/do', minigame: this.id, open: open.id })
  }
}
