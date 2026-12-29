import type { DmApi, DmSnapshot, WindowButtons } from './api'

/** What the shell tells the DM window. */
export type ShellEvent =
  | { type: 'tv'; connected: boolean; shape: number }
  /** Something changed in a folder that is watched. */
  | { type: 'changed'; folder: string }
  | { type: 'focus' }
  /** The app closes as soon as everything is saved. */
  | { type: 'closing' }
  | ({ type: 'buttons' } & WindowButtons)

/** What the page does not need to ask the worker for. */
export type WorkerMethod = Exclude<keyof DmApi, 'onSnapshot' | 'onButtons'>

export type ToWorker =
  /** Always the first: with it the worker can call the shell. */
  | { type: 'start'; word: string }
  | { type: 'event'; event: ShellEvent }
  | { type: 'call'; id: number; method: WorkerMethod; args: unknown[] }

export type FromWorker =
  | { type: 'snapshot'; snapshot: DmSnapshot }
  | { type: 'answer'; id: number; result?: unknown; error?: string }
