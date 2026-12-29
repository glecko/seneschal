import { Channel, invoke } from '@tauri-apps/api/core'
import type { TvView } from '../core/tvView'
import './api'

window.seneschalTv = {
  watch: (listener) => {
    const views = new Channel<TvView>()
    let live = false
    views.onmessage = (view) => {
      live = true
      listener(view)
    }
    // Whatever has come in the meantime is newer.
    void invoke<TvView>('tv_watch', { channel: views }).then((view) => live || listener(view))
  },
}
