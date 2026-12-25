import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boxOf, fitTilted, moveBox, placeOf, resizeBox, shapeOf, turnPlace, withShape, type Box, type Handle } from './cropBox.ts'
import { angleOf, turnedSize, type Crop, type Framing, type Size } from './photoFrame.ts'

const photo = { width: 6000, height: 4000 }

// The same ones every time.
let seed = 7
const random = (from = 0, to = 1) => {
  seed = (seed * 16807) % 2147483647
  return from + (seed / 2147483647) * (to - from)
}
const any = <Item>(items: readonly Item[]) => items[Math.floor(random(0, items.length))]

const HANDLES: Handle[] = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
const shapes: Crop[] = ['original', 'square', 'portrait', 'wide', 'free']

const corner = ({ x, y, width, height }: Box, [across, down]: readonly number[], angle: number) => {
  const [right, below] = [across * width / 2, down * height / 2]
  return [x + right * Math.cos(angle) + below * Math.sin(angle), y + below * Math.cos(angle) - right * Math.sin(angle)]
}

function assertInside(box: Box, full: Size, angle: number, about: string) {
  for (const which of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const [x, y] = corner(box, which, angle)
    assert.ok(x > -1e-3 && y > -1e-3 && x < full.width + 1e-3 && y < full.height + 1e-3, `${about}: ${JSON.stringify(box)} at ${angle} has a corner at ${x}, ${y} of ${full.width} x ${full.height}`)
  }
}

function anyFraming(crop = any(shapes)): Framing {
  return {
    crop,
    rotation: any([0, 90, 180, 270]),
    straighten: any([0, random(-45, 45), random(-3, 3)]),
    place: { x: random(), y: random(), scale: random(.05, 1), ...(crop === 'free' && { ratio: random(.3, 3) }) },
  }
}

test('no crop shows anything outside the photo', () => {
  for (let time = 0; time < 5000; time += 1) {
    const framing = anyFraming()
    const size = { width: Math.round(random(100, 7000)), height: Math.round(random(100, 7000)) }
    assertInside(boxOf(framing, size), turnedSize(framing.rotation, size), angleOf(framing.straighten), JSON.stringify(framing))
  }
})

test('dragging never leaves the photo, whatever it does', () => {
  for (let time = 0; time < 5000; time += 1) {
    const framing = anyFraming()
    const full = turnedSize(framing.rotation, photo)
    const angle = angleOf(framing.straighten)
    let box = boxOf(framing, photo)
    for (let times = 0; times < 4; times += 1) {
      const by: [number, number] = [random(-5000, 5000), random(-5000, 5000)]
      const handle = any(HANDLES)
      const ratio = shapeOf(framing, full)
      const moves = any([true, false])
      const next = moves ? moveBox(box, by, full, angle) : resizeBox(box, handle, by, full, angle, ratio)
      assertInside(next, full, angle, `${handle} by ${by}`)
      assert.ok(next.width >= 1 && next.height >= 1, `${next.width} x ${next.height}`)
      if (ratio && !moves) assert.ok(Math.abs(next.width / next.height / ratio - 1) < 1e-9)
      box = next
    }
  }
})

test('the corner or side across from the one being dragged stays where it is', () => {
  for (let time = 0; time < 2000; time += 1) {
    const framing = anyFraming()
    const angle = angleOf(framing.straighten)
    const full = turnedSize(framing.rotation, photo)
    const box = boxOf(framing, photo)
    const [across, down] = any(HANDLES)
    const next = resizeBox(box, [across, down], [random(-3000, 3000), random(-3000, 3000)], full, angle, shapeOf(framing, full))
    const [before, after] = [box, next].map((box) => corner(box, [-across, -down], angle))
    assert.ok(Math.hypot(before[0] - after[0], before[1] - after[1]) < 1e-6, `${before} went to ${after}`)
  }
})

test('a corner goes where it is dragged, if there is room', () => {
  const box = { x: 3000, y: 2000, width: 2000, height: 1000 }
  assert.deepEqual(resizeBox(box, [1, 1], [100, 300], photo, 0), { x: 3050, y: 2150, width: 2100, height: 1300 })
  assert.deepEqual(resizeBox(box, [-1, 0], [-200, 700], photo, 0), { x: 2900, y: 2000, width: 2200, height: 1000 })
  // Keeping the shape, the longer way counts.
  assert.deepEqual(resizeBox(box, [1, 1], [100, 300], photo, 0, 2), { x: 3300, y: 2150, width: 2600, height: 1300 })
})

test('a box can be moved along the edge of the photo', () => {
  assert.deepEqual(moveBox({ x: 3000, y: 2000, width: 2000, height: 1000 }, [-9000, 100], photo, 0), { x: 1000, y: 2100, width: 2000, height: 1000 })
})

test('what is remembered gives the same box again', () => {
  for (let time = 0; time < 2000; time += 1) {
    const framing = anyFraming()
    const full = turnedSize(framing.rotation, photo)
    const box = resizeBox(boxOf(framing, photo), any(HANDLES), [random(-900, 900), random(-900, 900)], full, angleOf(framing.straighten), shapeOf(framing, full))
    const again = boxOf({ ...framing, place: placeOf(box, framing.crop, full) }, photo)
    // Boxes are whole pixels wide and high.
    for (const part of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(again[part] - box[part]) < 1.5, `${part}: ${box[part]} came back as ${again[part]}`)
  }
})

test('the whole photo is not a crop', () => {
  const full = { x: 3000, y: 2000, width: 6000, height: 4000 }
  assert.equal(placeOf(full, 'original', photo), undefined)
  assert.deepEqual(placeOf(full, 'free', photo), { x: .5, y: .5, scale: 1, ratio: 1.5 })
})

test('another shape keeps the middle, and a free crop starts from what is there', () => {
  const framing: Framing = { crop: 'square', rotation: 0, place: { x: .3, y: .5, scale: .5 } }
  assert.deepEqual(withShape(framing, 'wide', photo), { crop: 'wide', place: { x: .3, y: .5, scale: 1 } })
  assert.deepEqual(withShape(framing, 'original', photo), { crop: 'original', place: undefined })
  const free = withShape(framing, 'free', photo)
  assert.deepEqual(free.place, { x: .3, y: .5, scale: .5, ratio: 1 })
  assert.deepEqual(boxOf({ ...framing, ...free }, photo), boxOf(framing, photo))
})

test('turning the photo keeps the crop on the same part of it', () => {
  const place = { x: .2, y: .1, scale: .5, ratio: 2 }
  assert.deepEqual(turnPlace(place, 1), { x: .9, y: .2, scale: .5, ratio: .5 })
  assert.deepEqual(turnPlace(place, 4), place)
  assert.equal(turnPlace(undefined, 1), undefined)
  const [before, after] = [boxOf({ crop: 'free', rotation: 0, place }, photo), boxOf({ crop: 'free', rotation: 90, place: turnPlace(place, 1) }, photo)]
  assert.deepEqual([after.width, after.height], [before.height, before.width])
})

test('a tilted photo is shown whole', () => {
  assert.equal(fitTilted(photo, { width: 600, height: 400 }, 0), .1)
  assert.ok(Math.abs(fitTilted(photo, { width: 600, height: 400 }, 45) - 400 / (10000 * Math.SQRT1_2)) < 1e-9)
  assert.equal(fitTilted({ width: 60, height: 40 }, { width: 600, height: 400 }, 10), 1)
})
