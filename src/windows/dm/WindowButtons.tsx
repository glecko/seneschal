import { useEffect, useState } from 'react'
import type { WindowButton, WindowButtons as State } from '../../bridge/api'

const SHAPES: Record<WindowButton | 'restore', string> = {
  minimize: 'M0 4.5h10',
  maximize: 'M2 .5h6A1.5 1.5 0 0 1 9.5 2v6A1.5 1.5 0 0 1 8 9.5H2A1.5 1.5 0 0 1 .5 8V2A1.5 1.5 0 0 1 2 .5z',
  restore: 'M2 2.5h4.5A1 1 0 0 1 7.5 3.5V8.5A1 1 0 0 1 6.5 9.5H1.5A1 1 0 0 1 .5 8.5V3.5A1 1 0 0 1 1.5 2.5zM2.6.5H7.5A2 2 0 0 1 9.5 2.5V7.4',
  close: 'M.5.5l9 9M9.5.5l-9 9',
}

/** Only drawn here: the shell puts over them something that Windows takes for the buttons of any window. */
export function WindowButtons() {
  const [{ over, down, maximized }, setState] = useState<State>({ over: '', down: '', maximized: true })
  useEffect(() => window.seneschal.onButtons(setState), [])
  return (
    <div className="window-buttons" aria-hidden="true">
      {(['minimize', 'maximize', 'close'] as const).map((button) => (
        <span key={button} data-button={button} data-hovered={over === button} data-pressed={down === button}>
          <svg viewBox="0 0 10 10"><path d={SHAPES[button === 'maximize' && maximized ? 'restore' : button]} /></svg>
        </span>
      ))}
    </div>
  )
}
