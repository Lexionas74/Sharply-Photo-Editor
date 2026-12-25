import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changeEach, changedKeys, packed, savePreset, sharedMarks, unpacked, withKeysOfToday, withLook, withPasted } from './catalog.ts'
import { initialAdjustments } from './imageAdjustments.ts'

const NONE = { rating: 0, flagged: false }
const [a, b] = [{ key: 'a' }, { key: 'b' }]

test('every photo gets the change, and the others stay as they are', () => {
  const before = { a: { rating: 1, flagged: true }, c: { rating: 5, flagged: false } }
  const after = changeEach(before, [a, b], NONE, () => ({ rating: 3 }))
  assert.deepEqual(after, { a: { rating: 3, flagged: true }, b: { rating: 3, flagged: false }, c: { rating: 5, flagged: false } })
  assert.equal(after.c, before.c)
  assert.equal(before.a.rating, 1)
})

test('when nothing changes, nothing is new', () => {
  const before = { a: { rating: 1, flagged: true } }
  assert.equal(changeEach(before, [a, b], NONE, (current) => ({ rating: current.rating })), before)
})

test('only photos that changed are stamped', () => {
  const before = { a: { rating: 1, flagged: false } }
  assert.deepEqual(changeEach(before, [a, b], NONE, () => ({ rating: 1 }), (photo) => ({ from: photo.key })), {
    a: { rating: 1, flagged: false },
    b: { rating: 1, flagged: false, from: 'b' },
  })
})

test('finds what is different between two versions', () => {
  const [same, old, next] = [{ n: 1 }, { n: 2 }, { n: 3 }]
  assert.deepEqual(changedKeys({ same, old, gone: old }, { same, old: next, added: next }), ['old', 'gone', 'added'])
  assert.deepEqual(changedKeys({ same }, { same }), [])
})

const marks = (rating: number, favorite: boolean, flagged: boolean, ...keywords: string[]) => ({ rating, favorite, flagged, keywords })

test('the marks of one photo are its own', () => {
  assert.deepEqual(sharedMarks([marks(3, true, false, 'beach')]), marks(3, true, false, 'beach'))
})

test('the marks of several photos are what they have in common', () => {
  assert.deepEqual(sharedMarks([marks(3, true, false, 'Beach', 'sun'), marks(3, false, false, 'beach')]), marks(3, false, false, 'Beach'))
  assert.equal(sharedMarks([marks(3, true, true), marks(4, true, true)]).rating, 0)
})

// Only as many sliders as it takes.
const edits = (exposure: number, change: object = {}) => ({ adjustments: { exposure }, rotation: 0, straighten: undefined, crop: 'original', place: undefined, profile: 'auto', ...change }) as any
const copied = { edits: edits(40, { rotation: 90, crop: 'square', profile: 'leica', turn: 90 }), isRaw: true }

test('pasting leaves out crop and rotation', () => {
  assert.deepEqual(withPasted(edits(5, { rotation: 180, crop: 'wide' }), copied, { crop: false, rotation: false }, true), edits(40, { rotation: 180, crop: 'wide', profile: 'leica' }))
})

test('crop and rotation can each be pasted too', () => {
  const target = edits(5, { rotation: 180, crop: 'wide' })
  assert.deepEqual(withPasted(target, copied, { crop: true, rotation: false }, true), edits(40, { rotation: 180, crop: 'square', profile: 'leica' }))
  assert.deepEqual(withPasted(target, copied, { crop: false, rotation: true }, true), edits(40, { rotation: 90, crop: 'wide', profile: 'leica' }))
})

test('a crop is pasted with its place, and a rotation with its angle', () => {
  const place = { x: .3, y: .4, scale: .5 }
  const from = { edits: edits(1, { crop: 'wide', place, rotation: 90, straighten: 2.5 }), isRaw: false }
  const pasted = (crop: boolean, rotation: boolean) => withPasted(edits(2, { crop: 'square', straighten: -1 }), from, { crop, rotation }, false)
  assert.deepEqual(pasted(true, false), edits(1, { crop: 'wide', place, straighten: -1 }))
  assert.deepEqual(pasted(false, true), edits(1, { crop: 'square', rotation: 90, straighten: 2.5 }))
})

test('work that was saved under older names of photos is found', () => {
  const before = { marks: { 'a|b.jpg|7|1700000000123': 1, 'c.jpg|8|1700000000000': 2 }, edits: { 'old.jpg|9|-1500': 3 }, collections: [{ name: 'x', photoKeys: ['c.jpg|8|1700000000999', 'c.jpg|8|1700000000000'] }], presets: [] }
  assert.deepEqual(withKeysOfToday(before), {
    marks: { 'a|b.jpg|7|1700000000000': 1, 'c.jpg|8|1700000000000': 2 },
    edits: { 'old.jpg|9|-2000': 3 },
    collections: [{ name: 'x', photoKeys: ['c.jpg|8|1700000000000'] }],
    presets: [],
  })
})

test('sliders at 0 take no room, and come back in the same order', () => {
  const photo = edits(0, { adjustments: { ...initialAdjustments, exposure: 5 } })
  const matte = { name: 'Matte', adjustments: { ...initialAdjustments, vignette: 9 } }
  const text = packed({ edits: { photo }, presets: [matte] })
  assert.match(text, /"adjustments":\{"exposure":5\}/)
  assert.match(text, /"adjustments":\{"vignette":9\}/)
  const saved = JSON.parse(text)
  assert.equal(JSON.stringify(unpacked(saved.edits.photo)), JSON.stringify(photo))
  assert.equal(JSON.stringify(unpacked(saved.presets[0])), JSON.stringify(matte))
  // The way it was saved before version 0.4.2.
  assert.equal(JSON.stringify(unpacked(JSON.parse(JSON.stringify(photo)))), JSON.stringify(photo))
})

test('how far Sharply turned the copied photo is not pasted', () => {
  assert.equal(withPasted(edits(5, { turn: 270 }), copied, { crop: true, rotation: true }, true).turn, 270)
})

test('camera profiles only go from RAW photos to RAW photos', () => {
  assert.equal(withPasted(edits(5, { profile: 'canon' }), { ...copied, isRaw: false }, { crop: false, rotation: false }, true).profile, 'canon')
  assert.equal(withPasted(edits(5, { profile: 'canon' }), copied, { crop: false, rotation: false }, false).profile, 'canon')
  assert.equal(withLook(edits(5, { profile: 'canon' }), { adjustments: edits(1).adjustments, profile: 'sony' }, true).profile, 'sony')
  assert.equal(withLook(edits(5, { profile: 'canon' }), { adjustments: edits(1).adjustments }, true).profile, 'canon')
})

const preset = (name: string, exposure: number) => ({ name, adjustments: edits(exposure).adjustments })

test('presets are kept in the order they were saved in', () => {
  assert.deepEqual(savePreset([preset('Warm', 1)], preset('Matte', 2)), [preset('Warm', 1), preset('Matte', 2)])
})

test('saving a preset under a name that exists replaces it', () => {
  assert.deepEqual(savePreset([preset('Warm', 1), preset('Matte', 2)], preset('warm', 3)), [preset('warm', 3), preset('Matte', 2)])
})
