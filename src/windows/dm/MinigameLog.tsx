import type { Playing } from '../../core/minigames/playing'
import type { MinigameEntry } from '../../core/model'
import { es } from '../../ui/strings'
import { placeName } from './useMinigame'

const words = es.minigames

/** The last things that happened, the newest first. */
export function MinigameLog({ p: { game, running } }: { p: Playing }) {
  if (running.log.length === 0) return null
  /** An event stays there to be read aloud once it has happened. */
  const aloud = (e: MinigameEntry) => (e.kind === 'deed' ? game.deeds.find((d) => d.side === 'event' && d.name === e.name)?.text : undefined)
  const titleOf = (e: MinigameEntry) => (e.kind === 'turn' ? words.endOf(game.turn.name, e.turn) : e.name)
  /** On each side the same resource may have changed, so what changed goes by place. */
  const byPlace = (e: MinigameEntry) => {
    const changes = e.changes.flatMap(({ id, ...change }) => {
      const r = game.resource(id)
      return r ? [{ r, ...change }] : []
    })
    return [undefined, ...game.places.map((x) => x.id)].map((place) => ({ place, changes: changes.filter((c) => c.r.place === place) })).filter((g) => g.changes.length > 0)
  }
  return (
    <section className="minigame-log">
      <h3>{words.log}</h3>
      <ol>
        {running.log.toReversed().map((e) => (
          <li key={e.id}>
            <b>{titleOf(e)}</b>
            {e.place && <small> {placeName(game, e.place)}</small>}
            {aloud(e) && <q>{aloud(e)}</q>}
            {e.says?.map((text) => <em key={text}>{text}</em>)}
            {e.rolls && <span>{e.rolls.map((r, i) => (
              <span key={i}>{[r.name, r.player].filter(Boolean).join(', ')} <b>{words.figure(r.value)}</b>{r.auto && <i> ({words.byApp})</i>}</span>
            ))}</span>}
            {byPlace(e).map(({ place, changes }) => (
              <span key={place ?? ''}>
                {place && <small>{placeName(game, place)}</small>}
                {changes.map(({ r, before, after }) => <span key={r.id}>{r.name} {words.valueOf(r, before)} → {words.valueOf(r, after)}</span>)}
              </span>
            ))}
          </li>
        ))}
      </ol>
    </section>
  )
}
