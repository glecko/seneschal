/** What the worker asks of the shell, which is `src/tauri/src/calls.rs`. */

const ADDRESS = 'http://core.localhost'
/** Without it the shell does not answer. */
let word = ''
export const introduce = (given: string): void => void (word = given)

type Args = Record<string, unknown>
const address = (what: string, args: Args) => `${ADDRESS}/${what}?${new URLSearchParams({ word, args: JSON.stringify(args) })}`

/** Waits for the answer, as with the files of any program: nothing else happens in the state in the meantime. */
export function call<Result = null>(what: string, args: Args = {}, body?: string | Uint8Array<ArrayBuffer>): Result {
  const request = new XMLHttpRequest()
  request.open('POST', address(what, args), false)
  request.send(body)
  const answer: unknown = JSON.parse(request.responseText)
  if (request.status !== 200) throw new Error(`${what}: ${String(answer)}`)
  return answer as Result
}

/** For what takes long or depends on somebody. */
export async function ask<Result = null>(what: string, args: Args = {}, body?: unknown): Promise<Result> {
  const response = await fetch(address(what, args), { method: 'POST', body: JSON.stringify(body) })
  const answer: unknown = await response.json()
  if (!response.ok) throw new Error(`${what}: ${String(answer)}`)
  return answer as Result
}

// --- Files ----------------------------------------------------------------------------------------

/** Paths as Windows writes them. */
export const join = (...parts: string[]): string => parts.join('\\').replaceAll('/', '\\')
export const basename = (path: string): string => path.split(/[\\/]/).at(-1)!

export const readTexts = (paths: string[]): (string | null)[] => (paths.length === 0 ? [] : call('read', { paths }))
export const readIfThere = (path: string): string | undefined => readTexts([path])[0] ?? undefined
export const readJson = (path: string): unknown => {
  try {
    return JSON.parse(readIfThere(path) ?? '')
  } catch {
    return undefined
  }
}
/** Everything in a folder and those inside it, but what is hidden: its path from there, and a stamp that changes with it. */
export const listFiles = (folder: string): [path: string, stamp: string][] => call('list', { path: folder })
export const listFolders = (folder: string): string[] => call('folders', { path: folder })
export const exists = (path: string): boolean => call('exists', { path })
export const makeFolder = (path: string): void => call('folder', { path })
/** Either the old contents or the new ones, never half a file. */
export const writeAtomically = (path: string, text: string): void => call('write', { path }, text)
export const addFile = (path: string, bytes: Uint8Array<ArrayBuffer>): void => call('add', { path }, bytes)
/** Of all the texts, one after another. */
export const sha256 = (text: string): string => call('hash', {}, text)

const watchers = new Map<string, () => void>()
/** Throws when the folder cannot be watched. */
export function watchFolder(path: string, onChange: () => void): () => void {
  call('watch', { path })
  watchers.set(path, onChange)
  return () => {
    watchers.delete(path)
    call('unwatch', { path })
  }
}
export const folderChanged = (path: string): void => watchers.get(path)?.()
