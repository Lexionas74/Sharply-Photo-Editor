import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPacer } from './pacer.ts'

const REFRESH = 1000 / 60

// Resolves once everything that can run without waiting has run.
const settled = () => new Promise((resolve) => setImmediate(resolve))

// A 60 Hz screen and a graphics chip in made-up time. `cost` is how long the
// chip takes at full resolution; each level down takes a quarter of that. With
// several of them, it takes turns.
function bench(...costs: number[]) {
  let time = 0
  let refreshes = 0
  let busy = 0
  let value = 0
  let setup = 0
  let isBlank = false
  const planned: { at: number; action: () => void }[] = []
  const drawn: { value: number; level: number; at: number }[] = []

  function pass(ms: number) {
    const end = time + ms
    while (planned.length && planned[0].at <= end) {
      const { at, action } = planned.shift()!
      time = Math.max(time, at)
      action()
    }
    time = end
  }

  async function draw(level: number) {
    assert.equal(busy, 0, 'a picture was started before the last one was finished')
    busy += 1
    drawn.push({ value, level, at: time })
    await null
    pass(costs[drawn.length % costs.length] / 4 ** level + setup)
    setup = 0
    busy -= 1
  }

  const pacer = createPacer((level) => isBlank ? undefined : draw(level), {
    now: () => time,
    refresh: async () => {
      refreshes += 1
      // Stops a pacer that never rests, so that `drag` can report it.
      if (refreshes > 5000) return new Promise(() => {})
      await null
      const next = (Math.floor(time / REFRESH + 1e-6) + 1) * REFRESH
      pass(next - time)
    },
  })

  // Moves a slider `moves` times over `ms`, then waits for everything to finish.
  async function drag(moves: number, ms: number) {
    const start = time
    const from = drawn.length
    const change = () => { value += 1; pacer.request() }
    for (let move = 1; move < moves; move += 1) planned.push({ at: start + (move / moves) * ms, action: change })
    change()
    await settled()
    // Between two moves a fast chip has nothing to do, so time passes by itself.
    while (planned.length && refreshes <= 5000) {
      pass(planned[0].at - time)
      await settled()
    }
    assert.ok(refreshes <= 5000, 'still running with nothing to do')
    return drawn.slice(from)
  }

  // Another photo, which takes `ms` to set up when it's first drawn.
  async function open(ms: number) {
    const from = drawn.length
    setup = ms
    pacer.requestNew()
    await settled()
    return drawn.slice(from)
  }

  // A change while there is nothing to draw yet.
  async function changeBlank() {
    isBlank = true
    pacer.request()
    await settled()
    isBlank = false
  }

  // Lets time pass until `offset` ms after a refresh.
  const waitUntil = (offset: number) => pass((Math.floor(time / REFRESH) + 1) * REFRESH + offset - time)

  return { drag, open, changeBlank, waitUntil, latest: () => value, refreshes: () => refreshes }
}

test('several changes in one frame are drawn once, with the newest', async () => {
  const { drag } = bench(5)
  assert.deepEqual((await drag(4, 3)).map(({ value }) => value), [4])
})

test('a fast graphics chip keeps up with every refresh at full quality', async () => {
  const { drag } = bench(5)
  const drawn = await drag(120, 1000)
  assert.ok(drawn.length >= 59, `${drawn.length} pictures in a second`)
  assert.ok(drawn.every(({ level }) => level === 0))
})

test('a slow graphics chip gets a lighter picture, so the slider stays fluid', async () => {
  // 24 ms would be 30 pictures a second.
  const { drag } = bench(24)
  const drawn = await drag(120, 1000)
  assert.ok(drawn.length >= 55, `${drawn.length} pictures in a second`)
})

test('a slider drag leaves the graphics chip time for the rest of the screen', async () => {
  // At full quality, this one would be busy for 12 of the 16 ms in between.
  const { drag } = bench(12)
  const drawn = await drag(120, 1000)
  assert.ok(drawn.slice(1, -1).every(({ level }) => 12 / 4 ** level <= 8))
})

test('one move for every refresh gives one picture for every refresh', async () => {
  // Whether a move comes while the last picture is being drawn, or after that.
  for (const offset of [1, 5, 9, 13]) {
    const { drag, waitUntil } = bench(24)
    await drag(60, 500)
    waitUntil(offset)
    const drawn = await drag(60, 60 * REFRESH)
    assert.ok(drawn.length >= 59, `${drawn.length} pictures for 60 moves, ${offset} ms after each refresh`)
  }
})

test('letting go finishes with a sharp picture of the last change', async () => {
  const { drag, latest } = bench(24)
  const drawn = await drag(120, 1000)
  const last = drawn.at(-1)!
  assert.deepEqual([last.value, last.level], [latest(), 0])
  assert.equal(drawn.filter(({ level, at }) => level === 0 && at > 100).length, 1)
})

test('the quality never flickers during a drag', async () => {
  // Every other picture is quick enough to suggest that a finer one would do.
  const { drag } = bench(24, 6)
  const levels = (await drag(120, 1000)).slice(0, -1).map(({ level }) => level)
  assert.deepEqual(levels, [...levels].sort())
})

test('the next drag on a slow chip starts out fluid', async () => {
  const { drag } = bench(24)
  await drag(60, 500)
  assert.equal((await drag(60, 500))[0].level, 1)
})

test('a new photo is sharp from its first picture', async () => {
  const { drag, open } = bench(24)
  await drag(60, 500)
  assert.deepEqual((await open(100)).map(({ level }) => level), [0])
})

test('setting up a photo does not count as slow drawing', async () => {
  const { drag, open } = bench(5)
  await open(200)
  assert.ok((await drag(60, 500)).every(({ level }) => level === 0))
})

test('having nothing to draw does not count as fast drawing', async () => {
  const { drag, open, changeBlank } = bench(24)
  await drag(60, 500)
  await changeBlank()
  await open(100)
  assert.equal((await drag(60, 500))[0].level, 1)
})

test('without a graphics chip, the slow sharp picture waits until the slider is left alone', async () => {
  const { drag, latest } = bench(1200)
  await drag(60, 500)
  const drawn = await drag(60, 500)
  const last = drawn.pop()!
  assert.ok(drawn.every(({ level }) => 1200 / 4 ** level <= 150))
  assert.deepEqual([last.value, last.level], [latest(), 0])
  assert.ok(last.at - drawn.at(-1)!.at > 1000)
})

test('without a graphics chip, a new photo shows up quickly, and gets sharp later', async () => {
  const { drag, open } = bench(1200)
  await drag(60, 500)
  assert.deepEqual((await open(0)).map(({ level }) => level), [2, 0])
})

test('nothing runs while nothing changes', async () => {
  const { drag, refreshes } = bench(5)
  await drag(10, 100)
  const before = refreshes()
  await settled()
  assert.equal(refreshes(), before)
})

test('one failed picture does not stop the next', async () => {
  let attempts = 0
  const errors: unknown[] = []
  const pacer = createPacer(async () => {
    attempts += 1
    // The second change comes during the first picture, the third one after it.
    if (attempts === 1) pacer.request()
    await null
    if (attempts === 1) throw new Error('graphics chip went away')
  }, { now: () => 0, refresh: async () => {} }, (error) => errors.push(error))
  pacer.request()
  await settled()
  assert.equal(attempts, 2)
  pacer.request()
  await settled()
  assert.equal(attempts, 3)
  assert.equal(errors.length, 1)
})
