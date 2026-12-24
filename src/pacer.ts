// Decides when to redraw the photo and how finely. A picture never starts
// before the last one is finished. Asking a slow graphics chip for more than it
// can do doesn't just make the slider lag: the work piles up, and since the chip
// also draws the rest of the screen, the whole computer stops responding.

export type Clock = { now: () => number; refresh: () => Promise<void> }

const screenClock: Clock = {
  now: () => performance.now(),
  refresh: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
}

// How long a picture may take, in milliseconds. While a slider moves, there is a
// new one every 16, and the rest of the screen needs some of that too.
const MOVING = 8
const RESTING = 150
// Each level halves the picture's width and height, so it takes a quarter of
// the time.
const LOWEST_LEVEL = 2
// A picture drawn in a hurry is drawn again, sharper, once the changes stop.
// The later step only matters to computers that need longer than `RESTING`.
const AT_REST = [{ after: 1000, budget: Infinity }, { after: 180, budget: RESTING }]

// `draw` shows the photo as it is now at the given level, 0 being the finest,
// and resolves when the picture is finished. It returns nothing if there is no
// photo to draw yet.
export function createPacer(draw: (level: number) => Promise<void> | undefined, clock = screenClock, onError: (error: unknown) => void = console.error) {
  // The level of the picture on show, and what the last measured one took.
  let shown = 0
  let cost = { level: 0, ms: 0 }
  let isNew = false
  let changed = false
  let running = false

  function finestWithin(budget: number): number {
    let level = 0
    while (level < LOWEST_LEVEL && cost.ms * 4 ** (cost.level - level) > budget) level += 1
    return level
  }

  async function show(level: number) {
    // Setting up a new photo takes time of its own, which says nothing about
    // the pictures after it.
    const isMeasured = !isNew
    isNew = false
    changed = false
    shown = level
    const started = clock.now()
    const drawing = draw(level)
    if (!drawing) return
    await drawing
    if (isMeasured) cost = { level, ms: clock.now() - started }
  }

  // Goes round once for every refresh of the screen, until the photo is shown
  // as it is now and at its finest. After that, nothing runs.
  async function run() {
    let level = finestWithin(MOVING)
    let changedAt = clock.now()
    while (isNew || changed || shown > 0) {
      await clock.refresh()
      if (isNew || changed) {
        // Nobody moves a slider the moment a photo opens, so there is time for
        // a sharp one.
        await show(isNew ? finestWithin(RESTING) : level)
        changedAt = clock.now()
        // Within a drag the level only ever drops, or the picture would flicker
        // between sharp and soft.
        level = Math.max(level, finestWithin(MOVING))
      } else {
        const rested = AT_REST.find(({ after }) => clock.now() - changedAt >= after)
        if (!rested || finestWithin(rested.budget) >= shown) continue
        await show(finestWithin(rested.budget))
        level = finestWithin(MOVING)
      }
    }
  }

  function start() {
    if (running) return
    running = true
    void run().catch(onError).finally(() => {
      running = false
      if (isNew || changed) start()
    })
  }

  return {
    // Something changed that the picture should show.
    request() {
      changed = true
      start()
    },
    // There is another photo to show, or another canvas to show it on.
    requestNew() {
      isNew = true
      start()
    },
  }
}
