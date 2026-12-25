import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blurFor, detailPasses, MOST_TAPS } from './gpuPasses.ts'
import { initialAdjustments } from './imageAdjustments.ts'

// Spreads the blur's samples back over the pixels they read. A sample that
// falls between two pixels reads both, in proportion.
function weightsOf({ centre, taps }: ReturnType<typeof blurFor>): number[] {
  const reach = Math.ceil(Math.max(0, ...taps.map(([offset]) => offset)))
  const weights = new Array<number>(reach * 2 + 1).fill(0)
  weights[reach] += centre
  for (const [offset, weight] of taps) {
    const near = Math.floor(offset)
    const share = offset - near
    for (const side of [-1, 1]) {
      weights[reach + side * near] += weight * (1 - share)
      if (share > 0) weights[reach + side * (near + 1)] += weight * share
    }
  }
  return weights
}

const spreadOf = (weights: number[]) => {
  const middle = (weights.length - 1) / 2
  return weights.reduce((sum, weight, index) => sum + weight * (index - middle) ** 2, 0)
}

const close = (actual: number, expected: number, within: number, message?: string) =>
  assert.ok(Math.abs(actual - expected) <= within, `${message ?? 'value'}: ${actual} is not within ${within} of ${expected}`)

test('at full size a small blur weighs every pixel in reach the same', () => {
  for (const radius of [1, 2, 3, 4]) {
    const blur = blurFor(radius, 1)
    assert.equal(blur.shrink, 1)
    const weights = weightsOf(blur)
    assert.equal(weights.length, radius * 2 + 1)
    for (const weight of weights) close(weight, 1 / (radius * 2 + 1), 1e-9)
  }
})

test('a blur never brightens or darkens the picture', () => {
  for (const radius of [1, 2, 4, 19, 64, 160]) {
    for (const scale of [1, .4, .2, .1]) close(weightsOf(blurFor(radius, scale)).reduce((sum, weight) => sum + weight), 1, 1e-9, `radius ${radius} at ${scale}`)
  }
})

test('on a smaller copy of the photo a blur covers the same part of the picture', () => {
  // A box of 2r + 1 pixels has a variance of r(r + 1) / 3.
  for (const [radius, scale] of [[1, .4], [2, .4], [2, .5], [4, .3], [4, .5]]) {
    const blur = blurFor(radius, scale)
    assert.equal(blur.shrink, 1)
    close(spreadOf(weightsOf(blur)), scale ** 2 * radius * (radius + 1) / 3, 1e-9, `radius ${radius} at ${scale}`)
  }
})

test('a wide blur works on a shrunken copy and still covers the same area', () => {
  for (const [radius, scale] of [[19, 1], [64, 1], [160, 1], [48, .4], [160, .4]]) {
    const blur = blurFor(radius, scale)
    assert.ok(blur.shrink > 1, `radius ${radius} at ${scale} is not shrunk`)
    // Averaging blocks of pixels and reading between them both blur a little
    // on their own: a box of `shrink` pixels, then a straight line between two.
    const own = (blur.shrink ** 2 - 1) / 12 + blur.shrink ** 2 / 6
    const spread = spreadOf(weightsOf(blur)) * blur.shrink ** 2 + own
    const expected = scale ** 2 * radius * (radius + 1) / 3
    close(spread / expected, 1, 1e-6, `radius ${radius} at ${scale}`)
  }
})

test('every blur stays cheap, however wide', () => {
  for (const radius of [1, 2, 4, 8, 19, 48, 64, 160, 400]) {
    for (const scale of [1, .5, .4, .2]) {
      const { taps } = blurFor(radius, scale)
      assert.ok(taps.length <= MOST_TAPS, `radius ${radius} at ${scale} takes ${taps.length} samples each way`)
    }
  }
})

const frame = { width: 2400, height: 1600 }
const passesFor = (change: Partial<typeof initialAdjustments>, scale = 1) => detailPasses({ ...initialAdjustments, ...change }, frame, scale)

test('sliders at zero cost nothing', () => {
  assert.deepEqual(passesFor({}), [])
  assert.deepEqual(passesFor({ exposure: 40, vignette: 50 }), [])
})

test('detail runs in the same order as the reference maths', () => {
  const amounts = passesFor({ noiseReduction: 100, sharpening: 100, dehaze: 100, clarity: 100, texture: 100 }).map((pass) => pass.amount)
  assert.deepEqual(amounts, [.5, .45, .6, .8, -.6])
})

test('sharpening and noise reduction only go up', () => {
  assert.deepEqual(passesFor({ sharpening: -20, noiseReduction: -20 }), [])
})

test('only positive dehaze deepens the blacks and lifts the colour', () => {
  const [more] = passesFor({ dehaze: 50 })
  assert.deepEqual([more.crush, more.boost], [.025, 1.075])
  const [less] = passesFor({ dehaze: -50 })
  assert.deepEqual([less.amount, less.crush, less.boost], [-.3, 0, 1])
})

test('clarity and dehaze reach further on a larger photo', () => {
  // 1.2% and 4% of the short side.
  assert.deepEqual(passesFor({ clarity: 10 })[0].blur, blurFor(19, 1))
  assert.deepEqual(passesFor({ dehaze: 10 })[0].blur, blurFor(64, 1))
  assert.deepEqual(passesFor({ clarity: 10 }, .5)[0].blur, blurFor(19, .5))
})
