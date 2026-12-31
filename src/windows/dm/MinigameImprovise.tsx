import { useState } from 'react'
import type { Playing } from '../../core/minigames/playing'
import type { Id } from '../../core/model'
import { es } from '../../ui/strings'
import { Segments } from './Fields'
import { Icon } from './Icon'
import { nameIn, useAct } from './useMinigame'

const words = es.minigames
const NEW = ' new'

/** Changes anything, once or every turn. Always in view, because nobody remembers how to do what is not. */
export function Improvise({ p, picked, onPick, amount }: { p: Playing; picked: Id; onPick: (id: Id) => void; amount: React.RefObject<HTMLInputElement | null> }) {
  const act = useAct(p.id)
  const { game, running } = p
  const [text, setText] = useState('')
  const [why, setWhy] = useState('')
  const [every, setEvery] = useState(false)
  const [shown, setShown] = useState(true)
  const resource = picked === NEW || game.resource(picked) ? picked : ''
  const n = words.read(text, game.resource(picked))
  const ready = resource === NEW ? why.trim() !== '' && (n !== undefined || text === '') : resource !== '' && !!n
  return (
    <div className="minigame-improvise">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!ready) return
          if (resource === NEW) act({ type: 'minigame/invent', name: why, value: n ?? 0, shown })
          else act({ type: every ? 'minigame/every' : 'minigame/add', resource, amount: n!, why })
          setText('')
          setWhy('')
          if (resource === NEW) onPick('')
        }}
      >
        <select aria-label={words.which} value={resource} onChange={(e) => (onPick(e.target.value), amount.current?.focus())}>
          <option value="">{words.improvise}…</option>
          <option value={NEW}>{words.newOne}</option>
          {game.resources.filter((r) => !r.is).map((r) => <option key={r.id} value={r.id}>{nameIn(game, r)}</option>)}
        </select>
        <input ref={amount} className="minigame-by" inputMode="decimal" value={text} placeholder={resource === NEW ? '0' : '±'} aria-label={words.amount} title={words.amount} onChange={(e) => setText(e.target.value)} />
        {resource !== NEW && (
          <Segments label={words.improvise} value={every ? 'every' : 'once'} options={[['once', words.once], ['every', words.every(game.turn.name)]] as const} onChange={(v) => setEvery(v === 'every')} />
        )}
        <input className="minigame-why" value={why} placeholder={resource === NEW ? words.newName : words.why} aria-label={resource === NEW ? words.newName : words.why} spellCheck={false} onChange={(e) => setWhy(e.target.value)} />
        {resource === NEW && (
          <label><input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} /> {words.shown}</label>
        )}
        <button className="quiet" disabled={!ready}>{resource === NEW ? words.add : words.go} <kbd>↵</kbd></button>
      </form>
      {running.every.length > 0 && (
        <p className="chips">
          {running.every.map((e) => {
            const r = game.resource(e.resource)
            return r && (
              <span key={e.id} className="name-chip">
                <span>{e.why && <b>{e.why}: </b>}{words.everyTurn(e.amount, r.name, game.turn.name)}</span>
                <button type="button" title={words.stop} aria-label={words.stop} onClick={() => act({ type: 'minigame/stop', every: e.id })}><Icon name="close" /></button>
              </span>
            )
          })}
        </p>
      )}
    </div>
  )
}
