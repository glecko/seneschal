import { Fragment, useState } from 'react'
import { rollsOf, type Deed } from '../../core/minigames/definition'
import { placesFor, type Playing } from '../../core/minigames/playing'
import { obstacle, type Pools } from '../../core/minigames/rolls'
import { fieldsIn } from '../../core/minigames/step'
import { outlookOf, remindersOf } from '../../core/minigames/view'
import { es } from '../../ui/strings'
import { DeedTip } from './DeedTip'
import { Icon } from './Icon'
import { MinigameLog } from './MinigameLog'
import { Missing, Rolls } from './MinigameRolls'
import { placeName, useAct, usePlaying, usePools } from './useMinigame'

const words = es.minigames

/** What happens: the end of the turn, actions and events. */
export function MinigamePanel() {
  const p = usePlaying()
  return p ? <Happenings key={p.id} p={p} /> : null
}

function Happenings({ p }: { p: Playing }) {
  const act = useAct(p.id)
  const pools = usePools()
  const { game, running, values } = p
  const { turn, deeds } = game
  /** Those that were waiting before this was opened do not take the keyboard. */
  const [waiting] = useState(() => new Set(running.open.map((o) => o.id)))
  const now = { turn: running.turn, values }
  const fields = fieldsIn(game, now, undefined, running.sheet, pools)
  const says = [...remindersOf(p), ...outlookOf(p, pools).says]
  return (
    <div className="happenings">
      <form className="happening" data-turn onSubmit={(e) => e.preventDefault()}>
        <h2>{words.endOf(turn.name, running.turn)}</h2>
        <Rolls
          rolls={turn.rolls} fields={fields} sheet={running.sheet} pools={pools}
          onRoll={(field, text) => act({ type: 'minigame/roll', field, text })} onWho={(roll, players) => act({ type: 'minigame/who', roll, players })}
        />
        {says.length > 0 && <ul className="happening-says">{says.map((text) => <li key={text}><Icon name="alert" /> {text}</li>)}</ul>}
        <div className="happening-go">
          <button type="button" className="primary" data-go data-pass disabled={obstacle(fields, running.sheet) !== undefined} onClick={() => act({ type: 'minigame/turn' })}>{words.pass(turn.name, running.turn + 1)} <kbd>{SPACE}</kbd></button>
          <Missing fields={fields} sheet={running.sheet} />
        </div>
      </form>
      {running.open.map((open) => {
        const deed = deeds.find((d) => d.id === open.deed)
        if (!deed) return null
        const own = fieldsIn(game, now, { deed, place: open.place }, open, pools)
        return (
          <form key={open.id} className="happening" onSubmit={(e) => e.preventDefault()}>
            <h2>
              {deed.name}
              {open.place && deed.places.length > 1 && <small>{placeName(game, open.place)}</small>}
              <button type="button" className="tool" title={words.drop} aria-label={words.drop} onClick={() => act({ type: 'minigame/drop', open: open.id })}><Icon name="close" /></button>
            </h2>
            {deed.text && <p className="hint">{deed.text}</p>}
            <Rolls
              rolls={rollsOf(deed)} fields={own} sheet={open} pools={pools} autoFocus={!waiting.has(open.id)}
              onRoll={(field, text) => act({ type: 'minigame/roll', open: open.id, field, text })} onWho={(roll, players) => act({ type: 'minigame/who', open: open.id, roll, players })}
            />
            <div className="happening-go">
              <button type="button" className="primary" data-go disabled={obstacle(own, open) !== undefined} onClick={() => act({ type: 'minigame/do', open: open.id })}>{words.go}</button>
              <Missing fields={own} sheet={open} />
            </div>
          </form>
        )
      })}
      {(['players', 'enemy', 'event'] as const).map((side) => <Deeds key={side} p={p} side={side} pools={pools} />)}
      <MinigameLog p={p} />
    </div>
  )
}

const SPACE = es.keys.list.find(([, what]) => what.startsWith('Siguiente turno'))![0]

/** What each side can do, or what can happen to them. Only the DM decides when. */
function Deeds({ p, side, pools }: { p: Playing; side: Deed['side']; pools: Pools }) {
  const act = useAct(p.id)
  const deeds = p.game.deeds.filter((d) => d.side === side)
  if (deeds.length === 0) return null
  const button = (deed: Deed) => {
    const open = placesFor(p, deed)
    const go = (place?: string) => act({ type: 'minigame/deed', deed: deed.id, ...(place !== undefined && { place }) })
    if (deed.places.length < 2) {
      return (
        <DeedTip key={deed.id} p={p} deed={deed} pools={pools}>
          <button className="chip" disabled={open.length === 0} onClick={() => go(open[0])}>{deed.name}</button>
        </DeedTip>
      )
    }
    return (
      <DeedTip key={deed.id} p={p} deed={deed} pools={pools}>
        <span className="deed-places">
          <span>{deed.name}</span>
          {deed.places.map((id) => {
            const name = placeName(p.game, id)
            return <button key={id} className="chip" disabled={!open.includes(id)} aria-label={`${deed.name}: ${name}`} onClick={() => go(id)}>{name}</button>
          })}
        </span>
      </DeedTip>
    )
  }
  return (
    <section className="deeds" data-side={side}>
      <h3>{(side !== 'event' && p.game.sides[side]) || words.sides[side]}</h3>
      {[undefined, ...new Set(deeds.flatMap((d) => d.sections))].map((section) => {
        const own = deeds.filter((d) => (section === undefined ? d.sections.length === 0 : d.sections.includes(section)))
        return own.length > 0 && (
          <Fragment key={section ?? ''}>
            {section && <h4>{section}</h4>}
            <ul>{own.map(button)}</ul>
          </Fragment>
        )
      })}
    </section>
  )
}
