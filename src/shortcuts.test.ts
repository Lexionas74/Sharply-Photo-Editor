import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shortcutOf } from './shortcuts.ts'

const press = (key: string, keys: object = {}, isTyping = false) => shortcutOf({ key, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false, ...keys }, isTyping)

test('every shortcut does what the help center says', () => {
  assert.equal(press('k'), 'search')
  assert.equal(press('d'), 'develop')
  assert.equal(press('a'), 'selectAll')
  assert.equal(press('c'), 'copy')
  assert.equal(press('v'), 'paste')
  assert.equal(press('z'), 'undo')
  assert.equal(press('Z', { shiftKey: true }), 'redo')
  assert.equal(press('y'), 'redo')
})

test('Caps Lock makes no difference', () => {
  assert.equal(press('Z'), 'undo')
  assert.equal(press('z', { shiftKey: true }), 'redo')
})

test('the command key works like Ctrl', () => {
  assert.equal(press('z', { ctrlKey: false, metaKey: true }), 'undo')
})

test('keys without Ctrl, with Alt, or with an extra Shift do nothing', () => {
  assert.equal(press('z', { ctrlKey: false }), undefined)
  assert.equal(press('z', { altKey: true }), undefined)
  assert.equal(press('c', { shiftKey: true }), undefined)
  assert.equal(press('x'), undefined)
})

test('while typing, the keys for editing text belong to the text', () => {
  for (const key of ['a', 'c', 'v', 'z', 'y']) assert.equal(press(key, {}, true), undefined, key)
  assert.equal(press('z', { shiftKey: true }, true), undefined)
  assert.equal(press('k', {}, true), 'search')
  assert.equal(press('d', {}, true), 'develop')
})
