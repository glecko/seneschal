import { setRules } from '../../../wod_system/src/rules'
import { arena } from '../../../wod_system/src/simulate'
import type { FromArena, ToArena } from './arena'

const send = (message: FromArena) => postMessage(message)
let play: ReturnType<typeof arena>['play']

onmessage = ({ data }: MessageEvent<ToArena>) => {
  if ('batch' in data) return send({ endings: play(data.batch) })
  setRules(data.rules)
  const ready = arena(data.entrants, data.together)
  play = ready.play
  send({ omissions: ready.omissions() })
}
