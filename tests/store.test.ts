import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../src/main/store'
import { loadRules, textsOf } from './load'

/** The shell with the files of this PC. */
vi.mock('../src/main/shell', () => {
  const textOf = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null)
  return {
    join: (...parts: string[]) => join(...parts), basename: (path: string) => path.split(/[\\/]/).at(-1)!, call: () => null, addFile: () => {},
    readTexts: (paths: string[]) => paths.map(textOf), readIfThere: (path: string) => textOf(path) ?? undefined,
    readJson: (path: string) => JSON.parse(textOf(path) ?? 'null') ?? undefined,
    listFiles: (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
      const path = join(e.parentPath, e.name)
      return [path.slice(folder.length + 1).replaceAll('\\', '/'), `${statSync(path).mtimeMs}:${statSync(path).size}`]
    }),
    exists: existsSync, listFolders: () => [], makeFolder: () => {}, watchFolder: () => () => {},
    writeAtomically: (path: string, text: string) => (mkdirSync(dirname(path), { recursive: true }), writeFileSync(path, text)),
    sha256: (text: string) => createHash('sha256').update(text).digest('hex'),
  }
})

const KAUNAS = 'castillo-de-kaunas'
let folder: string

const open = () => new Store(join(folder, 'campaign'), join(folder, 'private'), () => 5, () => {}, () => {})
const running = (store: Store) => store.state.live.minigames[KAUNAS]!
const stateFile = () => join(folder, 'campaign', 'state.json')

beforeAll(() => {
  vi.stubGlobal('self', globalThis)
  loadRules()
})
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'seneschal-'))
  for (const [path, text] of textsOf('lituana')) {
    mkdirSync(dirname(join(folder, 'campaign', path)), { recursive: true })
    writeFileSync(join(folder, 'campaign', path), text)
  }
})
afterEach(() => rmSync(folder, { recursive: true }))

describe('a minigame half played', () => {
  it('goes on after closing the app, with its log, its half written rolls and its undo', () => {
    const store = open()
    store.dispatch({ type: 'minigame/start', minigame: KAUNAS })
    store.dispatch({ type: 'minigame/turn', minigame: KAUNAS })
    store.dispatch({ type: 'minigame/deed', minigame: KAUNAS, deed: 'peones' })
    store.save()
    const file = readFileSync(stateFile(), 'utf8')
    store.dispatch({ type: 'minigame/roll', minigame: KAUNAS, field: 'suerte', text: '7' })
    store.close()
    // What is written of a roll changes no file of the campaign.
    expect(readFileSync(stateFile(), 'utf8')).toBe(file)
    expect(file).not.toMatch(/"(log|open|dice)"/)

    const again = open()
    expect(running(again)).toEqual(running(store))
    expect(running(again).sheet.dice).toEqual({ suerte: '7' })
    expect([again.undo(), again.undo(), again.undo()]).toEqual([true, true, true])
    expect([running(again).turn, running(again).log]).toEqual([1, []])
    again.close()
  })

  it('keeps its log when another file changes, and lets go of it when the game itself has gone on elsewhere', () => {
    const store = open()
    store.dispatch({ type: 'minigame/start', minigame: KAUNAS })
    store.dispatch({ type: 'minigame/turn', minigame: KAUNAS })
    store.dispatch({ type: 'minigame/roll', minigame: KAUNAS, field: 'suerte', text: '7' })
    store.save()
    const before = running(store)
    const player = join(folder, 'campaign', 'players', 'pakr.md')
    writeFileSync(player, `${readFileSync(player, 'utf8')}\nUna nota de otro PC.\n`)
    store.refresh()
    expect(running(store)).toEqual(before)

    const state = JSON.parse(readFileSync(stateFile(), 'utf8'))
    state.minigames[KAUNAS].turn = 6
    state.minigames[KAUNAS].nextId = 40
    writeFileSync(stateFile(), JSON.stringify(state, null, 2))
    store.refresh()
    expect(running(store)).toMatchObject({ turn: 6, log: [], sheet: { dice: {} } })
    store.close()
  })
})
