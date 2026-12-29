import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { TvView } from '../../core/tvView'
import '../../bridge/tv'
import '../shared/fonts.css'
import { TvStage } from '../shared/TvStage'

function Tv() {
  const [view, setView] = useState<TvView>({ mode: 'black' })
  useEffect(() => window.seneschalTv.watch(setView), [])
  return (
    <div style={{ width: '100vw', height: '100vh', cursor: 'none' }}>
      <TvStage view={view} sound />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Tv />)
