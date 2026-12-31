import { useEffect, useMemo, useState } from 'react'
import type { Fields, Value } from '../../../wod_system/src/reader'
import { rollsOf, type Game, type Plan as Simulated, type Resource } from '../../core/minigames/definition'
import { boardOf, maximumOf, minimumOf, startValues, valuesOf, withInvented } from '../../core/minigames/engine'
import { pendingOf, startPath, withChanges, type Change } from '../../core/minigames/play'
import { gameOf } from '../../core/minigames/read'
import { poolsIn } from '../../core/minigames/rolls'
import type { Forecast } from '../../core/minigames/simulate'
import { percentOf, splitAt } from '../../core/minigames/split'
import { inRows } from '../../core/minigames/view'
import type { Id, Minigame, RunningMinigame } from '../../core/model'
import { es } from '../../ui/strings'
import { ResourceIcon } from '../shared/ResourceIcon'
import { useApp } from './app'
import { Segments, TextField } from './Fields'
import { Icon } from './Icon'
import type { ToSimulate } from './minigames.worker'
import { useDraft } from './useDraft'

const words = es.minigames
/** The figures wait for whoever is moving something to stop for a moment. */
const PAUSE = 120

/** Where a minigame is balanced: its values, and what is likely to come of them. */
export function MinigamePlan() {
  const { state, minigame: chosen, chooseMinigame } = useApp()
  const { minigames } = state.campaign
  const minigame = minigames[chosen ?? Object.keys(state.live.minigames)[0] ?? ''] ?? Object.values(minigames)[0]
  return (
    <section className="pane"><div className="fights">
      <nav aria-label={es.screens.minigames}>
        <ul>
          {Object.values(minigames).map(({ id, title }) => (
            <li key={id}>
              <button aria-current={id === minigame?.id} onClick={() => chooseMinigame(id)}>
                <b>{title}</b>
                {state.live.minigames[id] && <small>{es.reading.ongoing}</small>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {minigame ? <Plan key={minigame.id} minigame={minigame} running={state.live.minigames[minigame.id]} /> : <p className="hint">{words.none}</p>}
    </div></section>
  )
}

const NOTHING: readonly Change[] = []

function Plan({ minigame: saved, running }: { minigame: Minigame; running: RunningMinigame | undefined }) {
  const { dispatch, remove, say, drafts, keepDraft } = useApp()
  const kept = drafts[saved.id] ?? NOTHING
  const pending = useMemo(() => pendingOf(saved, kept), [saved, kept])
  /** With what is being tried. The file may have changed since, so that it does not fit any more. */
  const minigame = useMemo(() => withChanges(saved, pending) ?? saved, [saved, pending])
  // Once it is in the file there is nothing left to try.
  useEffect(() => {
    if (kept.length > 0 && pending.length === 0) keepDraft(saved.id, NOTHING)
  }, [kept, pending])
  const [fromNow, setFromNow] = useState(false)
  /** What is tried from now on. It never reaches the game that is being played. */
  const [tried, setTried] = useState<Record<Id, number>>({})
  const now = fromNow ? running : undefined
  const game = now ? withInvented(gameOf(minigame), now) : gameOf(minigame)
  const values = useMemo(() => (now ? { ...valuesOf(game, now), ...tried } : startValues(game)), [game, now, tried])
  const from = useMemo(() => ({ turn: now?.turn ?? 1, values, every: now?.every ?? [], invented: now?.invented ?? {} }), [now, values])

  const changeAll = (changes: readonly Change[]) => {
    const paths = new Set(changes.map((c) => c.at.join('\n')))
    const next = [...pending.filter((c) => !paths.has(c.at.join('\n'))), ...changes]
    // A value that makes no sense is not taken.
    if (withChanges(saved, next)) keepDraft(saved.id, next)
  }
  const change = (at: string[], value: Value) => changeAll([{ at, value }])
  const inFile = useMemo(() => startValues(gameOf(saved)), [saved])
  const changed = pending.length > 0 || (now !== undefined && Object.keys(tried).length > 0)
  const setAll = (all: Record<Id, number>) => (now ? setTried({ ...tried, ...all }) : changeAll(Object.entries(all).map(([id, value]) => ({ at: startPath(minigame, id), value }))))
  const set = (id: Id, value: number) => setAll({ [id]: value })
  const main = game.plan.adjust.flatMap((range) => (range.kind === 'value' ? [{ r: game.resource(range.id)!, range }] : []))
  const setup = game.resources.filter((r) => r.setup)
  const places = [{ id: undefined, name: game.turn.heading ?? (setup.length > 0 ? words.each(game.turn.name) : words.nowhere) }, ...game.places]
  const field = (r: Resource, range?: { min: number; max: number }) => <ValueField key={r.id} game={game} r={r} range={range} values={values} was={now ? undefined : inFile[r.id]} place={range && r.place} onChange={(n) => set(r.id, n)} />
  return (
    <div className="fight-plan minigame-plan">
      <TextField heading required label={words.title} value={minigame.title} onChange={(title) => change(['title'], title)} />
      <div className="minigame-from">
        {running && (
          <Segments label={words.from} value={now ? 'now' : 'start'} options={[['start', words.start], ['now', words.now]] as const} onChange={(v) => setFromNow(v === 'now')} />
        )}
        <small>{now ? words.nowHint : words.startHint}</small>
        {changed && (
          <button className="quiet" onClick={() => (setTried({}), keepDraft(saved.id, NOTHING))}><Icon name="reset" />{words.discard}</button>
        )}
        <button
          className="primary" disabled={pending.length === 0}
          onClick={() => (dispatch({ type: 'minigame/change', minigame: saved.id, changes: pending }), say(words.applied(minigame.title), true))}
        >
          {words.apply}
        </button>
      </div>
      <div className="fight-body">
        <div className="minigame-values">
          {setup.length > 0 && (
            <section>
              <h2>{words.setup}</h2>
              {main.map(({ r, range }) => r.setup && field(r, range))}
              <div>
                {inRows(setup.filter((r) => !main.some((m) => m.r === r))).map(({ row, items }) => (row === undefined ? items.map((r) => field(r)) : (
                  <div key={row} className="minigame-pair">
                    <span>{row}</span>
                    {items.map((r) => <label key={r.id}>{r.as ?? r.name}<NumberInput label={r.name} value={values[r.id] ?? 0} was={now ? undefined : inFile[r.id]} onChange={(n) => set(r.id, n)} /></label>)}
                  </div>
                )))}
              </div>
              {!now && setup.some((r) => r.setup === 'blank') && <p className="hint">{words.blankHint}</p>}
            </section>
          )}
          {game.plan.adjust.some((a) => a.kind === 'split' || !game.resource(a.id)!.setup) && (
            <section>
              <h2>{words.key}</h2>
              {game.plan.adjust.map((a) => {
                if (a.kind === 'split') {
                  return <SplitField key={a.id} name={a.name} value={percentOf(values, a.pairs)} was={now ? undefined : percentOf(inFile, a.pairs)} onChange={(percent) => setAll(splitAt(values, a.pairs, percent))} />
                }
                const r = game.resource(a.id)!
                return !r.setup && field(r, a)
              })}
            </section>
          )}
          {places.map((place) => {
            const own = game.resources.filter((r) => r.place === place.id && !r.setup && !r.is && !main.some((m) => m.r === r))
            return own.length > 0 && <section key={place.id ?? ''}><h2>{place.name}</h2><div>{own.map((r) => field(r))}</div></section>
          })}
        </div>
        <div className="minigame-outcome">
          <Outcome minigame={minigame} game={game} from={from} />
          <Habits minigame={minigame} game={game} was={gameOf(saved).plan} onChange={change} />
          <p className="hint">{words.rules}</p>
        </div>
      </div>
      <button className="quiet remove" onClick={() => remove('minigame', saved.id, saved.title)}>
        <Icon name="trash" />
        {words.remove}
      </button>
    </div>
  )
}

interface ValueFieldProps {
  game: Game
  r: Resource
  range?: { min: number; max: number }
  values: Record<Id, number>
  /** What the file says, when it is what is being changed. */
  was?: number
  /** Said when it is away from the rest of its place. */
  place?: string
  onChange: (value: number) => void
}

function ValueField({ game, r, range, values, was, place, onChange }: ValueFieldProps) {
  const value = values[r.id] ?? 0
  const board = boardOf(1, values)
  const [min, max] = [minimumOf(game, board, r), maximumOf(game, board, r)]
  const name = place ? `${r.name}, ${game.places.find((p) => p.id === place)?.name}` : r.name
  return (
    <label className="minigame-value" data-range={range !== undefined && !r.steps}>
      <span><ResourceIcon name={r.icon} />{name}{was !== undefined && r.opening !== undefined && !r.setup && <small>{words.opening(r.opening)}</small>}</span>
      {r.steps ? (
        <select value={value} {...changedFrom(was, value, (n) => r.steps![n] ?? '')} onChange={(e) => onChange(Number(e.target.value))}>{r.steps.map((step, i) => <option key={step} value={i} disabled={i < min}>{step}</option>)}</select>
      ) : (
        <>
          {range && (
            <input
              type="range" min={range.min} max={range.max} step={Math.max(1, 10 ** Math.floor(Math.log10((range.max - range.min) / 40)))} value={value} tabIndex={-1} aria-label={name}
              onChange={(e) => onChange(Number(e.target.value))}
            />
          )}
          <NumberInput label={name} value={value} was={was} min={min} max={max} r={r} onChange={onChange} />
        </>
      )}
    </label>
  )
}

const PERCENT = { unit: '%' }

/** How much of several resources is in one place rather than in another. */
function SplitField({ name, value, was, onChange }: { name: string; value: number; was?: number; onChange: (percent: number) => void }) {
  return (
    <label className="minigame-value" data-range>
      <span><ResourceIcon name="people" />{name}</span>
      <input type="range" min={0} max={100} step={1} value={value} tabIndex={-1} aria-label={name} onChange={(e) => onChange(Number(e.target.value))} />
      <NumberInput label={name} value={value} was={was} max={100} r={PERCENT} onChange={(n) => onChange(Math.round(n))} />
    </label>
  )
}

/** Marks what is not as in the file, and says what it was. */
const changedFrom = (was: number | undefined, value: number, told: (n: number) => string) =>
  was === undefined || was === value ? {} : { 'data-changed': true, title: words.inFile(told(was)) }

/** A figure, with decimals or without. It counts from the moment it makes sense. */
function NumberInput({ label, value, was, min = 0, max = Infinity, r, onChange }: { label: string; value: number; was?: number; min?: number; max?: number; r?: Pick<Resource, 'unit' | 'steps'>; onChange: (value: number) => void }) {
  const draft = useDraft(String(value).replace('.', ','))
  const told = (n: number) => (r ? words.valueOf(r, n) : words.figure(n))
  return (
    <input
      {...changedFrom(was, value, told)} className="minigame-amount" inputMode="decimal" aria-label={label} {...draft.field} value={draft.editing ? draft.field.value : told(value)}
      onChange={(e) => {
        draft.set(e.target.value)
        const written = words.read(e.target.value, r)
        if (written !== undefined && written >= min && written <= max) onChange(written)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return
        e.stopPropagation()
        e.currentTarget.blur()
      }}
    />
  )
}

/** How often the simulation makes each side act, and how many players roll. The file says it, so it can be changed. */
function Habits({ minigame, game, was, onChange }: { minigame: Minigame; game: Game; was: Simulated; onChange: (at: string[], value: Value) => void }) {
  const { plan, turn, deeds } = game
  if (plan.deeds.length + Object.keys(plan.who).length === 0) return null
  // What the file leaves out is written with what counts until then.
  const own = ((minigame.data['simulate'] as Fields | undefined)?.['actions'] ?? {}) as Fields
  const set = (deed: string, key: string, value: number) => onChange(['simulate', 'actions', deed], { ...(own[deed] as Fields | null), [key]: value })
  return (
    <section className="minigame-habits">
      <h3>{words.simulating}</h3>
      <ul>
        {plan.deeds.map(({ deed, every, from }) => {
          const name = deeds.find((d) => d.id === deed)!.name
          const before = was.deeds.find((d) => d.deed === deed)
          return (
            <li key={deed}>
              <span>{name}</span>
              <span>{words.rhythm} <NumberInput label={`${name}: ${words.rhythm}`} value={every} was={before?.every} min={1} onChange={(n) => set(deed, 'every', Math.round(n))} /> {words.turns(turn.name)}</span>
              <span>{words.since} <NumberInput label={`${name}: ${words.since}`} value={from} was={before?.from} min={1} onChange={(n) => set(deed, 'from', Math.round(n))} /></span>
            </li>
          )
        })}
        {Object.entries(plan.who).map(([id, n]) => {
          const roll = turn.rolls.find((r) => r.id === id)!
          return (
            <li key={id}>
              <span>{roll.name || roll.check}</span>
              <span><NumberInput label={roll.name || roll.check!} value={n} was={was.who[id]} onChange={(to) => onChange(['simulate', 'who', id], Math.round(to))} /> {words.rollers(n)}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Plays it many times apart from the window. Until there is something new to show, what was found before stays. */
function useForecast(minigame: Minigame, game: Game, from: ToSimulate['from']): { forecast: Forecast; old: boolean } | undefined {
  const { state } = useApp()
  const checks = [...game.turn.rolls, ...game.deeds.flatMap(rollsOf)].flatMap((r) => (r.check ? [r.check] : []))
  const find = poolsIn(state)
  const asked: ToSimulate = { minigame, from, pools: [...new Set(checks)].map((check) => [check, find(check).map(({ id, name, dice, difficulty, cap }) => ({ id, name, dice, difficulty, cap }))]) }
  // The state arrives anew with every change in the app. Only one that counts here starts it again.
  const key = JSON.stringify(asked)
  const [found, setFound] = useState<{ forecast: Forecast; old: boolean }>()
  useEffect(() => {
    setFound((before) => before && { ...before, old: true })
    let worker: Worker | undefined
    const timer = window.setTimeout(() => {
      worker = new Worker(new URL('./minigames.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<Forecast>) => {
        setFound({ forecast: data, old: false })
        worker?.terminate()
      }
      worker.postMessage(JSON.parse(key) satisfies ToSimulate)
    }, PAUSE)
    return () => {
      window.clearTimeout(timer)
      worker?.terminate()
    }
  }, [key])
  return found
}

function Outcome({ minigame, game, from }: { minigame: Minigame; game: Game; from: ToSimulate['from'] }) {
  const found = useForecast(minigame, game, from)
  if (!found) return <p className="hint">{es.simulation.working}</p>
  const { results, empty, chart } = found.forecast
  const nameOf = (id: Id) => {
    const r = game.resource(id)
    return r ? (r.place ? `${r.name} (${game.places.find((p) => p.id === r.place)?.name})` : r.name) : id
  }
  return (
    <section className="simulation" aria-label={es.simulation.title} aria-busy={found.old}>
      <div className="simulation-found" data-old={found.old}>
        <ul className="simulation-chances">
          {results.map((r) => <li key={r.name}><b>{'chance' in r ? es.simulation.chance(r.chance) : r.value === undefined ? '—' : words.figure(Math.round(r.value))}</b> {r.name}</li>)}
          {empty.map(({ id, chance, turn }) => <li key={id}><b>{es.simulation.chance(chance)}</b> {words.runsOut(nameOf(id), words.turn(game.turn.name, turn))}</li>)}
        </ul>
        {chart && chart.middle.length > 1 && <Chart chart={chart} name={nameOf(chart.id)} turn={game.turn.name} first={from.turn} />}
        <p className="simulation-notes">{words.without}</p>
      </div>
    </section>
  )
}

const [WIDTH, HEIGHT] = [320, 120]

/** One resource, turn by turn: the usual value, and between which ones most games stay. */
function Chart({ chart: { max, from, low, middle, high }, name, turn, first }: { chart: NonNullable<Forecast['chart']>; name: string; turn: string; first: number }) {
  const top = Math.max(max ?? 0, from, ...high) || 1
  const x = (i: number) => (i * WIDTH) / middle.length
  const y = (n: number) => HEIGHT - (n / top) * (HEIGHT - 4) - 1
  const line = (values: number[]) => [from, ...values].map((n, i) => `${x(i).toFixed(1)},${y(n).toFixed(1)}`)
  return (
    <figure className="minigame-chart">
      <figcaption title={words.band}>{words.chart(name)}</figcaption>
      <div>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={`${words.chart(name)}: ${words.figure(from)} → ${words.figure(middle.at(-1)!)}`}>
          {max !== undefined && <line x1="0" x2={WIDTH} y1={y(max)} y2={y(max)} />}
          <polygon points={[...line(high), ...line(low).reverse()].join(' ')} />
          <polyline points={line(middle).join(' ')} />
        </svg>
        <b style={{ top: `${(100 * y(middle.at(-1)!)) / HEIGHT}%` }}>{words.figure(Math.round(middle.at(-1)!))}</b>
      </div>
      <small><span>{words.turn(turn, first)}</span><span>{words.turn(turn, first + middle.length - 1)}</span></small>
    </figure>
  )
}
