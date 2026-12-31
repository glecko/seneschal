import { beforeAll, describe, expect, it } from 'vitest'
import { STATE, writeCampaign } from '../src/core/files/campaign'
import { asideOf, withAside } from '../src/core/files/aside'
import { parseYaml } from '../src/core/files/yaml'
import { boardOf, allows } from '../src/core/minigames/engine'
import { minigameOnTv } from '../src/core/minigames/onTv'
import { placesFor } from '../src/core/minigames/playing'
import { readGame } from '../src/core/minigames/read'
import { simulate } from '../src/core/minigames/simulate'
import { percentOf, splitAt } from '../src/core/minigames/split'
import { fieldsIn } from '../src/core/minigames/step'
import type { AppState, Id } from '../src/core/model'
import { imageOnTv } from '../src/core/tv'
import { buildTvView } from '../src/core/tvView'
import { Table, load, loadRules, textsOf } from './load'

const KAUNAS = 'castillo-de-kaunas'
const MINERVA = 'asedio-de-minerva'
let lituana: AppState
let albigense: AppState

beforeAll(() => {
  loadRules()
  for (const campaign of ['lituana', 'albigense']) expect(load(campaign).problems).toEqual([])
  lituana = load('lituana').state
  albigense = load('albigense').state
})

/** The castle with everything settled, and only what each test says left to the dice. */
function castle(who: Id[] = []): Table {
  const table = new Table(lituana, KAUNAS)
  table.set({ mason: 3, cantero: 3, carpintero: 3, vidriero: 0, herrero: 0, sueldo_mason: 6, sueldo_cantero: 5, sueldo_carpintero: 5, trabajo: 250, peones: 20, moral: 10, tesoro: 3000, impuestos: 600 })
  table.do({ type: 'minigame/who', minigame: KAUNAS, roll: 'alimentarse', players: who }, { type: 'minigame/roll', minigame: KAUNAS, field: 'suerte', text: '4' })
  return table
}

/** The city with a garrison that is easy to count, and nobody outside but those who assault it. */
function siege(): Table {
  const table = new Table(albigense, MINERVA)
  table.set({
    'ciudad.caballeros': 20, 'ciudad.sargentos': 40, 'ciudad.routiers': 30, 'ciudad.almogavares': 20, 'ciudad.arcos': 0, 'ciudad.ballestas': 0,
    e_caballeros: 150, e_sargentos: 300, e_routiers: 250, torre: 1, tomadas: 0, linea: 0,
  })
  return table
}

/** What has to be rolled for something done in a place: how many dice, and at what difficulty. */
function diceFor(table: Table, id: string, place: string): Record<string, number[]> {
  const { game, running, values } = table.playing
  const deed = game.deeds.find((d) => d.id === id)!
  return Object.fromEntries(fieldsIn(game, { turn: running.turn, values }, { deed, place }, { dice: {}, who: {} }, () => []).map((f) => [f.key, [f.dice, f.difficulty]]))
}
const valuesIn = (table: Table, place: string, ...ids: string[]) => ids.map((id) => table.value(`${place}.${id}`))

/** What the players read of the wall that is being defended. */
const defended = (table: Table): string[] => {
  const { groups } = minigameOnTv(table.playing)
  const read = (name: RegExp) => groups.filter((g) => g.name !== 'Torre de Termenet').flatMap((g) => g.items).filter((i) => name.test(i.name))
  const word = (shown: object) => ('text' in shown ? String(shown.text) : '')
  return [...read(/^Defendemos/).map((i) => word(i.shown)), ...read(/^Muralla/).map((i) => `${i.name}: ${word(i.shown)}`)]
}

describe('a turn', () => {
  it('builds, pays and tires in Kaunas', () => {
    const table = castle()
    table.do({ type: 'minigame/turn', minigame: KAUNAS })
    // 20 labourers at full morale under masters of level 3, and 4 of luck.
    expect(table.value('obra')).toBe(24)
    // 14 days of masters at 16 a day, and of labourers at 2 each. Nobody collected the tithe.
    expect(table.value('tesoro')).toBe(3000 - 14 * 16 - 28 * 20)
    expect(table.value('moral')).toBe(10)
  })

  it('eats, burns and pays in Minerve', () => {
    const table = siege()
    table.set({ 'ciudad.comida': 50000, madera: 15000, denarios: 9000, civiles: 350, 'ciudad.milicia': 150 })
    table.do({ type: 'minigame/turn', minigame: MINERVA })
    expect(table.value('ciudad.comida')).toBe(50000 - 610)
    expect(table.value('madera')).toBe(15000 - 5 * 610)
    expect(table.value('denarios')).toBe(9000 - 8 * 20 - 7 * 40 - 5 * 50)
  })

  it('moves the calendar, says what was done, and is undone in one step', () => {
    const table = castle()
    const { today } = table.state.live.calendar
    table.do({ type: 'calendar/sentence', day: today + 2, text: 'Boda en Trakai' })
    const before = table.state
    table.do({ type: 'minigame/turn', minigame: KAUNAS })
    const { calendar } = table.state.live
    expect(calendar.today).toBe(today + 14)
    expect(calendar.sentences[today + 1]).toBe('El castillo de Kaunas, quincena 1')
    expect(calendar.sentences[today + 13]).toBe('El castillo de Kaunas, quincena 1')
    expect(calendar.sentences[today + 2]).toBe('Boda en Trakai')
    expect(calendar.sentences[today + 14]).toBeUndefined()
    table.history.undo()
    expect(table.state.live.calendar).toEqual(before.live.calendar)
    expect(table.state.live.minigames).toEqual(before.live.minigames)
  })
})

describe('rolls', () => {
  it('stop everything while something impossible is written', () => {
    const table = castle()
    table.do({ type: 'minigame/roll', minigame: KAUNAS, field: 'suerte', text: '15' })
    const before = table.state
    table.do({ type: 'minigame/turn', minigame: KAUNAS })
    expect(table.state).toBe(before)
    table.do({ type: 'minigame/roll', minigame: KAUNAS, field: 'suerte', text: '9' }, { type: 'minigame/turn', minigame: KAUNAS })
    expect(table.playing.running.turn).toBe(2)

    table.deed('peones', undefined, { 'labia:roland': 'x' }, { labia: ['roland'] })
    expect(table.playing.running.open).toHaveLength(1)
  })

  it('are thrown by the app when they are empty, and it says so', () => {
    const table = castle()
    table.do({ type: 'minigame/roll', minigame: KAUNAS, field: 'suerte', text: '' }, { type: 'minigame/turn', minigame: KAUNAS })
    expect(table.playing.running.log.at(-1)!.rolls).toEqual([{ name: 'Suerte en la obra', value: 10, auto: true }])
  })

  it('count whoever has no dice as a failure, unless something is written', () => {
    // Alejandro has no character yet, so there is no Sigilo to roll.
    const table = castle(['alejandro'])
    table.do({ type: 'minigame/turn', minigame: KAUNAS })
    expect(table.value('moral')).toBe(9)
    expect(table.playing.running.log.at(-1)!.rolls).toContainEqual({ name: 'Alimentarse', player: 'Alejandro', value: 0 })
    table.do({ type: 'minigame/roll', minigame: KAUNAS, field: 'alimentarse:alejandro', text: '1' }, { type: 'minigame/turn', minigame: KAUNAS })
    expect(table.value('moral')).toBe(9)
  })
})

describe('an assault', () => {
  it('takes the wall that is being defended, and the next one is whole', () => {
    const table = siege()
    table.set({ exterior: 1 })
    table.deed('asalto', 'ciudad', { ataque: '6', defensa: '2' })
    expect(defended(table)).toEqual(['Media', 'Muralla media: Intacta'])
  })

  it('shares out 20 hits for each success by how many there are, and the better armed stand more', () => {
    const table = siege()
    table.set({ 'ciudad.armas': 260 })
    table.deed('asalto', 'ciudad', { ataque: '6', defensa: '2' })
    // 120 hits among 260, and 40 among 1500.
    expect(['caballeros', 'sargentos', 'routiers', 'almogavares', 'milicia'].map((id) => table.value(`ciudad.${id}`))).toEqual([18, 35, 25, 17, 81])
    expect(['e_caballeros', 'e_sargentos', 'e_routiers', 'e_peregrinos'].map((id) => table.value(id))).toEqual([149, 298, 248, 779])
    expect(table.value('civiles')).toBe(350)
  })

  it('is only for those who have a weapon, the soldiers first, and what shoots needs ammunition', () => {
    const table = siege()
    // 110 weapons, 20 bows with arrows and 5 crossbows with bolts, for 110 soldiers and 25 of the militia.
    table.set({ 'ciudad.arcos': 50, 'ciudad.flechas': 20, 'ciudad.ballestas': 5, 'ciudad.virotes': 100 })
    expect(valuesIn(table, 'ciudad', 'armados', 'milicianos', 'tiradores')).toEqual([110, 25, 25])
    expect(diceFor(table, 'asalto', 'ciudad')).toMatchObject({ flechazos: [2, 6], defensa: [24, 6] })
    table.deed('asalto', 'ciudad', { flechazos: '0', ataque: '14', defensa: '14' })
    // 280 hits among 135: more than enough for the 25, and the other 125 of the militia do not fight.
    expect(valuesIn(table, 'ciudad', 'milicia', 'flechas', 'virotes')).toEqual([125, 0, 95])
  })

  /** An assault on the city by 1500 with some cats, against 85 who can shoot, and what is left to roll once something is written. */
  function approach(cats: number) {
    const table = siege()
    table.set({ e_gatos: cats, 'ciudad.arcos': 50, 'ciudad.flechas': 150, 'ciudad.ballestas': 35, 'ciudad.virotes': 105 })
    table.do({ type: 'minigame/deed', minigame: MINERVA, deed: 'asalto', place: 'ciudad' })
    const open = () => table.state.live.minigames[MINERVA]!.open.at(-1)!
    return {
      table,
      write: (dice: Record<string, string>) => Object.entries(dice).forEach(([field, text]) => table.do({ type: 'minigame/roll', minigame: MINERVA, open: open().id, field, text })),
      fields: () => {
        const { game, running, values } = table.playing
        const { deed, place } = open()
        return Object.fromEntries(fieldsIn(game, { turn: running.turn, values }, { deed: game.deeds.find((d) => d.id === deed)!, place }, open(), () => []).map((f) => [f.key, f.waits ? 'waits' : [f.dice, f.difficulty]]))
      },
      go: () => table.do({ type: 'minigame/do', minigame: MINERVA, open: open().id }),
    }
  }

  it('is shot at first, and whoever falls does not get to fight', () => {
    const { table, write, fields, go } = approach(3)
    // 8 dice, and each cat hinders 2 of them. The rest is not known until they are written.
    expect(fields()).toEqual({ flechazos: [2, 6], flechazos_gatos: [6, 8], ataque: 'waits', defensa: 'waits' })
    write({ flechazos: '2' })
    expect(fields()).toMatchObject({ ataque: 'waits' })
    write({ flechazos_gatos: '4' })
    // 120 hits among 1500: 2 knights, 6 sergeants and 7 routiers fewer, so 685.
    expect(fields()).toMatchObject({ ataque: [13, 8], defensa: [30, 6] })
    write({ ataque: '1', defensa: '1' })
    go()
    // And 20 more among the 1421 that were left. What they shoot is spent only once.
    expect(['e_caballeros', 'e_sargentos', 'e_routiers', 'e_peregrinos'].map((id) => table.value(id))).toEqual([148, 293, 242, 726])
    expect(valuesIn(table, 'ciudad', 'flechas', 'virotes')).toEqual([100, 70])
    expect([table.value('linea'), table.value('e_gatos')]).toEqual([0, 0])
    expect(table.playing.running.log.at(-1)!.rolls).toHaveLength(4)
  })

  it('keeps the cats if it takes the wall, and shots do not count for that', () => {
    const { table, write, fields, go } = approach(9)
    expect(fields()).toEqual({ flechazos_gatos: [8, 8], ataque: 'waits', defensa: 'waits' })
    write({ flechazos_gatos: '8', ataque: '2', defensa: '1' })
    go()
    expect([table.value('linea'), table.value('e_gatos')]).toEqual([1, 9])
  })

  it('lets the app roll what was written for the fight if the shots are not there any more', () => {
    const { table, write, go } = approach(0)
    write({ flechazos: '1', ataque: '3', defensa: '3' })
    write({ flechazos: '' })
    go()
    // Every die of the test is a 10.
    const { rolls } = table.playing.running.log.at(-1)!
    expect(rolls!.every((r) => r.auto)).toBe(true)
    expect(rolls![0]).toEqual({ name: 'Disparos al acercarse', value: 8, auto: true })
  })

  it('takes the place too when nobody who fights is left', () => {
    const table = siege()
    table.set({ 'termenet.sargentos': 10, 'termenet.armas': 10, 'termenet.milicia': 30 })
    table.deed('asalto', 'termenet', { ataque: '2', defensa: '2' })
    // 40 hits for 10 sergeants. The militia has nothing to fight with.
    expect(valuesIn(table, 'termenet', 'sargentos', 'milicia')).toEqual([0, 30])
    expect(table.value('torre')).toBe(0)
  })

  it('gives the rest the hits that are left over when all of one kind have fallen', () => {
    const table = siege()
    table.set({ 'termenet.milicia': 20, 'termenet.caballeros': 20, 'termenet.armas': 40 })
    table.deed('asalto', 'termenet', { ataque: '3', defensa: '3' })
    // 60 hits: 20 for the militia, and 40 for the knights instead of 30.
    expect([table.value('termenet.milicia'), table.value('termenet.caballeros')]).toEqual([0, 12])
  })

  it('is rolled with the dice of the soldiers and the militia, half of them behind an open wall', () => {
    const table = siege()
    table.set({ 'ciudad.armas': 260 })
    // 22 of 110 soldiers and 15 of 150 militiamen.
    expect(diceFor(table, 'asalto', 'ciudad')).toEqual({ ataque: [14, 8], defensa: [37, 6] })
    table.set({ exterior: 2 })
    expect(diceFor(table, 'asalto', 'ciudad')).toEqual({ ataque: [14, 8], defensa: [18, 6] })
    // However few defend it, 3 can always be rolled. With the wall open, all of them.
    expect(diceFor(table, 'asalto', 'termenet')).toEqual({ ataque: [3, 8] })
    table.set({ 'termenet.sargentos': 25, 'termenet.armas': 25 })
    expect(diceFor(table, 'asalto', 'termenet')).toEqual({ ataque: [7, 8], defensa: [5, 6] })
    table.set({ muro: 2 })
    expect(diceFor(table, 'asalto', 'termenet')).toEqual({ ataque: [14, 8], defensa: [2, 6] })
  })

  it('enters the castle after the last wall, and then there is nothing left to attack in the city', () => {
    const table = siege()
    table.set({ linea: 3, e_onagros: 5, e_gatos: 2 })
    table.deed('asalto', 'ciudad', { ataque: '5', defensa: '1' })
    expect(defended(table)).toEqual(['Ninguna'])
    expect(table.playing.running.log.at(-1)!.says).toEqual(['Han entrado en el castillo'])
    for (const id of ['bombardeo', 'zapa', 'asalto']) expect(placesFor(table.playing, table.playing.game.deeds.find((d) => d.id === id)!), id).toEqual(['termenet'])
  })

  it('on an empty Termenet opens the way to the inner wall', () => {
    const table = siege()
    table.set({ exterior: 2 })
    table.deed('asalto', 'termenet', { ataque: '0' })
    expect(table.value('torre')).toBe(0)
    expect(defended(table)).toEqual(['Interior', 'Muralla interior: Intacta'])
  })

  it('is held back by as many successes', () => {
    const table = siege()
    table.deed('asalto', 'ciudad', { ataque: '3', defensa: '3' })
    expect(table.value('linea')).toBe(0)
  })
})

describe('the sappers', () => {
  it('use all their cats, while those who can shoot at them do', () => {
    const table = siege()
    table.set({ e_gatos: 3, 'ciudad.arcos': 50, 'ciudad.flechas': 150, 'ciudad.ballestas': 35, 'ciudad.virotes': 30 })
    expect(diceFor(table, 'zapa', 'ciudad')).toEqual({ golpe: [3, 6], disparos: [8, 8] })
    table.deed('zapa', 'ciudad', { golpe: '2', disparos: '2' })
    expect([table.value('e_gatos'), table.value('exterior')]).toEqual([0, 1])
    expect(valuesIn(table, 'ciudad', 'flechas', 'virotes')).toEqual([100, 0])
    // 40 hits among 1050. Knights and sergeants are not there.
    expect(['e_caballeros', 'e_sargentos', 'e_routiers', 'e_peregrinos'].map((id) => table.value(id))).toEqual([150, 300, 247, 770])
  })
})

describe('the simulation', () => {
  /** Two days of siege in which nothing happens but wear, with what is asked of it. */
  const ask = (results: object[]) => {
    const data = parseYaml(textsOf('albigense').get(`minigames/${MINERVA}.yaml`)!) as { simulate: object }
    const game = readGame(MINERVA, '', { ...data, simulate: { ...data.simulate, turns: 2, actions: {}, results } } as never)
    const { values } = siege().playing
    return simulate(game, { turn: 1, values, every: [] }, () => [], { d10: () => 5, net: () => 0 }, 3).results
  }

  it('says how much of something is left at the end, only of the games that count', () => {
    // 1500 besiegers and a wear of 2% a day: 147 + 294 + 245 + 784, and then 145 + 289 + 241 + 769.
    expect(ask([
      { name: 'a', value: 'sum(enemigos)', if: 'linea < 4' }, { name: 'b', value: 'sum(enemigos)', if: 'linea == 4' }, { name: 'c', value: 'sum(enemigos)' }, { name: 'd', if: 'linea < 4' },
    ])).toEqual([{ name: 'a', value: 1444 }, { name: 'b', value: undefined }, { name: 'c', value: 1444 }, { name: 'd', chance: 1 }])
    expect(() => ask([{ name: 'a', value: 'sum(enemigas)' }])).toThrow('simulate.results: a')
    expect(() => ask([{ name: 'a', value: 'sum(enemigos)', ever: 'linea < 4' }])).toThrow('simulate.results[1].ever')
  })
})

describe('the slider between two places', () => {
  it('leaves the same part of everything in the second, and says which', () => {
    const table = siege()
    const split = table.playing.game.plan.adjust.find((a) => a.kind === 'split')!
    if (split.kind !== 'split') throw new Error()
    expect(split.pairs.map(([from]) => from)).toHaveLength(11)
    const { values } = table.playing
    expect(percentOf(values, split.pairs)).toBe(0)
    for (let percent = 0; percent <= 100; percent++) {
      const moved = splitAt(values, split.pairs, percent)
      expect(percentOf(moved, split.pairs)).toBe(percent)
      for (const [from, to] of split.pairs) expect(moved[from]! + moved[to]!).toBe(values[from]! + values[to]!)
    }
    // From wherever it is, nothing is lost on the way.
    expect(splitAt(splitAt(values, split.pairs, 37), split.pairs, 0)).toEqual(splitAt(values, split.pairs, 0))
    expect(percentOf({ a: 10, b: 10, c: 100, d: 0 }, [['a', 'b'], ['c', 'd']])).toBe(25)
  })

  it('needs two places, and things that are in both', () => {
    const data = parseYaml(textsOf('albigense').get(`minigames/${MINERVA}.yaml`)!) as { simulate: object }
    const read = (split: object) => () => readGame(MINERVA, '', { ...data, simulate: { ...data.simulate, adjust: { x: split } } } as never)
    expect(read({ split: ['gente'], in: ['ciudad', 'termenet'] })).toThrow('simulate.adjust.x.split: gente')
    expect(read({ split: ['tropas'], in: ['ciudad', 'termenet'] })).not.toThrow()
    expect(read({ split: ['tropas'], in: ['ciudad'] })).toThrow('simulate.adjust.x.in')
    expect(read({ split: ['armados'], in: ['ciudad', 'termenet'] })).toThrow('simulate.adjust.x.split: armados')
  })
})

describe('the wall that is defended', () => {
  it('keeps its own damage when the defence moves by hand, there and back', () => {
    const table = siege()
    table.set({ exterior: 2, e_onagros: 5 })
    table.set({ linea: 1 })
    expect(defended(table)).toEqual(['Media', 'Muralla media: Intacta'])
    table.deed('bombardeo', 'ciudad', { impactos: '1' })
    expect(defended(table)).toEqual(['Media', 'Muralla media: Dañada'])
    table.set({ linea: 0 })
    expect(defended(table)).toEqual(['Exterior', 'Muralla exterior: Abierta'])
  })

  it('cannot be one that was taken, until they get it back', () => {
    const table = siege()
    table.deed('asalto', 'ciudad', { ataque: '6', defensa: '2' })
    table.set({ media: 1 })
    table.set({ linea: 0 })
    expect(defended(table)).toEqual(['Media', 'Muralla media: Dañada'])
    table.set({ tomadas: 0 })
    table.set({ linea: 0 })
    expect(defended(table)[0]).toBe('Exterior')
  })

  it('is left for the next one that is not open when they fall back', () => {
    const table = siege()
    table.set({ exterior: 2, media: 2 })
    table.deed('replegarse', 'ciudad')
    expect(defended(table)).toEqual(['Interior', 'Muralla interior: Intacta'])
    table.deed('replegarse', 'ciudad')
    expect(defended(table)).toEqual(['Del castillo', 'Muralla del castillo: Intacta'])
    // There is nowhere else to go.
    table.set({ castillo: 2 })
    table.deed('replegarse', 'ciudad')
    expect(defended(table)).toEqual(['Del castillo', 'Muralla del castillo: Abierta'])
  })

  it('is left in the simulation as soon as it is open, before the assault, but not that of the castle', () => {
    const table = siege()
    const { deeds } = table.playing.game.plan
    const order = deeds.map((d) => d.deed)
    expect(order.indexOf('replegarse')).toBeGreaterThan(Math.max(order.indexOf('bombardeo'), order.indexOf('zapa')))
    expect(order.indexOf('replegarse')).toBeLessThan(order.indexOf('asalto'))
    const fallsBack = () => {
      const { game, running, values } = table.playing
      const deed = game.deeds.find((d) => d.id === 'replegarse')!
      return deeds.find((d) => d.deed === 'replegarse')!.places.some(({ place, if: test }) => [test, deed.if].every((f) => allows(game, boardOf(running.turn, values), f, place)))
    }
    table.set({ exterior: 1, muro: 2 })
    expect(fallsBack()).toBe(false)
    table.set({ exterior: 2 })
    expect(fallsBack()).toBe(true)
    table.set({ linea: 3, castillo: 2 })
    expect(fallsBack()).toBe(false)
  })

  it('is the inner one at least once Termenet is lost, also by hand', () => {
    const table = siege()
    table.set({ torre: 0 })
    expect(defended(table)[0]).toBe('Interior')
    table.set({ linea: 1 })
    expect(defended(table)[0]).toBe('Interior')
    table.history.undo()
    expect([table.value('torre'), defended(table)[0]]).toEqual([1, 'Exterior'])
    table.set({ linea: 3 })
    table.set({ torre: 0 })
    expect(defended(table)[0]).toBe('Del castillo')
  })

  it('is the only one that the players see', () => {
    const table = siege()
    table.set({ exterior: 2 })
    table.set({ linea: 1 })
    const sent = JSON.stringify(buildTvView(table.state, (id) => id, 0))
    expect(sent).toContain('Muralla media')
    for (const name of ['Muralla exterior', 'Muralla interior', 'Muralla del castillo', 'Murallas tomadas']) expect(sent).not.toContain(name)
  })
})

describe('the TV', () => {
  const view = (state: AppState) => buildTvView(state, (id) => id, 0)
  const seen = (state: AppState) => JSON.stringify(view(state))

  it.each([['lituana', KAUNAS], ['albigense', MINERVA]])('never gets what is hidden in %s', (campaign, id) => {
    const table = new Table(campaign === 'lituana' ? lituana : albigense, id)
    const { game } = table.playing
    const secret = (level: string | undefined) => level === undefined || level === 'hidden' || level === 'unknown'
    // A figure for each that cannot be mistaken for any other.
    const hidden = game.resources.filter((r) => !r.is && !r.steps && !r.max && secret(r.levels[0]))
    expect(hidden.length).toBeGreaterThan(3)
    table.set(Object.fromEntries(hidden.map((r, i) => [r.id, 7001 + 13 * i])))
    table.do({ type: 'minigame/invent', minigame: id, name: 'Un espía', value: 98765, shown: false }, { type: 'minigame/deed', minigame: id, deed: game.deeds.at(-1)!.id })
    const sent = seen(table.state)
    hidden.forEach((r, i) => expect(sent, r.id).not.toContain(String(7001 + 13 * i)))
    for (const text of ['espía', '98765', ...game.deeds.flatMap((d) => [d.name, d.text, d.effect])]) if (text) expect(sent).not.toContain(text)
    const shown = new Set(game.resources.filter((r) => r.levels[0] !== 'hidden').map((r) => r.name))
    for (const r of game.resources) if (!shown.has(r.name)) expect(sent, r.id).not.toContain(r.name)
  })

  it('leaves no trace of the besiegers until something of them is shown', () => {
    expect(seen(new Table(albigense, MINERVA).state)).not.toContain('Sitiadores')
  })

  it('shows an image beside a minigame and takes away one thing at a time', () => {
    const table = castle()
    const own = view(table.state)
    const image = Object.values(table.state.campaign.media).find((m) => m.kind === 'image' && m.id !== table.state.campaign.minigames[KAUNAS]!.data['image'])!.id
    table.do({ type: 'tv/show', image })
    expect(view(table.state)).toMatchObject({ mode: 'minigame', image })
    expect(imageOnTv(table.state)).toBe(image)

    table.do({ type: 'tv/statistics', fight: 'all', perTurn: false })
    expect(view(table.state).mode).toBe('statistics')
    table.do({ type: 'tv/clear' })
    expect(view(table.state)).toMatchObject({ mode: 'minigame', image })
    table.do({ type: 'tv/clear' })
    expect(view(table.state)).toEqual(own)
    table.do({ type: 'tv/clear' })
    expect(view(table.state).mode).not.toBe('minigame')
  })
})

describe('the files', () => {
  const written = (state: AppState) => JSON.stringify([...writeCampaign(state, new Map())].find(([path]) => path === STATE)![1])

  it('keep the game, but not what was rolled or happened', () => {
    const table = castle(['roland'])
    table.do({ type: 'minigame/turn', minigame: KAUNAS }, { type: 'minigame/deed', minigame: KAUNAS, deed: 'peones' }, { type: 'minigame/roll', minigame: KAUNAS, field: 'suerte', text: '7' })
    const { log, open } = table.playing.running
    expect(log.length * open.length).toBeGreaterThan(0)
    const state = written(table.state)
    for (const word of ['"log"', '"open"', '"dice"']) expect(state).not.toContain(word)

    const again = load('lituana', { [STATE]: JSON.stringify(JSON.parse(state).data) }).state
    expect(again.live.minigames[KAUNAS]).toMatchObject({ turn: 2, log: [], open: [] })
    expect(withAside(again, JSON.parse(JSON.stringify(asideOf(table.state)))).live.minigames).toEqual(table.state.live.minigames)
  })

  it('leave aside what belongs to another moment of the game, or makes no sense', () => {
    const table = castle()
    const old = asideOf(table.state)
    table.do({ type: 'minigame/turn', minigame: KAUNAS })
    for (const kept of [old, undefined, null, 3, { [KAUNAS]: { nextId: 'x' } }]) expect(withAside(table.state, kept)).toEqual(table.state)
  })

  it('complain about a misspelt word, or a length that is no number of days', () => {
    const data = parseYaml(textsOf('lituana').get(`minigames/${KAUNAS}.yaml`)!) as { turn: object }
    const read = (turn: object) => () => readGame(KAUNAS, '', { ...data, turn: { ...data.turn, ...turn } } as never)
    expect(read({})).not.toThrow()
    expect(read({ dias: 14 })).toThrow('turn.dias')
    expect(read({ days: 0 })).toThrow('turn.days')
    const event = (line: string) => () => readGame(KAUNAS, '', { ...data, events: { golpe: { do: line } } } as never)
    expect(event('strike(20, peones / 3, tesoro)')).not.toThrow()
    const phases = (first: object, rest: object) => () => readGame(KAUNAS, '', { ...data, events: { golpe: { first, ...rest } } } as never)
    const one = { rolls: { uno: { total: '1D10' } }, do: 'let dos = uno' }
    expect(phases(one, { rolls: { tres: { dice: 'uno + dos', difficulty: 6 } }, do: 'peones -= tres + uno' })).not.toThrow()
    expect(phases({ ...one, do: 'peones -= tres' }, { rolls: { tres: { total: '1D10' } } })).toThrow('events.golpe.first')
    expect(phases(one, { rolls: { uno: { total: '1D10' } } })).toThrow('events.golpe.rolls.uno')
    expect(phases(one, { rolls: { tres: { amount: true } } })).toThrow('events.golpe.rolls.tres.amount')
    for (const line of ['strike(20)', 'strike(20, peones / 0)', 'strike(20, peones + 3)', 'strike(20, peones * pones)', 'strike(20, pones / 3)']) expect(event(line), line).toThrow('events.golpe')
    const { resources } = data as unknown as { resources: object }
    const extra = { a: { name: 'A', group: 'ab', if: 'ab == 0' } }
    expect(() => readGame(KAUNAS, '', { ...data, resources: { ...resources, ...extra } } as never)).toThrow('resources.a.if')
  })
})
