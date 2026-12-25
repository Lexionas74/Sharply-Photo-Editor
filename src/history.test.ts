import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amend, record, redo, startHistory, undo, type History } from './history.ts'

const after = (...states: string[]) => states.reduce((history, state) => record(history, state), startHistory('start'))
const drag = (history: History<string>, step: object, ...states: string[]) => states.reduce((current, state) => record(current, state, step), history)

test('undo and redo go back and forth', () => {
  const history = after('a', 'b')
  assert.equal(undo(history).present, 'a')
  assert.equal(undo(undo(history)).present, 'start')
  assert.equal(redo(undo(undo(history))).present, 'a')
  assert.equal(redo(redo(undo(undo(history)))).present, 'b')
})

test('at either end, undo and redo change nothing', () => {
  const fresh = startHistory('start')
  assert.equal(undo(fresh), fresh)
  assert.equal(redo(fresh), fresh)
})

test('a new change drops what could be redone', () => {
  const history = record(undo(after('a', 'b')), 'c')
  assert.equal(redo(history).present, 'c')
  assert.equal(undo(history).present, 'a')
})

test('one drag of a slider is one step', () => {
  const history = drag(after('a'), {}, '1', '2', '3')
  assert.equal(history.present, '3')
  assert.equal(undo(history).present, 'a')
  assert.equal(redo(undo(history)).present, '3')
})

test('two drags are two steps', () => {
  const history = drag(drag(startHistory('start'), {}, '1', '2'), {}, '3', '4')
  assert.equal(undo(history).present, '2')
  assert.equal(undo(undo(history)).present, 'start')
})

test('a drag that something else came between is two steps', () => {
  const step = {}
  const history = drag(record(drag(startHistory('start'), step, '1'), 'other'), step, '2')
  assert.equal(undo(history).present, 'other')
})

test('dragging on after an undo starts a new step', () => {
  const step = {}
  const history = drag(undo(drag(after('a'), step, '1')), step, '2')
  assert.equal(undo(history).present, 'a')
})

test('a change that changes nothing is no step', () => {
  const history = undo(after('a', 'b'))
  assert.equal(record(history, 'a'), history)
})

test('only the last 100 steps are kept', () => {
  let history = after(...Array.from({ length: 150 }, (_, index) => `${index}`))
  let steps = 0
  while (undo(history) !== history) {
    history = undo(history)
    steps += 1
  }
  assert.equal(steps, 100)
  assert.equal(history.present, '49')
})

test('amending reaches every state, and is no step', () => {
  const history = amend(undo(after('a', 'b')), (state) => `${state}!`)
  assert.equal(history.present, 'a!')
  assert.equal(undo(history).present, 'start!')
  assert.equal(redo(history).present, 'b!')
})
