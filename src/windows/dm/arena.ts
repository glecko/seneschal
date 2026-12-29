import type { Entrant } from '../../../wod_system/src/fighter'
import { rules, type Rules } from '../../../wod_system/src/rules'
import { simulate, type Batch, type Ending, type Omissions, type Report } from '../../../wod_system/src/simulate'

/** What each thread is told. A fight is prepared once, and then fought in pieces. */
export type ToArena = { rules: Rules; entrants: Entrant[]; together: boolean } | { batch: Batch }
export type FromArena = { omissions: Omissions } | { endings: Ending[] }

/** Beyond these, more threads hardly help. */
const MOST_THREADS = 8
/** Fights that a thread takes at a time: enough not to spend it all on messages, and few enough to share them out well. */
const PIECE = 20

interface Piece {
  batch: Batch
  done: (endings: Ending[]) => void
}

/** Works out a fight in several threads, leaving one free for the window. Returns what stops it. */
export function simulateApart(entrants: Entrant[], together: boolean, fights: number, onReport: (report: Report, omissions: Omissions, busy: boolean) => void): () => void {
  const waiting: Piece[] = []
  const threads = Array.from({ length: Math.max(1, Math.min(MOST_THREADS, navigator.hardwareConcurrency - 1)) }, () => {
    const worker = new Worker(new URL('./arena.worker.ts', import.meta.url), { type: 'module' })
    const thread = { worker, piece: undefined as Piece | undefined }
    worker.onmessage = ({ data }: MessageEvent<FromArena>) => {
      if ('omissions' in data) return tellOmissions(data.omissions)
      const { piece } = thread
      thread.piece = undefined
      share()
      piece!.done(data.endings)
    }
    worker.postMessage({ rules, entrants, together } satisfies ToArena)
    return thread
  })
  /** To whoever has nothing to do. */
  const share = () => {
    for (const thread of threads) {
      if (thread.piece || waiting.length === 0) continue
      thread.piece = waiting.shift()!
      thread.worker.postMessage({ batch: thread.piece.batch } satisfies ToArena)
    }
  }
  const play = async ({ first, count, focus }: Batch): Promise<Ending[]> => {
    const pieces = Array.from({ length: Math.ceil(count / PIECE) }, (_, i) => new Promise<Ending[]>((done) => {
      const from = i * PIECE
      waiting.push({ batch: { first: first + from, count: Math.min(PIECE, count - from), focus }, done })
    }))
    share()
    return (await Promise.all(pieces)).flat()
  }

  let stopped = false
  let tellOmissions: (omissions: Omissions) => void = () => undefined
  const omissions = new Promise<Omissions>((resolve) => (tellOmissions = resolve))
  void omissions.then((omissions) => simulate(entrants, fights, play, (report, busy) => {
    if (stopped) return
    onReport(report, omissions, busy)
    if (!busy) stop()
  }))
  const stop = () => {
    stopped = true
    for (const { worker } of threads) worker.terminate()
  }
  return stop
}
