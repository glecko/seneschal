import { Fragment, useMemo, useRef, useState } from 'react'
import { linksFrom } from '../../core/markdown'
import type { Resource } from '../../core/minigames/definition'
import { isAbsent as isGone, isDeserted, levelOf, shownAt, shownOf, type Shown } from '../../core/minigames/onTv'
import { boardOf, isThere, minimumOf } from '../../core/minigames/engine'
import type { Playing } from '../../core/minigames/playing'
import { inRows, levelsOf, outlookOf, phrasesOf, type Outlook } from '../../core/minigames/view'
import type { Id, Page } from '../../core/model'
import { es } from '../../ui/strings'
import { ResourceIcon } from '../shared/ResourceIcon'
import { useApp } from './app'
import { Segments } from './Fields'
import { Icon } from './Icon'
import { Improvise } from './MinigameImprovise'
import { TvButton } from './Text'
import { useDraft } from './useDraft'
import { useAct, usePools } from './useMinigame'

const words = es.minigames

/** Everything there is in a game that is being played, and what the players see of it. */
export function Board({ p }: { p: Playing }) {
  const { state, snapshot, dispatch, say, open } = useApp()
  const { game, running } = p
  const act = useAct(p.id)
  const pools = usePools()
  const outlook = outlookOf(p, pools)
  const [picked, pick] = useState<Id>('')
  const amount = useRef<HTMLInputElement>(null)
  const text = useTextOf(p.id)
  const { name, last, end } = game.turn
  const over = last !== undefined && running.turn > last
  const onTv = snapshot.tvView.mode === 'minigame' && state.live.tv.minigame?.id === p.id
  const fighting = state.live.combat?.phase === 'running'
  const invented = game.resources.filter((r) => running.invented[r.id])
  const setup = game.resources.filter((r) => r.setup)
  const now = boardOf(running.turn, p.values)
  const groups = [{ id: undefined, name: game.turn.heading ?? (setup.length > 0 ? words.each(name) : words.nowhere) }, ...game.places]
    .map((place) => ({ ...place, resources: game.resources.filter((r) => r.place === place.id && !r.setup && !running.invented[r.id] && isThere(game, now, r)) }))
  groups[0]!.resources.push(...invented)
  // Where there is nobody, there is nothing to look at.
  groups.sort((a, b) => Number(isDeserted(p, a.id)) - Number(isDeserted(p, b.id)))
  const titled = setup.length > 0 || groups.some((g) => g.id && g.resources.length > 0)
  const shared = {
    p, outlook,
    onPick: (id: Id) => {
      pick(id)
      amount.current?.focus()
    },
  }
  return (
    <>
      <header>
        <div>
          <h1>{game.title}</h1>
          <p>{over ? (end ?? words.over) : words.turn(name, running.turn, last)}</p>
        </div>
        {text && (
          <button className="quiet minigame-text" title={words.text(text.title)} onClick={() => open(text.id)}>
            <Icon name="scroll" />
            <span>{text.title}</span>
          </button>
        )}
        <TvButton
          withText on={onTv} title={fighting ? words.duringFight : undefined}
          onClick={() => dispatch({ type: 'tv/minigame', minigame: onTv ? null : p.id })}
        />
        <button className="quiet" onClick={() => (act({ type: 'minigame/end' }), say(words.ended(game.title), true))}>{words.end}</button>
      </header>
      <Improvise p={p} picked={picked} onPick={pick} amount={amount} />
      {setup.length > 0 && <Setup p={p} resources={setup} onPick={shared.onPick} />}
      {groups.map((g) => g.resources.length > 0 && <Group key={g.id ?? ''} title={titled ? g.name : undefined} resources={g.resources} {...shared} />)}
    </>
  )
}

/** The text that the minigame is played from: the one that links to it, a module before a session. */
function useTextOf(id: Id): Page | undefined {
  const { state, findNames } = useApp()
  const { pages } = state.campaign
  return useMemo(() => {
    const all = Object.values(pages).filter(({ body }) => body.includes(id) && linksFrom(body, findNames).some((l) => l.kind === 'game' && l.id === id))
    return all.find((page) => page.kind === 'module') ?? all[0]
  }, [pages, findNames, id])
}

/** What is settled once, before the first turn. What is still to be filled in calls for attention. */
function Setup({ p, resources, onPick }: { p: Playing; resources: Resource[]; onPick: (id: Id) => void }) {
  const act = useAct(p.id)
  return (
    <section className="minigame-group">
      <h2>{words.setup}</h2>
      <ul>
        {inRows(resources).map(({ row, items }) => (
          <li key={items[0]!.id} className="minigame-pair">
            {row && <span>{row}</span>}
            {items.map((r) => (
              <span key={r.id} data-lone={!row}>
                <button className={row ? undefined : 'minigame-name'} tabIndex={-1} title={words.improvise} onClick={() => onPick(r.id)}>{r.as ?? r.name}</button>
                <Amount
                  label={words.value(r.name)} value={p.values[r.id] ?? 0} blank={p.running.blank?.includes(r.id)}
                  onChange={(to) => act({ type: 'minigame/set', resource: r.id, value: to })}
                />
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  )
}

interface RowProps {
  p: Playing
  outlook: Outlook
  onPick: (id: Id) => void
}

/** The resources of one place. Those that are not there yet only leave their names. */
function Group({ title, resources, ...shared }: RowProps & { title?: string; resources: Resource[] }) {
  const { p, outlook, onPick } = shared
  const isAbsent = (r: Resource) => isGone(p, r) && (outlook.values[r.id] ?? 0) === 0
  const absent = resources.filter(isAbsent)
  return (
    <section className="minigame-group">
      {title && <h2>{title}</h2>}
      <ul>{resources.filter((r) => !isAbsent(r)).map((r) => (
        <Fragment key={r.id}>
          <Row r={r} {...shared} />
          <Signs p={p} r={r} />
        </Fragment>
      ))}</ul>
      {absent.length > 0 && (
        <p className="minigame-absent">
          <small>{words.atZero}:</small>
          {absent.map((r) => <button key={r.id} className="quiet" onClick={() => onPick(r.id)}>{r.name}</button>)}
        </p>
      )}
    </section>
  )
}

/** What the DM can describe of something that grows. */
function Signs({ p, r }: { p: Playing; r: Resource }) {
  const phrases = phrasesOf(p, r)
  return phrases.length > 0 && (
    <li className="minigame-signs">
      <small>{words.signs}</small>
      <ul>{phrases.map(({ title, text }) => <li key={title}><small>{title}</small> {text}</li>)}</ul>
    </li>
  )
}

function Row({ p, r, outlook, onPick }: RowProps & { r: Resource }) {
  const act = useAct(p.id)
  const { game, running, values } = p
  const value = values[r.id] ?? 0
  const next = outlook.values[r.id] ?? 0
  const told = (n: number) => words.valueOf(r, n)
  const least = minimumOf(game, boardOf(running.turn, values), r)
  /** How long it lasts, whatever the players know. */
  const left = r.show === 'turns' ? shownAt(p, r, 'exact') : undefined
  /** What they read, when there is only one way to show it and it is not what is already written beside it. */
  const read = levelsOf(r).length === 1 && !r.steps ? shownOf(p, r) : undefined
  return (
    <li className="minigame-row" data-gone={value === 0 && r.empty !== undefined} data-private={levelsOf(r).every((level) => level === 'hidden')}>
      <button className="minigame-name" disabled={!!r.is} title={r.is ? words.derived : words.improvise} onClick={() => onPick(r.id)}>
        <ResourceIcon name={r.icon} />
        <span>
          {r.name}
          {(left?.kind === 'figure' || (left?.kind === 'word' && r.endless)) && <small>{words.shownAs(left, game.turn.name)}</small>}
          {read && (read.kind !== 'figure' || read.rough || read.unit === 'percent') && <Read shown={read} turn={game.turn.name} />}
        </span>
      </button>
      {r.steps ? (
        <select aria-label={words.value(r.name)} value={value} onChange={(e) => act({ type: 'minigame/set', resource: r.id, value: Number(e.target.value) })}>
          {r.steps.map((step, i) => <option key={step} value={i} disabled={i < least}>{step}</option>)}
        </select>
      ) : r.is ? <output className="minigame-amount" aria-label={words.value(r.name)}>{told(value)}</output> : <Amount label={words.value(r.name)} value={value} r={r} onChange={(to) => act({ type: 'minigame/set', resource: r.id, value: to })} />}
      <span className="minigame-next" data-worse={next < value} title={outlook.about ? words.about : words.next}>
        {next !== value && <>→ {told(Math.round(next * 10) / 10)}</>}
      </span>
      <Seen p={p} r={r} />
      {running.invented[r.id] && (
        <button className="tool minigame-forget" title={words.forget(r.name)} aria-label={words.forget(r.name)} onClick={() => act({ type: 'minigame/forget', resource: r.id })}>
          <Icon name="close" />
        </button>
      )}
    </li>
  )
}

/** A figure that can be written over. With a sign, it is added to what there was. */
function Amount({ label, value, r, blank = false, onChange }: { label: string; value: number; r?: Resource; blank?: boolean; onChange: (value: number) => void }) {
  const draft = useDraft(String(value).replace('.', ','))
  /** Enter on what is blank leaves it as it is, on purpose. */
  const sure = useRef(false)
  const keep = (text: string) => {
    const written = words.read(text, r)
    if (written !== undefined) {
      const to = written + (/^\s*[+−-]/.test(text) ? value : 0)
      if (to !== value || (blank && sure.current)) onChange(Math.max(0, to))
    }
    sure.current = false
  }
  return (
    <input
      className="minigame-amount" data-blank={blank} title={blank ? words.blank : undefined} inputMode="decimal" aria-label={label} value={draft.editing ? draft.field.value : r ? words.valueOf(r, value) : words.figure(value)} onChange={(e) => draft.set(e.target.value)}
      onFocus={(e) => {
        draft.field.onFocus()
        const input = e.currentTarget
        // Selecting takes the keyboard, so not if it has already gone elsewhere.
        requestAnimationFrame(() => document.activeElement === input && input.select())
      }}
      onBlur={(e) => {
        if (draft.editing) keep(e.target.value)
        draft.close()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== 'Escape') return
        e.stopPropagation()
        if (e.key === 'Escape') e.currentTarget.value = ''
        sure.current = e.key === 'Enter'
        e.currentTarget.blur()
      }}
    />
  )
}

/** What the players read, as they read it. */
const Read = ({ shown, turn }: { shown: Shown; turn: string }) => (
  <b className="minigame-read" data-empty={shown.kind === 'empty'} style={shown.kind === 'word' ? { color: shown.colour } : undefined}>{words.shownAs(shown, turn)}</b>
)

/** How much of it the players see, for what can be shown in several ways. */
function Seen({ p, r }: { p: Playing; r: Resource }) {
  const act = useAct(p.id)
  const levels = levelsOf(r)
  if (levels.length < 2) return null
  const level = levelOf(p, r)
  const shown = shownOf(p, r)
  const set = (to: typeof level) => act({ type: 'minigame/level', resource: r.id, level: to })
  const [least, most] = levels
  // With only two, one button is enough. It shows what the players have.
  if (levels.length === 2 && (least === 'hidden' || least === 'unknown')) {
    const less = level === least
    const label = least === 'hidden' ? (less ? words.show : words.hide) : less ? words.count : words.uncount
    return (
      <button className="tool minigame-eye" aria-pressed={!less} title={label} aria-label={`${r.name}: ${label}`} onClick={() => set(less ? most! : least)}>
        <Icon name={!less ? 'eye' : least === 'hidden' ? 'eyeOff' : 'unknown'} />
      </button>
    )
  }
  return (
    <span className="minigame-seen">
      <Segments label={words.seen(r.name)} value={level} options={levels.map((l) => [l, l === 'hidden' ? <Icon key={l} name="eyeOff" /> : words.levels[l]] as const)} onChange={set} />
      {shown && shown.kind !== 'unknown' && <Read shown={shown} turn={p.game.turn.name} />}
    </span>
  )
}
