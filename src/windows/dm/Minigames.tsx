import { linksFrom } from '../../core/markdown'
import { es } from '../../ui/strings'
import { useApp } from './app'
import { Icon } from './Icon'
import { Board } from './MinigameBoard'
import { MinigamePlan } from './MinigamePlan'
import { usePlaying } from './useMinigame'

const words = es.minigames

export function MinigameScreen() {
  const { mode } = useApp()
  return mode === 'plan' ? <MinigamePlan /> : <Play />
}

function Play() {
  const { state, minigame, chooseMinigame } = useApp()
  const { minigames } = state.campaign
  const p = usePlaying()
  const running = Object.keys(state.live.minigames).filter((id) => minigames[id])
  const others = Object.keys(minigames).length > running.length
  return (
    <section className="pane minigame">
      {running.length > 0 && (running.length > 1 || others) && (
        <nav className="minigame-tabs">
          {running.map((id) => (
            <button key={id} className="toggle" aria-current={id === p?.id} onClick={() => chooseMinigame(id)}>{minigames[id]!.title}</button>
          ))}
          {others && (
            <button className="toggle" aria-current={minigame === null} onClick={() => chooseMinigame(null)}>
              <Icon name="plus" /> {words.another}
            </button>
          )}
        </nav>
      )}
      {p ? <Board key={p.id} p={p} /> : <Startable />}
    </section>
  )
}

/** Those that are not being played. The ones of this session, or of a text it leads to, go first. */
function Startable() {
  const { state, findNames, playMinigame } = useApp()
  const { campaign, live } = state
  const session = campaign.pages[campaign.currentSession]
  const linked = (body: string | undefined) => linksFrom(body ?? '', findNames)
  const near = linked(session?.body)
  const mentioned = new Set([...near, ...near.flatMap((l) => (l.kind === 'page' ? linked(campaign.pages[l.id]?.body) : []))].flatMap((l) => (l.kind === 'game' ? [l.id] : [])))
  const all = Object.values(campaign.minigames).filter(({ id }) => !live.minigames[id]).sort((a, b) => Number(mentioned.has(b.id)) - Number(mentioned.has(a.id)))
  return (
    <div className="prepared">
      <h1>{words.choose}</h1>
      {all.length === 0 && <p className="hint">{words.none}</p>}
      <ul>
        {all.map(({ id, title }) => (
          <li key={id}>
            <button onClick={() => playMinigame(id)}>
              <b>{title}</b>
              {mentioned.has(id) && <small>{es.scene.here}</small>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
