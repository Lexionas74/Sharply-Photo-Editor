import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitFrame, frameOf } from './photoFrame.ts'

const frame = (rotation: number, crop: 'original' | 'square' | 'portrait' | 'wide', width = 6000, height = 4000) => frameOf({ rotation, crop }, width, height)
const size = ({ width, height }: { width: number; height: number }) => [width, height]

test('an uncropped picture keeps its size, and turning it swaps the sides', () => {
  assert.deepEqual(size(frame(0, 'original')), [6000, 4000])
  assert.deepEqual(size(frame(90, 'original')), [4000, 6000])
  assert.deepEqual(size(frame(540, 'original')), [6000, 4000])
})

test('a crop is the largest one that fits, after turning', () => {
  assert.deepEqual(size(frame(0, 'square')), [4000, 4000])
  assert.deepEqual(size(frame(0, 'portrait')), [3200, 4000])
  assert.deepEqual(size(frame(0, 'wide')), [6000, 3375])
  assert.deepEqual(size(frame(90, 'wide')), [4000, 2250])
})

// Positions are fractions of the original photo: [0, 0] is its top left corner.
test('turning clockwise puts the bottom left corner of the photo at the top left', () => {
  const corner = (rotation: number) => frame(rotation, 'original').corner
  assert.deepEqual(corner(0), [0, 0])
  assert.deepEqual(corner(90), [0, 1])
  assert.deepEqual(corner(180), [1, 1])
  assert.deepEqual(corner(270), [1, 0])
  assert.deepEqual(corner(-90), [1, 0])
})

test('moving across a picture turned clockwise moves up the photo, and moving down it moves right', () => {
  const { across, down } = frame(90, 'original')
  assert.deepEqual(across, [0, -1])
  assert.deepEqual(down, [1, 0])
})

test('a crop is taken from the middle of the photo', () => {
  // 1000 of the 6000 pixels go from each side.
  const { corner, across, down } = frame(0, 'square')
  assert.deepEqual(corner, [1000 / 6000, 0])
  assert.deepEqual(across, [4000 / 6000, 0])
  assert.deepEqual(down, [0, 1])
})

test('an odd number of spare pixels still starts the crop on a whole pixel', () => {
  // 103 x 100 leaves 3 pixels over: 1 on the left and 2 on the right.
  assert.deepEqual(frame(0, 'square', 103, 100).corner, [1 / 103, 0])
})

test('the picture is as large as the space allows, but never larger than it is', () => {
  const css = (width: number, height: number, picture = { width: 6000, height: 4000 }) => {
    const { shown } = fitFrame(picture, { width, height }, { zoom: 1, density: 1, detail: 1 })
    return [shown.width, shown.height]
  }
  assert.deepEqual(css(1200, 1000), [1200, 800])
  assert.deepEqual(css(1200, 600), [900, 600])
  assert.deepEqual(css(1200, 1000, { width: 300, height: 200 }), [300, 200])
})

test('the picture is drawn with one pixel for every pixel of the screen', () => {
  const drawn = (zoom: number, density: number) => {
    const { pixels } = fitFrame({ width: 6000, height: 4000 }, { width: 1200, height: 1000 }, { zoom, density, detail: 1 })
    return [pixels.width, pixels.height]
  }
  assert.deepEqual(drawn(1, 1), [1200, 800])
  assert.deepEqual(drawn(1, 2), [2400, 1600])
  assert.deepEqual(drawn(1.5, 1), [1800, 1200])
})

test('zooming in never draws more pixels than the copy being edited has', () => {
  // A 2400 pixel copy of a 6000 pixel photo holds 40% of its detail.
  const { shown, pixels } = fitFrame({ width: 6000, height: 4000 }, { width: 1500, height: 1000 }, { zoom: 2, density: 1, detail: .4 })
  assert.deepEqual([shown.width, pixels.width, pixels.height], [1500, 2400, 1600])
})

test('a picture that is not a whole number of screen pixels wide is not blurred by it', () => {
  const { shown, pixels } = fitFrame({ width: 6000, height: 4000 }, { width: 1000.3, height: 1000 }, { zoom: 1, density: 1.5, detail: 1 })
  assert.equal(shown.width * 1.5, pixels.width)
  assert.equal(shown.height * 1.5, pixels.height)
})

test('there is always something to draw, even with no space', () => {
  const { pixels } = fitFrame({ width: 6000, height: 4000 }, { width: 0, height: 0 }, { zoom: 1, density: 1, detail: 1 })
  assert.deepEqual(pixels, { width: 1, height: 1 })
})

const placed = (framing: object) => frameOf({ rotation: 0, crop: 'original', ...framing }, 6000, 4000)

test('a crop is taken from the place that was chosen, on whole pixels', () => {
  const { width, height, corner } = placed({ crop: 'square', place: { x: .25, y: .5, scale: .5 } })
  assert.deepEqual([width, height, ...corner], [2000, 2000, 500 / 6000, 1000 / 4000])
})

test('a place outside the photo is moved inside', () => {
  assert.deepEqual(placed({ crop: 'square', place: { x: 0, y: 5, scale: .5 } }).corner, [0, .5])
})

test('straightening a photo crops off the empty corners', () => {
  for (const [rotation, straighten] of [[0, 3], [90, -7], [180, 45], [270, .1]]) {
    const { corner, across, down } = placed({ rotation, straighten })
    for (const [right, below] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const point = [0, 1].map((axis) => corner[axis] + right * across[axis] + below * down[axis])
      assert.ok(point.every((value) => value > -1e-9 && value < 1 + 1e-9), `${rotation} and ${straighten} shows ${point}`)
    }
  }
})

test('a photo is turned clockwise to straighten it', () => {
  // So going right in the picture goes up in the photo.
  const { across, down, width, height } = placed({ straighten: 10 })
  assert.ok(Math.abs(across[0] * 6000 - width * Math.cos(Math.PI / 18)) < 1e-6)
  assert.ok(Math.abs(across[1] * 4000 + width * Math.sin(Math.PI / 18)) < 1e-6)
  assert.ok(Math.abs(down[0] * 6000 - height * Math.sin(Math.PI / 18)) < 1e-6)
})

test('straightening keeps the shape', () => {
  for (const crop of ['original', 'square', 'portrait', 'wide']) {
    const [straight, tilted] = [placed({ crop }), placed({ crop, straighten: 5 })]
    assert.ok(tilted.width < straight.width)
    assert.ok(Math.abs(tilted.width / tilted.height - straight.width / straight.height) < .001)
  }
})
