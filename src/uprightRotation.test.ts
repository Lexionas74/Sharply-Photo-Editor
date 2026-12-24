import assert from 'node:assert/strict'
import { test } from 'node:test'
import { remeasureRotation } from './uprightRotation.ts'

test('a photo turned upright by hand is not turned twice', () => {
  assert.equal(remeasureRotation(90, 0, 90), 0)
  assert.equal(remeasureRotation(270, 0, 270), 0)
  assert.equal(remeasureRotation(180, 0, 180), 0)
  assert.equal(remeasureRotation(450, 0, 90), 0)
})

test('a photo that was never turned opens upright', () => {
  assert.equal(remeasureRotation(0, 0, 90), 0)
  assert.equal(remeasureRotation(360, 0, 270), 0)
})

test('a photo turned some other way still looks as it was left', () => {
  assert.equal(remeasureRotation(180, 0, 90), 90)
  assert.equal(remeasureRotation(90, 0, 270), 180)
})

test('a photo that opens the same way keeps its rotation', () => {
  assert.equal(remeasureRotation(90, 0, 0), 90)
  assert.equal(remeasureRotation(180, 90, 90), 180)
})
