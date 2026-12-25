import assert from 'node:assert/strict'
import { test } from 'node:test'
import { initialAdjustments, processImage, type Adjustments } from './imageAdjustments.ts'

// Edits a small picture given as rows of [red, green, blue] pixels.
function edited(rows: number[][][], change: Partial<Adjustments>): number[][][] {
  const [width, height] = [rows[0].length, rows.length]
  const data = new Uint8ClampedArray(rows.flat().flatMap((pixel) => [...pixel, 255]))
  processImage({ data, width, height }, { ...initialAdjustments, ...change })
  return rows.map((row, y) => row.map((_, x) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)]))
}

test('50 on the exposure slider is one stop, which doubles the light', () => {
  // 100 is 12.74% of full light; twice that, 25.49%, is written as 138.
  assert.deepEqual(edited([[[100, 100, 100]]], { exposure: 50 }), [[[138, 138, 138]]])
  assert.deepEqual(edited([[[138, 138, 138]]], { exposure: -50 }), [[[100, 100, 100]]])
})

test('a warmer picture has more red and less blue', () => {
  assert.deepEqual(edited([[[100, 100, 100]]], { temperature: 50 }), [[[115, 100, 85]]])
})

test('contrast follows its S-curve exactly, at every brightness', () => {
  for (const contrast of [-100, -40, 23, 100]) {
    const steepness = (contrast / 100) * 3.4
    const sigmoid = (value: number) => 1 / (1 + Math.exp(-steepness * (value - 0.5)))
    const greys = Array.from({ length: 256 }, (_, value) => value)
    const expected = [...Uint8ClampedArray.from(greys, (value) => ((sigmoid(value / 255) - sigmoid(0)) / (sigmoid(1) - sigmoid(0))) * 255)]
    const row = (values: number[]) => [values.map((value) => [value, value, value])]
    assert.deepEqual(edited(row(greys), { contrast }), row(expected))
  }
})

test('a blur treats rows and columns alike and repeats the pixels at the edge', () => {
  // Noise reduction at 100 mixes in 60% of the average of the 9 pixels around
  // each one. The first pixel here sees 6 black ones and 3 white: 85.
  const grey = (value: number) => [value, value, value]
  const row = [grey(0), grey(0), grey(255)]
  const expected = [grey(51), grey(68), grey(187)]
  assert.deepEqual(edited([row], { noiseReduction: 100 }), [expected])
  assert.deepEqual(edited(row.map((pixel) => [pixel]), { noiseReduction: 100 }), expected.map((pixel) => [pixel]))
})
