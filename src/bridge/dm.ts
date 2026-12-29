import { Channel, invoke } from '@tauri-apps/api/core'
import type { DmApi, DmSnapshot, WindowButtons } from './api'
import type { FromWorker, ShellEvent, ToWorker, WorkerMethod } from './messages'

/** It has the state. Here, so that nothing it does ever holds up the window. */
const worker = new Worker(new URL('../main/worker.ts', import.meta.url), { type: 'module' })
const send = (message: ToWorker, given: Transferable[] = []) => worker.postMessage(message, given)

let onSnapshot: (snapshot: DmSnapshot) => void = () => undefined
let onButtons: (buttons: WindowButtons) => void = () => undefined
let buttons: WindowButtons | undefined

const events = new Channel<ShellEvent>()
const started = invoke<string>('attend', { channel: events }).then((word) => send({ type: 'start', word }))
events.onmessage = (event) => {
  if (event.type === 'buttons') onButtons((buttons = event))
  else void started.then(() => send({ type: 'event', event }))
}

const waiting = new Map<number, { resolve: (result: never) => void; reject: (error: Error) => void }>()
worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
  if (data.type === 'snapshot') return onSnapshot(data.snapshot)
  const { resolve, reject } = waiting.get(data.id)!
  waiting.delete(data.id)
  if (data.error === undefined) resolve(data.result as never)
  else reject(new Error(data.error))
}

let calls = 0
const ask = <Method extends WorkerMethod>(method: Method, given?: Transferable[]) =>
  ((...args: unknown[]) =>
    started.then(() => new Promise((resolve, reject) => {
      const id = calls++
      waiting.set(id, { resolve, reject })
      send({ type: 'call', id, method, args }, given)
    }))) as DmApi[Method]

window.seneschal = {
  get: ask('get'),
  onSnapshot: (listener) => void (onSnapshot = listener),
  onButtons: (listener) => {
    onButtons = listener
    if (buttons) listener(buttons)
  },
  dispatch: ask('dispatch'),
  undo: ask('undo'),
  redo: ask('redo'),
  toggleTv: ask('toggleTv'),
  resolve: ask('resolve'),
  open: ask('open'),
  close: ask('close'),
  create: ask('create'),
  openLink: ask('openLink'),
  videoTitle: ask('videoTitle'),
  copyText: ask('copyText'),
  addMedia: (name, bytes) => ask('addMedia', [bytes])(name, bytes),
  print: ask('print'),
  openPrints: ask('openPrints'),
}
