import { useRef, type ReactNode } from 'react'
import type { Deed, Resource } from '../../core/minigames/definition'
import type { Pools } from '../../core/minigames/rolls'
import type { Playing } from '../../core/minigames/playing'
import { effectOf } from '../../core/minigames/view'
import { es } from '../../ui/strings'
import { nameIn } from './useMinigame'

const words = es.minigames
/** Long enough not to follow a mouse that is only passing by. */
const WAIT = 180
/** Between the note and what it is about, in pixels. */
const GAP = 12

/** What an action or an event is and what it would change, in a note beside the panel while it is pointed at. */
export function DeedTip({ p, deed, pools, children }: { p: Playing; deed: Deed; pools: Pools; children: ReactNode }) {
  const tip = useRef<HTMLDivElement>(null)
  const timer = useRef(0)
  const { changes, about } = effectOf(p, deed, pools)
  const nameOf = (r: Resource) => (deed.places.length > 0 ? r.name : nameIn(p.game, r))
  const show = (over: HTMLElement) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      const note = tip.current
      if (!note || !over.isConnected) return
      note.showPopover()
      // To the left of the whole panel, so that it covers nothing else that could be chosen.
      const panel = (over.closest('.desk') ?? over).getBoundingClientRect()
      const row = over.getBoundingClientRect()
      const { offsetWidth: width, offsetHeight: height } = note
      const beside = panel.left - width - GAP
      const below = row.bottom + GAP / 2
      const top = beside >= GAP ? row.top : below + height <= innerHeight ? below : row.top - height - GAP / 2
      note.style.left = `${beside >= GAP ? beside : Math.max(GAP, Math.min(row.left, innerWidth - width - GAP))}px`
      note.style.top = `${Math.max(GAP, Math.min(top, innerHeight - height - GAP))}px`
    }, WAIT)
  }
  const hide = () => {
    window.clearTimeout(timer.current)
    if (tip.current?.matches(':popover-open')) tip.current.hidePopover()
  }
  if (!deed.text && !deed.effect && changes.length === 0) return <li>{children}</li>
  return (
    <li
      onPointerEnter={(e) => show(e.currentTarget)} onPointerLeave={hide} onPointerDown={hide} onBlur={hide}
      onFocus={(e) => e.target.matches(':focus-visible') && show(e.currentTarget)}
    >
      {children}
      <div className="deed-tip" popover="manual" role="tooltip" ref={tip}>
        {deed.text && <p data-aloud={deed.side === 'event'}>{deed.text}</p>}
        {(changes.length > 0 || deed.effect) && (
          <ul>
            {changes.map(({ resource: r, before, after }) => (
              <li key={r.id}>
                <b>{r.steps ? `${nameOf(r)}: ${r.steps[after]}` : `${about ? '≈ ' : ''}${words.by(r, after - before)} ${nameOf(r)}`}</b>
                {!r.steps && <small>{words.valueOf(r, before)} → {words.valueOf(r, after)}</small>}
              </li>
            ))}
            {deed.effect && <li>{deed.effect}</li>}
          </ul>
        )}
      </div>
    </li>
  )
}
