import assert from 'node:assert/strict'
import { test } from 'node:test'
import { columnsIn, rangeInSight, scrollTo } from './visibleRange.ts'

const list = { count: 100, size: 50, space: 200, spare: 0 }

test('only the items in sight are in the page', () => {
  assert.deepEqual(rangeInSight({ ...list, scrolled: 0 }), { first: 0, last: 4 })
  assert.deepEqual(rangeInSight({ ...list, scrolled: 500 }), { first: 10, last: 14 })
  assert.deepEqual(rangeInSight({ ...list, scrolled: 510 }), { first: 10, last: 15 })
})

test('and a few before and after them, as far as there are any', () => {
  assert.deepEqual(rangeInSight({ ...list, scrolled: 500, spare: 2 }), { first: 8, last: 16 })
  assert.deepEqual(rangeInSight({ ...list, scrolled: 0, spare: 2 }), { first: 0, last: 6 })
  assert.deepEqual(rangeInSight({ ...list, scrolled: 4800, spare: 2 }), { first: 94, last: 100 })
})

test('a list that starts further down, is empty, or got shorter', () => {
  assert.deepEqual(rangeInSight({ ...list, scrolled: -150 }), { first: 0, last: 1 })
  assert.deepEqual(rangeInSight({ ...list, scrolled: -900 }), { first: 0, last: 0 })
  assert.deepEqual(rangeInSight({ ...list, count: 0, scrolled: 0 }), { first: 0, last: 0 })
  assert.deepEqual(rangeInSight({ ...list, count: 3, scrolled: 4000 }), { first: 3, last: 3 })
})

test('scrolls no further than it takes', () => {
  const to = (item: number) => scrollTo(item, { size: 50, scrolled: 500, space: 200, room: 10 })
  assert.equal(to(11), 500)
  assert.equal(to(5), 240)
  assert.equal(to(20), 860)
})

test('as many columns as fit, and at least one', () => {
  assert.equal(columnsIn(1000, 250, 4), 3)
  assert.equal(columnsIn(1012, 250, 4), 4)
  assert.equal(columnsIn(100, 250, 4), 1)
})
