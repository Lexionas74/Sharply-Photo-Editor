import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { saveSoon } from './saveSoon.ts'

beforeEach((context) => (context as any).mock.timers.enable({ apis: ['setTimeout'] }))

const setUp = () => {
  const saved: number[] = []
  return { saved, ...saveSoon((value: number) => saved.push(value), 300) }
}

test('many changes in a row are saved once, with the last one', (context) => {
  const { saved, change } = setUp()
  for (let value = 1; value <= 50; value += 1) {
    change(value)
    context.mock.timers.tick(16)
  }
  assert.deepEqual(saved, [])
  context.mock.timers.tick(300)
  assert.deepEqual(saved, [50])
})

test('changes further apart are each saved', (context) => {
  const { saved, change } = setUp()
  for (const value of [1, 2]) {
    change(value)
    context.mock.timers.tick(300)
  }
  assert.deepEqual(saved, [1, 2])
})

test('what is waiting can be saved right away, and is not saved again', (context) => {
  const { saved, change, finish } = setUp()
  change(1)
  finish()
  assert.deepEqual(saved, [1])
  finish()
  context.mock.timers.tick(300)
  assert.deepEqual(saved, [1])
})
