import { Channel, invoke } from '@tauri-apps/api/core'
import type { PrintRequest } from './api'

window.seneschalPrint = {
  onJob: (listener) => {
    const jobs = new Channel<PrintRequest>()
    jobs.onmessage = listener
    void invoke('print_listen', { channel: jobs })
  },
  ready: (result) => void invoke('print_ready', { result }),
}
