import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportedSize, initialOptions, isEdge, optionsFrom, watermarkPlace, type Corner } from './exportOptions.ts'

test('options are remembered', () => {
  const options = { ...initialOptions, isSmaller: true, edge: 1080, text: '© Zoë', watermark: 'text' as const }
  assert.deepEqual(optionsFrom(JSON.stringify(options)), options)
})

test('anything that makes no sense is left at what it was at first', () => {
  for (const saved of [null, '', 'nonsense', 'null', '7', '[]', '{}']) assert.deepEqual(optionsFrom(saved), initialOptions, String(saved))
  assert.deepEqual(optionsFrom('{"edge": "big", "quality": 80, "gone": 1}'), { ...initialOptions, quality: 80 })
  assert.equal(optionsFrom('{"edge": 3}').edge, initialOptions.edge)
  assert.deepEqual([99, 100, 20000, 20001, 10.5, NaN].map(isEdge), [false, true, true, false, false, false])
})

test('where a photo was taken stays private unless it is asked for', () => {
  assert.equal(initialOptions.location, false)
})

test('photos get smaller, but never larger', () => {
  assert.deepEqual(exportedSize({ width: 6000, height: 4000 }, { isSmaller: true, edge: 2048 }), { width: 2048, height: 1365 })
  assert.deepEqual(exportedSize({ width: 4000, height: 6000 }, { isSmaller: true, edge: 9000 }), { width: 4000, height: 6000 })
  assert.deepEqual(exportedSize({ width: 6000, height: 4000 }, { isSmaller: false, edge: 100 }), { width: 6000, height: 4000 })
})

const place = (picture: [number, number], corner: Corner, size = 20, mark = { width: 400, height: 100 }) => {
  const [width, height] = picture
  const { x, y, ...rest } = watermarkPlace({ width, height }, mark, { corner, size, opacity: 50 })
  return [x * width, y * height, rest.width * width, rest.height * height].map(Math.round)
}

test('a watermark goes in its corner, with some room around it', () => {
  assert.deepEqual(place([6000, 4000], 'top left'), [125, 125, 1000, 250])
  assert.deepEqual(place([6000, 4000], 'bottom right'), [4875, 3625, 1000, 250])
  assert.deepEqual(place([6000, 4000], 'centre'), [2500, 1875, 1000, 250])
  assert.deepEqual(place([4000, 6000], 'top right'), [2875, 125, 1000, 250])
})

test('a watermark is never larger than the photo', () => {
  for (const mark of [{ width: 4000, height: 10 }, { width: 10, height: 4000 }]) {
    for (const picture of [[6000, 1000], [1000, 6000]] as [number, number][]) {
      const [x, y, width, height] = place(picture, 'bottom left', 100, mark)
      assert.ok(x >= 0 && y >= 0 && x + width <= picture[0] && y + height <= picture[1], `${[x, y, width, height]} on ${picture}`)
    }
  }
})
