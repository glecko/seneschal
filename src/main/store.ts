import {
  STATE, assignPaths, isCampaignFile, isMediaFile, isOwnFile, readCampaign, readDoc, reconcile, renderFile, sameDoc, withSummons, writeCampaign,
  type Doc, type Paths, type Problem, type Read,
} from '../core/files/campaign'
import { asideOf, withAside } from '../core/files/aside'
import { History, type SavedHistory } from '../core/history'
import type { AppState, Id } from '../core/model'
import type { Action, RollD10 } from '../core/reducer'
import { slug, unique } from '../core/text'
import { addFile, basename, call, exists, join, listFiles, listFolders, makeFolder, readIfThere, readJson, readTexts, sha256, watchFolder, writeAtomically } from './shell'

/** Changes are on disk this soon after they are made. */
const SAVE_AFTER = 300
/** A pull writes many files; this waits for it to be quiet. */
const READ_AFTER = 300
const RETRY_AFTER = 2000

interface Scan {
  texts: Map<string, string>
  media: string[]
}

/** The campaign that is open: its state in memory, its files, and the way between both. */
export class Store {
  readonly history: History
  problems: Problem[] = []
  /** Files that changed on disk while I had edits of my own in them: path to my version. */
  readonly conflicts = new Map<string, string>()
  saveFailed = false

  /** Every text exactly as it is on disk. */
  #texts = new Map<string, string>()
  /** The last version that made sense of each file. */
  #good = new Map<string, string>()
  #media: string[] = []
  #paths: Paths = new Map()
  /** What the texts on disk say. */
  #saved = new Map<string, Doc>()
  #stamps = new Map<string, { stamp: string; text: string }>()
  #missing = new Set<string>()
  /** What was kept aside of the minigames the last time. */
  #aside = ''
  #unwatch: (() => void) | null = null
  #saveTimer: number | null = null
  #readTimer: number | null = null
  /** When the clock of the turns was at zero. */
  #zero = Date.now()

  constructor(
    readonly folder: string,
    /** Where undo, unsolved conflicts and what is said of the minigames at the table are kept, outside the campaign. */
    private readonly privateFolder: string,
    d10: RollD10,
    private readonly onChange: () => void,
    /** Takes a file out of the campaign in a way that can be recovered by hand. */
    private readonly discard: (file: string) => void,
  ) {
    call('tidy', { path: folder })
    const { texts, media } = this.#scan()
    this.#texts = texts
    this.#media = media
    const read = this.#read(texts)
    this.#paths = read.paths
    this.#saved = writeCampaign(read.state, read.paths)
    this.history = new History(withAside(read.state, readJson(join(privateFolder, 'minigames.json'))), d10, () => Math.floor(this.clock() / 1000))
    this.#resumeClock()
    this.#aside = JSON.stringify(asideOf(this.state))

    const undo = readJson(join(privateFolder, 'undo.json')) as (SavedHistory & { hash: string }) | undefined
    if (undo?.hash === this.#hash()) this.history.restore(undo)
    const conflicts = readJson(join(privateFolder, 'conflicts.json')) as Record<string, string> | undefined
    for (const [path, mine] of Object.entries(conflicts ?? {})) if (texts.get(path) !== mine) this.conflicts.set(path, mine)

    try {
      this.#unwatch = watchFolder(folder, () => this.#readSoon())
    } catch {
      // Some network folders cannot be watched. They are still read whenever the window is focused.
    }
  }

  get state(): AppState {
    return this.history.state
  }

  /** Milliseconds of the clock that times the turns. A turn left halfway by closing the app starts to count again. */
  clock(): number {
    if (Date.now() - this.#zero < this.#began) this.#resumeClock()
    return Date.now() - this.#zero
  }

  get #began(): number {
    return (this.state.live.combat?.began ?? 0) * 1000
  }

  #resumeClock(): void {
    this.#zero = Date.now() - this.#began
  }

  /** The text of a file as it is on disk. */
  text(path: string): string {
    return this.#texts.get(path) ?? ''
  }

  /** The rules have changed, and with them the creatures that they give to every campaign. */
  renewSummons(): void {
    const { campaign, live } = this.state
    this.history.state = reconcile({ campaign: { ...campaign, npcs: withSummons(campaign.npcs) }, live })
  }

  mediaFile(file: string): string | undefined {
    return isMediaFile(`media/${file}`) && !file.split(/[\\/]/).includes('..') ? join(this.folder, 'media', file) : undefined
  }

  /** Adds an image, a video or a song to the campaign and returns its id. */
  addMedia(kind: 'images' | 'videos' | 'music', name: string, extension: string, bytes: Uint8Array<ArrayBuffer>): Id | undefined {
    const folder = join(this.folder, 'media', kind)
    const file = `${unique(slug(name), (n) => exists(join(folder, `${n}.${extension}`)))}.${extension}`
    addFile(join(folder, file), bytes)
    this.refresh()
    return Object.values(this.state.campaign.media).find((m) => m.file === `${kind}/${file}`)?.id
  }

  dispatch(action: Action): void {
    if (action.type === 'page/edit' && action.from !== undefined) {
      const page = this.state.campaign.pages[action.page]
      const now = page && (action.notes ? (page.notes ?? '') : page.body)
      // The paragraph was open while its file changed: my version waits until one of both is chosen.
      if (page && now !== action.from && now !== action.body) {
        const path = this.#paths.get(`${action.notes ? 'notes' : 'page'}:${page.id}`)
        const saved = path === undefined ? undefined : this.#saved.get(path)
        if (path !== undefined && saved) this.#conflict(path, renderFile(path, this.#good.get(path), saved, { data: saved.data, body: action.body }))
        return
      }
    }
    const before = this.state
    this.history.dispatch(action)
    if (this.state !== before) this.#saveSoon()
  }

  undo(): boolean {
    return this.#travel(() => this.history.undo())
  }

  redo(): boolean {
    return this.#travel(() => this.history.redo())
  }

  #travel(go: () => boolean): boolean {
    const done = go()
    if (done) this.#saveSoon()
    return done
  }

  resolveConflict(path: string, keepMine: boolean): void {
    const mine = this.conflicts.get(path)
    if (mine === undefined) return
    this.save()
    if (keepMine) writeAtomically(join(this.folder, path), mine)
    this.conflicts.delete(path)
    this.#keepConflicts()
    this.refresh()
  }

  close(): void {
    this.#unwatch?.()
    this.#unwatch = null
    this.save()
    if (this.#saveTimer) clearTimeout(this.#saveTimer)
    if (this.#readTimer) clearTimeout(this.#readTimer)
    this.#saveTimer = this.#readTimer = null
  }

  // --- Saving -------------------------------------------------------------------------------------

  #saveSoon(after = SAVE_AFTER): void {
    this.#saveTimer ??= self.setTimeout(() => {
      this.#saveTimer = null
      this.save()
    }, after)
  }

  /** Files whose contents are not what the state says, with what they should say. */
  #pending(): [string, Doc][] {
    this.#paths = assignPaths(this.state, this.#paths, this.#texts.keys())
    return [...writeCampaign(this.state, this.#paths)].filter(([path, doc]) => !sameDoc(this.#saved.get(path), doc))
  }

  /** Files of something that was deleted here and has not been touched since. */
  #deleted(): string[] {
    const wanted = new Set(writeCampaign(this.state, this.#paths).keys())
    const spared = new Set([...this.problems.map((p) => p.path), ...this.conflicts.keys()])
    return [...this.#saved.keys()].filter((path) => isOwnFile(path) && !wanted.has(path) && !spared.has(path))
  }

  /** Writes what changed. A file that could not be read is never written. */
  save(): void {
    const locked = new Set(this.problems.map((p) => p.path))
    const pending = this.#pending().filter(([path]) => !locked.has(path))
    // Somebody wrote in one of these files and nobody has told us yet.
    const deleted = this.#deleted()
    const touched = [...pending.map(([path]) => path), ...deleted]
    const onDisk = readTexts(touched.map((path) => join(this.folder, path)))
    if (touched.some((path, i) => (onDisk[i] ?? undefined) !== this.#texts.get(path))) return this.refresh()
    const failedBefore = this.saveFailed
    this.saveFailed = false
    for (const [path, doc] of pending) {
      try {
        const text = renderFile(path, this.#texts.get(path), this.#saved.get(path), doc)
        writeAtomically(join(this.folder, path), text)
        this.#texts.set(path, text)
        this.#good.set(path, text)
        this.#saved.set(path, doc)
      } catch {
        this.saveFailed = true
      }
    }
    for (const path of deleted) {
      this.discard(join(this.folder, path))
      this.#texts.delete(path)
      this.#saved.delete(path)
    }
    if (this.saveFailed) this.#saveSoon(RETRY_AFTER)
    else {
      const aside = JSON.stringify(asideOf(this.state))
      const changed = aside !== this.#aside
      if (changed) this.#keepPrivately('minigames.json', asideOf(this.state))
      this.#aside = aside
      if (changed || pending.length + deleted.length > 0) this.#keepPrivately('undo.json', { hash: this.#hash(), ...this.history.saved })
    }
    if (this.saveFailed !== failedBefore) this.onChange()
  }

  #hash(): string {
    return sha256([...this.#texts.keys()].sort().map((path) => `${path}\0${this.#texts.get(path)}\0`).join(''))
  }

  #keepPrivately(name: string, data: unknown): void {
    try {
      writeAtomically(join(this.privateFolder, name), JSON.stringify(data))
    } catch {
      // Losing the undo history is not worth interrupting a session.
    }
  }

  #conflict(path: string, mine: string): void {
    this.conflicts.set(path, mine)
    this.#keepConflicts()
    this.onChange()
  }

  #keepConflicts(): void {
    this.#keepPrivately('conflicts.json', Object.fromEntries(this.conflicts))
  }

  // --- Reading ------------------------------------------------------------------------------------

  #readSoon(after = READ_AFTER): void {
    if (this.#readTimer) clearTimeout(this.#readTimer)
    this.#readTimer = self.setTimeout(() => {
      this.#readTimer = null
      this.refresh()
    }, after)
  }

  #scan(): Scan {
    let files: [string, string][]
    try {
      files = listFiles(this.folder)
    } catch {
      // The folder itself is gone, or a part of it is being replaced: what is known stays.
      return { texts: new Map(this.#texts), media: this.#media }
    }
    const media = files.map(([path]) => path).filter(isMediaFile).sort()
    const campaign = files.filter(([path]) => !isMediaFile(path) && isCampaignFile(path))
    const changed = campaign.filter(([path, stamp]) => this.#stamps.get(path)?.stamp !== stamp)
    const read = readTexts(changed.map(([path]) => join(this.folder, path)))
    changed.forEach(([path, stamp], i) => {
      const text = read[i] ?? undefined
      if (text === undefined) this.#stamps.delete(path)
      else this.#stamps.set(path, { stamp, text })
    })
    return { texts: new Map(campaign.flatMap(([path]) => (this.#stamps.has(path) ? [[path, this.#stamps.get(path)!.text]] : []))), media }
  }

  /** Reads the texts. Whatever cannot be read now keeps the last version that could, so that a session goes on. */
  #read(texts: Map<string, string>, mine?: Map<string, string>): Read {
    const name = basename(this.folder)
    const first = readCampaign(texts, this.#media, name)
    const broken = new Set(first.problems.map((p) => p.path))
    for (const [path, text] of texts) if (!broken.has(path)) this.#good.set(path, text)
    this.problems = first.problems
    const usable = new Map([...texts, ...(mine ?? [])])
    for (const { path, kind } of first.problems) {
      const good = this.#good.get(path)
      if (kind !== 'duplicate' && good !== undefined && !mine?.has(path)) usable.set(path, good)
    }
    return broken.size > 0 || mine ? readCampaign(usable, this.#media, name) : first
  }

  /** Looks at the folder and takes in whatever changed there, keeping the edits that are not saved yet. */
  refresh(): void {
    const { texts, media } = this.#scan()
    // Git deletes a file before writing it anew. It is only taken for deleted if it is still missing a moment later.
    const gone = [...this.#texts.keys()].filter((path) => !texts.has(path))
    const unsure = gone.filter((path) => !this.#missing.has(path))
    for (const path of unsure) texts.set(path, this.#texts.get(path)!)
    this.#missing = new Set(gone)
    if (unsure.length > 0) this.#readSoon(1000)

    const changed = new Set([...this.#texts.keys(), ...texts.keys()].filter((path) => this.#texts.get(path) !== texts.get(path)))
    const mediaChanged = media.join('\n') !== this.#media.join('\n')
    if (changed.size === 0 && !mediaChanged) return

    const mine = new Map<string, string>()
    for (const [path, doc] of this.#pending()) {
      const text = renderFile(path, this.#good.get(path), this.#saved.get(path), doc)
      const theirs = texts.get(path)
      if (!changed.has(path) || theirs === undefined) mine.set(path, text)
      else if (theirs !== text) this.conflicts.set(path, text)
    }
    for (const [path, text] of this.conflicts) if (texts.get(path) === text) this.conflicts.delete(path)
    /** What was deleted here stays deleted, unless somebody has just written in it. */
    const deleted = this.#deleted().filter((path) => !changed.has(path))

    this.#texts = texts
    this.#media = media
    const onDisk = this.#read(texts)
    const { state, paths } = mine.size + deleted.length > 0 ? this.#withMine(new Map([...texts].filter(([path]) => !deleted.includes(path))), mine) : onDisk
    this.#saved = writeCampaign(onDisk.state, onDisk.paths)
    this.#paths = paths

    // What the players see and hear is not decided by a file that changed.
    const { tv, music, combat } = this.state.live
    const image = combat?.image ?? null
    const live = { ...state.live, tv, music, combat: state.live.combat && { ...state.live.combat, image } }
    if (changed.has(STATE)) this.history.clear()
    // The files do not say what has happened in the minigames, nor what is half written.
    this.history.state = withAside(reconcile({ campaign: state.campaign, live }), asideOf(this.state))
    if (changed.has(STATE)) this.#resumeClock()

    this.#keepConflicts()
    this.#saveSoon()
    this.onChange()
  }

  #withMine(texts: Map<string, string>, mine: Map<string, string>): Read {
    const { problems } = this
    const read = this.#read(texts, mine)
    this.problems = problems
    return read
  }
}

// --- Campaign folders -----------------------------------------------------------------------------

const GIT_ATTRIBUTES = `* text=auto eol=lf

${['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'mp3', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'wav', 'flac', 'mp4', 'pdf']
  .map((extension) => `*.${extension} filter=lfs diff=lfs merge=lfs -text\n`)
  .join('')}`

export interface CampaignFolder {
  folder: string
  name: string
}

/** The campaigns inside a folder: those with a campaign.yaml. */
export function listCampaigns(root: string): CampaignFolder[] {
  return listFolders(root).flatMap((name) => {
    const folder = join(root, name)
    const text = readIfThere(join(folder, 'campaign.yaml'))
    if (text === undefined) return []
    try {
      return [{ folder, name: String(readDoc('campaign.yaml', text).data['name'] ?? name) }]
    } catch {
      return [{ folder, name }]
    }
  })
}

/** Writes a campaign in a new folder inside `root`, and returns it. */
export function createCampaign(root: string, state: AppState): string {
  const folder = join(root, unique(slug(state.campaign.name), (name) => exists(join(root, name))))
  const paths = assignPaths(state, new Map())
  for (const [path, doc] of writeCampaign(state, paths)) writeAtomically(join(folder, path), renderFile(path, undefined, undefined, doc))
  for (const part of ['images', 'music']) makeFolder(join(folder, 'media', part))
  const attributes = join(root, '.gitattributes')
  if (!exists(attributes)) writeAtomically(attributes, GIT_ATTRIBUTES)
  return folder
}
