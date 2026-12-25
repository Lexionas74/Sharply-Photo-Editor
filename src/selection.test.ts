import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pick, showing, type Selection } from './selection.ts'

const visible = ['a', 'b', 'c', 'd', 'e']
const select = (...keys: string[]): Selection => ({ active: keys[0], keys })

test('a click selects one photo', () => {
  assert.deepEqual(pick(select('a', 'b', 'c'), 'd', visible, 'only'), select('d'))
  assert.deepEqual(pick(select('a', 'b', 'c'), 'b', visible, 'only'), select('b'))
})

test('Ctrl-click adds a photo and keeps the one on show', () => {
  assert.deepEqual(pick(select('c'), 'a', visible, 'toggle'), { active: 'c', keys: ['a', 'c'] })
})

test('Ctrl-click takes a photo out again', () => {
  assert.deepEqual(pick({ active: 'c', keys: ['a', 'c'] }, 'a', visible, 'toggle'), select('c'))
})

test('taking out the photo on show hands over to the next one, or else the one before', () => {
  assert.deepEqual(pick({ active: 'c', keys: ['a', 'c', 'e'] }, 'c', visible, 'toggle'), { active: 'e', keys: ['a', 'e'] })
  assert.deepEqual(pick({ active: 'e', keys: ['a', 'c', 'e'] }, 'e', visible, 'toggle'), { active: 'c', keys: ['a', 'c'] })
})

test('the last photo stays selected', () => {
  assert.deepEqual(pick(select('c'), 'c', visible, 'toggle'), select('c'))
})

test('Shift-click selects everything up to that photo, in either direction', () => {
  assert.deepEqual(pick(select('b'), 'd', visible, 'range'), { active: 'b', keys: ['b', 'c', 'd'] })
  assert.deepEqual(pick(select('d'), 'b', visible, 'range'), { active: 'd', keys: ['b', 'c', 'd'] })
})

test('a second Shift-click starts from the same photo', () => {
  const first = pick(select('b'), 'e', visible, 'range')
  assert.deepEqual(pick(first, 'a', visible, 'range'), { active: 'b', keys: ['a', 'b'] })
})

test('photos that are not showing are not selected', () => {
  assert.deepEqual(showing({ active: 'b', keys: ['a', 'b', 'd'] }, ['b', 'c', 'd']), { active: 'b', keys: ['b', 'd'] })
})

test('when the photo on show is gone, another selected one takes over', () => {
  assert.deepEqual(showing({ active: 'b', keys: ['b', 'd'] }, ['a', 'c', 'd']), select('d'))
})

test('when none of them are left, the first photo is selected', () => {
  assert.deepEqual(showing(select('x'), visible), select('a'))
  assert.deepEqual(showing({ active: '', keys: [] }, visible), select('a'))
})

test('nothing is selected when nothing is showing', () => {
  assert.deepEqual(showing(select('a'), []), { active: '', keys: [] })
})

test('selected photos are in the order they are shown in', () => {
  assert.deepEqual(showing({ active: 'd', keys: ['d', 'a', 'c'] }, visible).keys, ['a', 'c', 'd'])
})
