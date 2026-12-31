# Writing a minigame

Each YAML file in a campaign's `minigames/` folder is a minigame: a siege, a building site, a caravan… anything where resources rise and fall turn by turn. The app reads the file again as soon as it is saved, and a mistake in it is named on screen.

```yaml
id: caravana
title: La caravana
image: img-camino          # Behind the resources on the TV. Optional.

turn:
  name: Día
  last: 12                 # Optional, with what to say once it is over in `end`.
  days: 1                  # Optional. When it passes, the campaign's calendar moves this much and says «La caravana, día 3».
  end: Llegan a Riga
  rolls:
    camino: { name: Suerte en el camino, total: 1D10 }
  heading: El camino       # Over what changes every turn, if something has `setup`. Optional.
  do:                      # What happens every turn, in order.
    - comida -= guardias
    - if: short(comida) > 0
      do: moral -= 1
      say: Hoy no come todo el mundo

resources:
  comida:
    name: Comida
    icon: bread
    value: 60
    show: turns
    levels: [feel, range, exact]
    feel: [0, 10]
    words: [Casi nada, Escasa, Abundante]
    empty: Agotada
  guardias: { name: Guardias, icon: helm, value: 6, levels: [exact] }
  moral: { name: Moral, icon: heart, value: 8, levels: [feel], feel: [0, 10], words: [Rota, Baja, Alta] }
  bandidos: { name: Bandidos, value: 15 }

actions:
  cazar:
    name: Cazar
    rolls: { exitos: { players: Percepción + Supervivencia D6 } }
    do: comida += 5 * exitos

events:
  lluvia: { name: Llueve, text: El camino se embarra., do: moral -= 1 }

simulate:
  stop: moral == 0
  chart: comida
  results:
    - { name: Llegan todos, if: moral > 0 }
  adjust:
    comida: [20, 120]
```

Start it from a text with `[La caravana](game:caravana)`.

## Resources

| Key | |
| --- | --- |
| `value` | How much there is at first. With places, one for each: `{ ciudad: 40, torre: 0 }`. |
| `start` | What it starts at when it is played, for something that is found out or gathered at the table. Its `value` is then only for the simulation. |
| `is` | Instead of `value`, for what is worked out from the rest and nobody can change: `if(agua == 0, 25, 0)`. Rules that use it take what it was before them. `place` can then be a list. |
| `unit` | What goes after its figure: `kg`. |
| `icon` | `arrows` `boat` `bow` `bread` `cart` `cat` `coin` `crossbow` `drop` `heart` `helm` `horse` `log` `militia` `people` `shield` `skull` `star` `sword` `tower` `wall` `wheel` |
| `levels` | What the players can be shown; the first is where it starts. `hidden`, `unknown` (a «?», because they have not counted it yet), `feel` (a word, in a colour from red to green), `range` (roughly) or `exact`. With several, the DM changes it with a button while playing. If it is not the same everywhere, one list for each place: `{ ciudad: [unknown, exact], torre: [exact] }`. Without it they never see the resource. |
| `feel`, `words` | The values where the colour is the worst and the best, and the words from one to the other. |
| `show` | `number`, `turns` (how many it will last at the pace of this one) or `percent` (of `max` or, without it, the value itself: 100 is 100%). |
| `empty` | What the players read, in strong red, when nothing is left. |
| `endless` | What they read when it is counted in turns and nothing uses it up. With `uses: sum(gente)`, what a turn would use up otherwise, they also read how long the reserve would last: «Del río (+ 3 días)». |
| `min`, `max` | Its limits, which can depend on the rest: `min: if(torre == 0, 2, 0)`. The minimum is 0 unless it says otherwise. When it rises, the resource goes up with it, and the `steps` below it cannot be chosen. |
| `if` | Only while it is true is it there: `if: linea == 0`. Otherwise nobody sees it and its groups leave it out, but it keeps its value for when it comes back. |
| `steps` | The names of its values, for something in a state: `[Intacta, Dañada, Abierta]` are 0, 1 and 2. |
| `zero: hide` | At zero it goes to the list of «A cero», and the players do not see it. Without it, it is always in view, unless there is nothing at all in its place. |
| `setup` | For what is settled once, before the first turn: it goes apart, on top. `filled` starts with its value. `blank` starts at 0, in yellow until the DM writes it, and its `value` is only for the simulation. |
| `row`, `as` | Resources with the same `row` share a line with that name, each with the label in `as`: the level and the salary of a mason. |
| `place`, `group` | Where it is, and one or more names to speak of several at once. |
| `phrases` | Signs of how far it has come, for the DM to describe. |

`places` gives the names of the places: `{ ciudad: Ciudad, torre: Torre }`.

## Rolls

Every roll gets a field, to write what came up at the table. The app only rolls those left empty, and nothing happens while something impossible is written.

- `total: 2D10`: added up.
- `dice: guardias / 2` with `difficulty: 6`: successes.
- `players: Astucia + Senescal D6`: one field for each player who takes part, with the dice of their sheet. `who: all` starts with everybody who has a character. Whoever has no dice counts as a failure, unless something is written for them.

For what the DM decides instead of rolling, `{ name: Peregrinos que llegan, amount: true }` is a field that has to be written before the action or the event can be applied. Not in the rolls of the turn.

In a formula the name of the roll is its result. For those of players, `rollers(name)` is how many rolled and `fails(name)` how many had no success.

## What happens

`do` is a line or a list of them:

- `comida -= 5`, and also `=`, `+=`, `*=` and `/=`.
- `let sin_pan = max(0, gente - comida)`: a value for the lines below.
- `take(10, sargentos, caballeros)`: takes 10 from the first and, when there are no more, from the next.
- `strike(20 * golpes, caballeros / 5, sargentos / 4, milicia)`: shares out the hits by how many there are of each. A knight falls for every 5 of theirs, a sergeant for every 4 and a militiaman for each one, rounded. What is left over when all of one kind have fallen goes to the rest. With `milicia * armados`, only that part of them, from 0 to 1, is there to be hit.
- `{ if: …, in: [ciudad, torre], do: …, say: … }`: only if it is true, once for each place, and with something to tell the DM. Formulas go in braces: `Faltan {short(comida)} raciones`.

`turn.remind` is a list of `{ if: …, say: … }` that changes nothing: what the DM should bear in mind, in view for as long as it is true.

Formulas have `+ - * / %`, `== != < > <= >=`, `and or not` and:

| | |
| --- | --- |
| `min` `max` `floor` `ceil` `round` | |
| `if(condition, yes, no)` | |
| `sum(group)` `avg(group)` | Of all the resources of a group; `avg` leaves out those at zero. |
| `short(resource)` | How much was missing the last time that more was taken than there was. |
| `at(place)` | Whether this is happening there. |
| `turn` | The number of the turn. |

## Actions and events

`actions` are for the players or, with `side: enemy`, for the enemy. `events` are what may befall them. The DM sets off all of them, and none is announced on the TV. Pointing at one shows its text and what it would change. `section` puts an action under a heading, or under several: `[Antes, Durante]`. `sides: { players: Defensores, enemy: Cruzados }`, at the top of the file, gives the sides their names. Both take `name`, `text` (what it is, which can be read aloud), `effect` (what the DM has to do by hand), `rolls`, `do`, `if` (when it is possible) and `in` (the places to choose from).

With `first: { rolls: …, do: … }` something is rolled and happens before the rest is rolled, such as the arrows that fall on whoever comes to assault a wall. The dice of the rest are counted afterwards, and can use what came out of it. The rest cannot have an `amount`.

## Simulation

It plays the game many times with the real rules and sheets, but without events.

| Key | |
| --- | --- |
| `turns`, `stop` | How long it goes on, and what ends it earlier. |
| `results` | What to count: `if` at the end, or `ever` at any moment. With `value: sum(bandidos)`, what it usually is at the end instead of a chance, only of the games where `if` is true. |
| `actions` | Which actions happen, how often and from when: `{ asalto: { every: 4, from: 4 } }`. With `who`, how many players roll. With `in`, where: a place, or several with when to go to each, `{ torre: muralla >= 1, ciudad: true }`, and the first that is possible counts. |
| `who` | How many players take part in each roll of the turn. |
| `chart` | The resource to draw. |
| `adjust` | The values worth trying, in order, with the ends of their sliders: `comida: [20, 120]`. With `{ name: En la torre, split: [gente, comida], in: [ciudad, torre] }` the slider leaves the same percentage of each of them in the second place and the rest in the first. |
