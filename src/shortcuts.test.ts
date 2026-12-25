import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shortcutOf, sortingKeyOf } from './shortcuts.ts'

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

const plain = (key: string, keys: object = {}, focus?: 'text' | 'slider') => sortingKeyOf({ key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...keys }, focus)

test('arrow keys go through photos, and with Shift they select them', () => {
  assert.deepEqual(plain('ArrowRight'), { does: 'move', to: 'right', extend: false })
  assert.deepEqual(plain('ArrowUp', { shiftKey: true }), { does: 'move', to: 'up', extend: true })
  assert.equal(plain('ArrowUp', { altKey: true }), undefined)
  assert.equal(plain('ArrowUp', { ctrlKey: true }), undefined)
})

test('number keys rate photos', () => {
  for (const stars of [0, 1, 2, 3, 4, 5]) assert.deepEqual(plain(String(stars)), { does: 'rate', stars })
  assert.equal(plain('6'), undefined)
  assert.equal(plain('Enter'), undefined)
})

test('number keys work on keyboards that type something else with them', () => {
  assert.deepEqual(plain('&', { code: 'Digit1' }), { does: 'rate', stars: 1 })
  assert.deepEqual(plain('1', { code: 'Digit1', shiftKey: true }), { does: 'rate', stars: 1 })
  // Shift and 1 elsewhere.
  assert.equal(plain('!', { code: 'Digit1', shiftKey: true }), undefined)
})

test('text boxes, menus and sliders keep the keys that they need', () => {
  assert.equal(plain('3', {}, 'text'), undefined)
  assert.equal(plain('ArrowLeft', {}, 'text'), undefined)
  assert.equal(plain('ArrowLeft', {}, 'slider'), undefined)
  assert.deepEqual(plain('3', {}, 'slider'), { does: 'rate', stars: 3 })
})
