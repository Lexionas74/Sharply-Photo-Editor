import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeExport, exportAll } from './exportAll.ts'

const run = async (photos: string[], save: (photo: string) => Promise<void>, stopAfter = Infinity) => {
  const progress: number[] = []
  const result = await exportAll(photos, save, { onProgress: (done) => progress.push(done), isStopped: () => progress.length > stopAfter })
  return { ...result, progress }
}

test('photos are saved one at a time, in order', async () => {
  const log: string[] = []
  const result = await run(['a', 'b'], async (photo) => {
    log.push(`start ${photo}`)
    await Promise.resolve()
    log.push(`end ${photo}`)
  })
  assert.deepEqual(log, ['start a', 'end a', 'start b', 'end b'])
  assert.deepEqual(result, { saved: 2, failed: [], stopped: false, progress: [0, 1, 2] })
})

test('a photo that fails is listed, and the rest are still saved', async () => {
  const saved: string[] = []
  const result = await run(['a', 'gone', 'b'], async (photo) => {
    if (photo === 'gone') throw new Error("The file can't be read any more.")
    saved.push(photo)
  })
  assert.deepEqual(saved, ['a', 'b'])
  assert.deepEqual(result, { saved: 2, failed: [{ photo: 'gone', reason: "The file can't be read any more." }], stopped: false, progress: [0, 1, 2, 3] })
})

test('reasons that are plain text are kept', async () => {
  const { failed } = await run(['a'], () => Promise.reject('No space left on device'))
  assert.deepEqual(failed, [{ photo: 'a', reason: 'No space left on device' }])
})

test('stopping finishes the current photo and leaves the rest', async () => {
  const saved: string[] = []
  const result = await run(['a', 'b', 'c'], async (photo) => { saved.push(photo) }, 1)
  assert.deepEqual(saved, ['a'])
  assert.deepEqual(result, { saved: 1, failed: [], stopped: true, progress: [0, 1] })
})

test('two at once start in order, and never more than two', async () => {
  const log: string[] = []
  const release: Record<string, () => void> = {}
  const finished = exportAll(['a', 'b', 'c', 'd'], (photo) => {
    log.push(photo)
    return new Promise<void>((resolve, reject) => { release[photo] = () => photo === 'd' || photo === 'b' ? reject(photo) : resolve() })
  }, { atOnce: 2, onProgress: () => {}, isStopped: () => false })
  const then = () => new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(log, ['a', 'b'])
  release.b()
  await then()
  assert.deepEqual(log, ['a', 'b', 'c'])
  release.c()
  await then()
  release.d()
  await then()
  release.a()
  // In the order of the photos, not the one they failed in.
  assert.deepEqual(await finished, { saved: 2, failed: [{ photo: 'b', reason: 'b' }, { photo: 'd', reason: 'd' }], stopped: false })
})

test('stopping during the last photo leaves nothing out', async () => {
  assert.equal((await run(['a'], async () => {}, 1)).stopped, false)
})

const outcome = (saved: number, failed: number, stopped = false) => describeExport({ saved, failed: new Array(failed), stopped }, 12, 'Wedding')

test('says how it went', () => {
  assert.equal(outcome(12, 0), '12 photos exported to Wedding.')
  assert.equal(outcome(5, 0, true), 'Stopped. 5 of 12 photos exported to Wedding.')
  assert.equal(outcome(10, 2), "10 of 12 photos exported to Wedding. These couldn't be exported:")
  assert.equal(outcome(11, 1), "11 of 12 photos exported to Wedding. This one couldn't be exported:")
  assert.equal(outcome(0, 12), "None of the photos were exported to Wedding. These couldn't be exported:")
  assert.equal(outcome(0, 0, true), 'Stopped. None of the photos were exported to Wedding.')
})

test('one photo needs no counting', () => {
  assert.equal(describeExport({ saved: 1, failed: [], stopped: false }, 1, 'Downloads'), 'Exported to Downloads.')
  assert.equal(describeExport({ saved: 0, failed: new Array(1), stopped: false }, 1, 'Downloads'), "The photo couldn't be exported:")
})
