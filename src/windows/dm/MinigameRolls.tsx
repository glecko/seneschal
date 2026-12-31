import { useState, type KeyboardEvent } from 'react'
import type { Roll } from '../../core/minigames/definition'
import { fieldState, obstacle, rollersOf, type Field, type Pools } from '../../core/minigames/rolls'
import type { Id, RollSheet } from '../../core/model'
import { es } from '../../ui/strings'
import { useDraft } from './useDraft'

const words = es.minigames

/** The app only rolls what nobody wrote, and says so beforehand. What is impossible has to be put right. */
export function Missing({ fields, sheet }: { fields: Field[]; sheet: RollSheet }) {
  const stops = obstacle(fields, sheet)
  if (stops) return <small className="happening-missing" data-stops={stops === 'wrong'}>{words[stops]}</small>
  const empty = fields.filter((f) => fieldState(f, sheet) === 'empty').length
  return empty > 0 ? <small className="happening-missing">{words.missing(empty)}</small> : null
}

interface RollsProps {
  rolls: readonly Roll[]
  fields: Field[]
  sheet: RollSheet
  pools: Pools
  autoFocus?: boolean
  onRoll: (field: string, text: string) => void
  onWho: (roll: string, players: Id[]) => void
}

/** A field for everything that is rolled at the table. */
export function Rolls({ rolls, fields, sheet, pools, autoFocus, onRoll, onWho }: RollsProps) {
  /** Those that were already there do not take the keyboard, only that of whoever joins. */
  const [known] = useState(() => new Set(fields.map((f) => f.key)))
  /** To the next one that is empty and, after the last, to the button. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // On a name, the space bar chooses it as on any button, instead of going on without them.
    if (e.key === ' ' && e.target instanceof HTMLButtonElement) return e.stopPropagation()
    if (!(e.target instanceof HTMLInputElement)) return
    if (e.key === 'Escape') return e.stopPropagation(), e.target.blur()
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    // No roll has a space in it.
    if (e.key === ' ') return e.currentTarget.closest('form')?.querySelector<HTMLElement>('[data-go]')?.click()
    const inputs = [...e.currentTarget.querySelectorAll('input')]
    const at = inputs.indexOf(e.target)
    const next = [...inputs.slice(at + 1), ...inputs.slice(0, at)].find((input) => input.value.trim() === '' && input.dataset['none'] === undefined)
    ;(next ?? e.currentTarget.closest('form')?.querySelector<HTMLElement>('[data-go]'))?.focus()
  }
  return (
    <div className="rolls" onKeyDown={onKeyDown}>
      {rolls.map((roll, n) => {
        const own = fields.filter((f) => f.roll === roll)
        if (roll.kind !== 'players') {
          return own.map((f) => (
            <label key={f.key} className="roll">
              <span>{roll.name}</span>
              <Die field={f} sheet={sheet} label={roll.name} autoFocus={autoFocus && n === 0} onRoll={onRoll} />
            </label>
          ))
        }
        const chosen = rollersOf(roll, sheet, pools).map((x) => x.id)
        return (
          <fieldset key={roll.id} className="roll-players">
            <legend>{roll.name && <b>{roll.name}</b>} {roll.check}</legend>
            {pools(roll.check!).map((player, i) => {
              const on = chosen.includes(player.id)
              const field = own.find((f) => f.player?.id === player.id)
              return (
                <div key={player.id} className="roll">
                  <button type="button" className="toggle" aria-pressed={on} title={words.whoRolls} autoFocus={autoFocus && n === 0 && i === 0}
                    onClick={(e) => {
                      onWho(roll.id, on ? chosen.filter((x) => x !== player.id) : [...chosen, player.id])
                      // Taken away with the mouse, the space bar goes on instead of bringing them back.
                      if (on && e.detail > 0) e.currentTarget.closest('form')?.querySelector<HTMLElement>('[data-go]')?.focus()
                    }}>
                    {player.name}
                  </button>
                  {field && <Die field={field} sheet={sheet} label={`${roll.name || roll.check}: ${player.name}`} autoFocus={!known.has(field.key)} onRoll={onRoll} />}
                </div>
              )
            })}
          </fieldset>
        )
      })}
    </div>
  )
}

function Die({ field, sheet, label, autoFocus, onRoll }: { field: Field; sheet: RollSheet; label: string; autoFocus?: boolean; onRoll: (field: string, text: string) => void }) {
  const { key, roll, dice, difficulty, waits } = field
  const decided = roll.kind === 'amount'
  const draft = useDraft(sheet.dice[key] ?? '')
  const state = fieldState(field, { who: {}, dice: { [key]: draft.field.value } })
  if (waits) return <span className="die" data-waits><small title={words.waits}>≈ {words.dice(dice, difficulty)}</small></span>
  return (
    <span className="die" data-state={state} data-amount={decided}>
      {!decided && <small title={words.diceHint(dice, difficulty)}>{words.dice(dice, difficulty)}</small>}
      <input
        {...draft.field} inputMode="numeric" autoFocus={autoFocus} autoComplete="off" aria-label={decided ? label : `${label}, ${words.dice(dice, difficulty)}`} aria-invalid={state === 'bad'} placeholder={state === 'none' ? '0' : '·'} data-none={state === 'none' ? '' : undefined}
        title={state === 'empty' ? words.unfilled : undefined}
        onChange={(e) => {
          draft.set(e.target.value)
          onRoll(key, e.target.value)
        }}
      />
    </span>
  )
}
