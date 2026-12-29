import { printImages, printJobs, sizeName, type PrintItem, type PrintJob } from '../core/print'
import { unique } from '../core/text'
import type { PrintReady, PrintRequest, PrintResult } from '../bridge/api'
import { es } from '../ui/strings'
import { ask, exists, join, makeFolder } from './shell'

/** A name that Windows accepts. */
const fileName = (title: string): string => title.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 100) || 'Seneschal'

type Draft = PrintRequest extends infer R ? (R extends unknown ? Omit<R, 'id'> : never) : never

/** One line of the order: what to ask the shop for. */
function orderRow(file: string, { items, cards }: PrintJob, pages: number): string[] {
  const { width, height, bleed, mono, twoSided, copies, paper } = items[0]!.print
  const { order } = es.print
  const known = sizeName(width, height)
  const exact = `${width} × ${height} mm`
  const size = `${known?.startsWith('A') ? `${known} (${exact})` : exact}${bleed ? order.bleed : ''}`
  return [
    file, cards ? order.cards(sizeName(cards.width, cards.height) ?? `${cards.width} × ${cards.height} mm`, width, height) : size,
    order.pages(pages), mono ? order.mono : order.colour, order.sides(twoSided), String(cards ? 1 : copies), paper,
  ]
}

/** Writes one PDF for each job, and the order, in a new folder inside `parent`. */
export async function exportPrints(
  parent: string, title: string, items: PrintItem[], imageUrl: (id: string) => string | undefined,
  /** Once every image has its address. */
  onImages: () => void,
): Promise<PrintResult> {
  let next = 0
  const draw = (path: string, draft: Draft, width: number, height: number) => ask<PrintReady>('print/draw', { path, width, height }, { ...draft, id: next++ })

  try {
    await ask('print/open')
    const folder = join(parent, unique(fileName(title), (name) => exists(join(parent, name))))
    makeFolder(folder)
    const names = new Set<string>([es.print.order.file])
    const rows: string[][] = []
    const troubles: PrintResult['troubles'] = []
    for (const job of printJobs(items, es.print.cardsTitle)) {
      const images = Object.fromEntries(job.items.flatMap(printImages).flatMap((id) => (imageUrl(id) ? [[id, imageUrl(id)!]] : [])))
      onImages()
      const name = unique(fileName(job.title), (n) => names.has(n.toLowerCase()))
      names.add(name.toLowerCase())
      const { pages, overflow, missing } = await draw(join(folder, `${name}.pdf`), { kind: 'job', job, images }, job.width, job.height)
      rows.push(orderRow(`${name}.pdf`, job, pages))
      if (overflow) troubles.push({ title: job.title, kind: 'overflow' })
      if (missing) troubles.push({ title: job.title, kind: 'missing' })
    }
    await draw(join(folder, `${es.print.order.file}.pdf`), { kind: 'order', title, rows, images: {} }, 210, 297)
    return { folder, files: rows.length, troubles }
  } finally {
    await ask('print/close')
  }
}
