// It owns the state. The windows only receive it, and the shell only sees files and names.

import { emptyCampaign, type Problem } from '../core/files/campaign'
import { readAppRules } from '../core/files/rules'
import { markdownClipboard } from '../core/markdownClipboard'
import { MEDIA, isVideo, youtubeOf } from '../core/media'
import { printItem } from '../core/print'
import { appRules, setAppRules } from '../core/rules'
import { imageOf, summonImages } from '../core/summons'
import { buildTvView, turnTime, type TvView } from '../core/tvView'
import type { DmApi, DmSnapshot } from '../bridge/api'
import type { FromWorker, ShellEvent, ToWorker, WorkerMethod } from '../bridge/messages'
import { es } from '../ui/strings'
import { RulesError } from '../../wod_system/src/readRules'
import { exportPrints } from './printShop'
import { ask, basename, call, exists, folderChanged, introduce, join, listFiles, readIfThere, readJson, sha256, watchFolder, writeAtomically } from './shell'
import { Store, createCampaign, listCampaigns } from './store'

const RULES_PATH = 'wod_system/data'
/** Known once the shell answers: where campaigns and rules are, and what this PC remembers. */
let CAMPAIGNS = ''
let RULES = ''
let DATA = ''

let store: Store | null = null
let tv: Extract<ShellEvent, { type: 'tv' }> = { type: 'tv', connected: false, shape: 16 / 9 }

const send = (message: FromWorker) => postMessage(message)

function rollD10(): number {
  const [number] = crypto.getRandomValues(new Uint8Array(1)) as Uint8Array & [number]
  // The last numbers would make some results more likely than others.
  return number < 250 ? 1 + (number % 10) : rollD10()
}

/** Random names for media and turns, so that the TV never receives an id or a file name. Those of videos say that they are one. */
const tokens = new Map<string, string>()
/** The file of each name, as the shell knows it. */
const served = new Map<string, string | null>()
function token(id: string): string {
  let t = tokens.get(id)
  if (!t) {
    const media = store?.state.campaign.media[id]
    t = media && isVideo(media) ? `${crypto.randomUUID()}.mp4` : crypto.randomUUID()
    tokens.set(id, t)
  }
  return t
}

/** Tells the shell where the files are, before anybody asks for them. */
function serveFiles(): void {
  const files = [...tokens].flatMap(([id, t]): [string, string | null][] => {
    const file = (store && mediaPath(store, id)) ?? null
    if (served.get(t) === file) return []
    served.set(t, file)
    return [[t, file]]
  })
  if (files.length > 0) call('tokens', {}, JSON.stringify({ files }))
}

const tvView = (): TvView => (store ? buildTvView(store.state, token, store.clock()) : { mode: 'black' })

function snapshot(): DmSnapshot {
  if (!store) return { open: false, rules: appRules, campaigns: listCampaigns(CAMPAIGNS) }
  const { state, problems, conflicts, saveFailed, folder } = store
  const text = (path: string) => store!.text(path)
  return {
    open: true,
    rules: appRules,
    folder,
    state,
    media: Object.fromEntries([...Object.values(state.campaign.media).filter((m) => m.file), ...summonImages()].map(({ id }) => [id, token(id)])),
    turnTime: turnTime(state, store.clock()),
    tvView: tvView(),
    tvConnected: tv.connected,
    tvShape: tv.shape,
    files: {
      saveFailed,
      problems: [...(rulesProblem ? [rulesProblem] : []), ...problems.map((p) => ({ ...p, text: text(p.path) }))],
      conflicts: [...conflicts].map(([path, mine]) => ({ path, mine, disk: text(path) })),
    },
  }
}

let shown = ''
function broadcast(): void {
  const now = snapshot()
  const view = JSON.stringify(now.open ? now.tvView : tvView())
  serveFiles()
  if (view !== shown) call('tv', {}, (shown = view))
  send({ type: 'snapshot', snapshot: now })
}

// --- Rules --------------------------------------------------------------------------------------

/** A mistake made while editing the rules. The ones that worked stay in force. */
let rulesProblem: (Problem & { text: string }) | null = null

function ruleText(file: string): string {
  const text = readIfThere(join(RULES, file))
  if (text === undefined) throw new Error(`${file} cannot be read`)
  return text
}
const summonFiles = () => listFiles(join(RULES, 'summons')).map(([name]) => `summons/${name}`)

/** Returns false, and says why, when the files make no sense. */
function loadRules(): boolean {
  try {
    setAppRules(readAppRules(ruleText, summonFiles()))
    rulesProblem = null
    return true
  } catch (error) {
    if (!(error instanceof RulesError)) throw error
    rulesProblem = { path: `${RULES_PATH}/${error.file}`, kind: 'unreadable', line: error.line, detail: error.field, text: ruleText(error.file) }
    return false
  }
}

function watchRules(): void {
  let timer: number | undefined
  watchFolder(RULES, () => {
    clearTimeout(timer)
    timer = self.setTimeout(() => {
      try {
        if (loadRules()) store?.renewSummons()
      } catch {
        // An editor is in the middle of replacing a file. It will be told again.
        return
      }
      broadcast()
    }, 200)
  })
}

// --- Campaign -----------------------------------------------------------------------------------

/** What this PC remembers. It never goes into the campaign folder. */
interface LocalSettings {
  /** Folder name of the campaign that was open last. */
  campaign: string | null
  /** Where the last folder for the print shop went. */
  prints?: string
}

const settingsFile = () => join(DATA, 'settings.json')
let settings: LocalSettings = { campaign: null }

function readSettings(): LocalSettings {
  const { campaign, prints } = (readJson(settingsFile()) ?? {}) as Partial<LocalSettings>
  return { campaign: campaign ? basename(campaign) : null, prints }
}

function remember(change: Partial<LocalSettings>): void {
  Object.assign(settings, change)
  writeAtomically(settingsFile(), JSON.stringify(settings))
}

function closeCampaign(): void {
  store?.close()
  store = null
  tokens.clear()
  served.clear()
  call('tokens', {}, JSON.stringify({ clear: true, files: [] }))
}

/** At once: if it took its time, it could take away the same file written anew after an undo. */
function discard(path: string): void {
  try {
    call('trash', { path })
  } catch {
    // It is still there, so it comes back as soon as the folder is read.
    self.setTimeout(() => store?.refresh())
  }
}

function openCampaign(folder: string): void {
  closeCampaign()
  const own = sha256(folder.toLowerCase()).slice(0, 16)
  store = new Store(folder, join(DATA, 'campaigns', own), rollD10, broadcast, discard)
}

/** By what the file says it is, not by its name. */
function mediaType(bytes: Uint8Array): { kind: 'images' | 'videos' | 'music'; extension: string } | undefined {
  const start = String.fromCharCode(...bytes.subarray(0, 12))
  const types: [RegExp, 'images' | 'videos' | 'music', string][] = [
    [/^\x89PNG/, 'images', 'png'], [/^\xff\xd8\xff/, 'images', 'jpg'], [/^GIF8/, 'images', 'gif'], [/^RIFF[^]{4}WEBP/, 'images', 'webp'],
    [/^[^]{4}ftypavif/, 'images', 'avif'],
    [/^(?:ID3|\xff[\xe2-\xff])/, 'music', 'mp3'], [/^OggS/, 'music', 'ogg'], [/^fLaC/, 'music', 'flac'], [/^RIFF[^]{4}WAVE/, 'music', 'wav'],
    [/^[^]{4}ftypM4A/, 'music', 'm4a'], [/^[^]{4}ftyp(?:iso|mp4|avc|M4V|MSNV|dash)/, 'videos', 'mp4'],
  ]
  const found = types.find(([pattern]) => pattern.test(start))
  return found && { kind: found[1], extension: found[2] }
}

const IMAGE_MIME: Readonly<Record<string, string | undefined>> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
}

/** Where the file of an image, a video or a song is: in the campaign or, for the creatures of the rules, with them. */
function mediaPath(campaign: Store, id: string): string | undefined {
  const own = campaign.state.campaign.media[id]
  const file = own ? own.file : imageOf(campaign.state.campaign, id)?.file
  return file && (own ? campaign.mediaFile(file) : join(RULES, file))
}

function clipboardImage(campaign: Store, id: string): string {
  const image = imageOf(campaign.state.campaign, id)
  const file = image?.kind === 'image' && !isVideo(image) && mediaPath(campaign, id)
  const mime = file && IMAGE_MIME[/\.\w+$/.exec(file)?.[0].toLowerCase() ?? '']
  if (!file || !mime) throw new Error(`Image is no longer available: ${id}`)
  const bytes = call<string>('base64', { path: file })
  if (!bytes) throw new Error(`Image is empty: ${id}`)
  return `data:${mime};base64,${bytes}`
}

// --- What the page asks for -----------------------------------------------------------------------

let printing = false
let lastPrints: string | undefined

const methods: Pick<DmApi, WorkerMethod> = {
  get: async () => {
    const now = snapshot()
    serveFiles()
    return now
  },
  dispatch: async (action) => {
    const before = action.type === 'mini' ? store?.state.live.party[action.target]?.resolucion : undefined
    store?.dispatch(action)
    broadcast()
    if (action.type === 'mini' && store) {
      const player = store.state.campaign.players.find(({ id }) => id === action.target)
      const after = store.state.live.party[action.target]?.resolucion
      if (player && before !== undefined && after !== undefined && after > before) return { miniAward: after - before, name: player.name }
    }
    return undefined
  },
  undo: async () => {
    const done = store?.undo() ?? false
    broadcast()
    return done
  },
  redo: async () => {
    const done = store?.redo() ?? false
    broadcast()
    return done
  },
  toggleTv: async () => void (await ask('toggleTv')),
  resolve: async (path, keepMine) => {
    store?.resolveConflict(path, keepMine)
    broadcast()
  },
  open: async (folder) => {
    // Only one of those that were offered.
    if (!listCampaigns(CAMPAIGNS).some((c) => c.folder === folder)) return
    openCampaign(folder)
    remember({ campaign: basename(folder) })
    broadcast()
  },
  close: async () => {
    closeCampaign()
    remember({ campaign: null })
    broadcast()
  },
  create: async (name) => {
    const folder = createCampaign(CAMPAIGNS, emptyCampaign(name, es.welcome.firstSession))
    openCampaign(folder)
    remember({ campaign: basename(folder) })
    broadcast()
  },
  openLink: async (url) => {
    if (/^https?:\/\//.test(url)) await ask('openLink', { url })
  },
  videoTitle: async (url) => {
    const video = youtubeOf(url)?.video
    if (!video) return null
    try {
      const about = encodeURIComponent(`https://www.youtube.com/watch?v=${video}`)
      const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${about}`, { credentials: 'omit', signal: AbortSignal.timeout(3000) })
      const { title } = (await response.json()) as { title?: unknown }
      return typeof title === 'string' && title.trim() ? title.trim() : null
    } catch {
      // Without a connection, or a video that YouTube says nothing about.
      return null
    }
  },
  copyText: async (id) => {
    const campaignStore = store
    const pages = campaignStore?.state.campaign.pages
    if (!campaignStore || !pages || !Object.hasOwn(pages, id)) throw new Error('Text is no longer available')
    const images = new Map<string, string | undefined>()
    let incomplete = false
    const { html, text } = markdownClipboard(pages[id]!.body, (image) => {
      if (!images.has(image)) {
        try {
          images.set(image, clipboardImage(campaignStore, image))
        } catch (error) {
          console.error('Could not copy image', image, error)
          images.set(image, undefined)
          incomplete = true
        }
      }
      return images.get(image)
    })
    if (incomplete && !html.trim()) throw new Error('No content could be copied')
    await ask('copy', {}, { html, text })
    return { incomplete }
  },
  addMedia: async (name, data) => {
    const bytes = new Uint8Array(data)
    const type = mediaType(bytes)
    const id = type && store?.addMedia(type.kind, name, type.extension, bytes)
    broadcast()
    return id ?? null
  },
  print: async (title, ids) => {
    if (!store || printing) return null
    const { media, pages } = store.state.campaign
    const items = ids.flatMap((id) => (pages[id]?.kind === 'printable' ? [printItem(pages[id])] : []))
    printing = true
    try {
      const start = settings.prints && exists(settings.prints) ? settings.prints : undefined
      const parent = await ask<string | null>('chooseFolder', { title: es.print.choose, button: es.print.here, start })
      if (!parent) return null
      remember({ prints: parent })
      const result = await exportPrints(parent, title, items, (id) => media[id]?.file && `${MEDIA}/${token(id)}?print`, serveFiles)
      lastPrints = result.folder
      return result
    } finally {
      printing = false
    }
  },
  openPrints: async () => {
    if (lastPrints) await ask('openFolder', { path: lastPrints })
  },
}

// --- Life -----------------------------------------------------------------------------------------

function start(): void {
  const { root, data } = call<{ root: string; data: string }>('start')
  CAMPAIGNS = join(root, 'campaigns')
  RULES = join(root, RULES_PATH)
  DATA = data
  settings = readSettings()
  if (!loadRules()) {
    const { path, line, detail } = rulesProblem!
    const text = [path, es.files.unreadable, line && es.files.line(line), detail && es.files.field(detail)].filter(Boolean).join('\n')
    return void ask('fail', { title: es.app, text })
  }
  watchRules()
  const last = settings.campaign && join(CAMPAIGNS, settings.campaign)
  if (last && exists(join(last, 'campaign.yaml'))) {
    try {
      openCampaign(last)
    } catch (error) {
      // It can still be chosen again by hand.
      console.error(error)
      closeCampaign()
    }
  }
}

function hear(event: ShellEvent): void {
  if (event.type === 'tv') {
    if (event.connected === tv.connected && event.shape === tv.shape) return
    tv = event
    broadcast()
  } else if (event.type === 'changed') folderChanged(event.folder)
  // In case the folder cannot be watched, as on some network drives.
  else if (event.type === 'focus') store?.refresh()
  else if (event.type === 'closing') {
    try {
      store?.close()
    } finally {
      call('closed')
    }
  }
}

onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'start') {
    introduce(data.word)
    start()
  } else if (data.type === 'event') hear(data.event)
  else {
    const { id, method, args } = data
    const run = methods[method] as (...args: unknown[]) => Promise<unknown>
    run(...args).then(
      (result) => send({ type: 'answer', id, result }),
      (error: unknown) => send({ type: 'answer', id, error: String(error) }),
    )
  }
}
