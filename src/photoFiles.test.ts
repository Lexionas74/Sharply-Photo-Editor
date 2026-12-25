import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeInBrowser } from '../tests/page.ts'

// Runs in the page, before the tests. Stands in for the other half of the app,
// `decode_raw` in src-tauri/src/lib.rs.
async function setUp() {
  const { developPreview, pictureToEdit, pictureToExport } = await import(`/photoFiles`)
  const calls: unknown[] = []
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, file: unknown, { headers }: { headers: Record<string, string> }) => {
        calls.push([command, file instanceof ArrayBuffer ? [...new Uint8Array(file)] : 'not bytes', headers])
        const details = new TextEncoder().encode(JSON.stringify({ cameraMake: 'Canon', cameraModel: 'EOS R50 – “mine”'.repeat(20), profile: headers.profile, turn: 90 }))
        const reply = new Uint8Array(4 + details.length + 3)
        new DataView(reply.buffer).setUint32(0, details.length, true)
        reply.set(details, 4)
        reply.set([137, 80, 255], 4 + details.length)
        return reply.buffer
      },
    },
  })
  const photo = (kind: string, key: string) => ({ kind, key, file: new File([new Uint8Array([1, 2, 255])], key) })
  Object.assign(window, { bench: { developPreview, pictureToEdit, pictureToExport, photo, calls } })
}

describeInBrowser('reading photo files', setUp, (run) => {
  test('a RAW file is developed, and comes with the camera it is from', async () => {
    const result = await run(async () => {
      const { developPreview, photo, calls } = (window as any).bench
      const { picture, ...details } = await developPreview(photo('RAW', 'a').file, 'a', 'nikon')
      return { type: picture.type, bytes: [...new Uint8Array(await picture.arrayBuffer())], details, calls }
    })
    assert.deepEqual(result.calls, [['decode_raw', [1, 2, 255], { profile: 'nikon', size: 'preview' }]])
    assert.deepEqual([result.type, result.bytes], ['image/png', [137, 80, 255]])
    assert.deepEqual(result.details, { cameraMake: 'Canon', cameraModel: 'EOS R50 – “mine”'.repeat(20), profile: 'nikon', turn: 90 })
  })

  test('a RAW file is developed once per profile while editing, and at full size to export', async () => {
    const headers = await run(async () => {
      const { pictureToEdit, pictureToExport, photo, calls } = (window as any).bench
      calls.length = 0
      const b = photo('RAW', 'b')
      for (const profile of ['auto', 'sony', 'auto']) await pictureToEdit(b, profile)
      await pictureToExport(b, 'sony')
      return calls.map(([, , headers]: [string, unknown, unknown]) => headers)
    })
    assert.deepEqual(headers, [{ profile: 'auto', size: 'preview' }, { profile: 'sony', size: 'preview' }, { profile: 'sony', size: 'full' }])
  })

  test('any other photo is used as it is', async () => {
    assert.deepEqual(await run(async () => {
      const { pictureToEdit, pictureToExport, photo, calls } = (window as any).bench
      calls.length = 0
      const c = photo('JPG', 'c')
      return [await pictureToEdit(c, 'auto') === c.file, await pictureToExport(c, 'auto') === c.file, calls.length]
    }), [true, true, 0])
  })

  test('a file that is no longer there gives a reason that helps', async () => {
    const reasons = await run(async () => {
      const { pictureToEdit, photo } = (window as any).bench
      const gone = (kind: string) => {
        const lost = photo(kind, `lost ${kind}`)
        lost.file.slice = () => ({ arrayBuffer: async () => { throw new DOMException('The object can not be found here.', 'NotFoundError') } })
        return pictureToEdit(lost, 'auto').then(() => 'worked', (error: Error) => error.message)
      }
      return [await gone('RAW'), await gone('JPG')]
    })
    for (const reason of reasons) assert.match(reason, /can't be read any more.*card or drive/)
  })
})
