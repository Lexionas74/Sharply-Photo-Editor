import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeInBrowser } from '../tests/page.ts'

// Runs in the page, before the tests. Stands in for the other half of the app,
// src-tauri/src/library.rs.
async function setUp() {
  const calls: unknown[] = []
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      convertFileSrc: (path: string, protocol: string) => `${protocol}://localhost/${path}`,
      invoke: async (command: string, input: unknown) => {
        calls.push([command, input])
        if (command === 'open_photo') return new Uint8Array([1, 2, 255]).buffer
        return (window as any).reply
      },
    },
  })
  Object.assign(window, { bench: { ...await import(`/photoFiles`), calls } })
}

const saved = { key: 'k', path: '/home/zoë/a.b/DSC 1.final.NEF', kind: 'RAW', cameraMake: 'Nikon', id: 'abc', developedAs: 'auto' }

describeInBrowser('reading photo files', setUp, (run) => {
  const photoOf = (photo: object) => run((photo) => (window as any).bench.photoOf(photo), photo)

  test('a photo gets its names from where it is', async () => {
    const { fileName, title, folder, location, thumbnail } = await photoOf(saved)
    assert.deepEqual([fileName, title, folder], ['DSC 1.final.NEF', 'DSC 1.final', '/home/zoë/a.b'])
    assert.equal(location, 'Nikon RAW import')
    assert.equal(thumbnail, 'thumbnail://localhost/abc?auto')
  })

  test('paths can be from Windows, and names can have a backslash elsewhere', async () => {
    const windows = await photoOf({ ...saved, path: 'C:\\Photos\\one.jpg', kind: 'JPG' })
    assert.deepEqual([windows.fileName, windows.folder, windows.location], ['one.jpg', 'C:\\Photos', 'Imported photo'])
    const odd = await photoOf({ ...saved, path: '/home/a\\b.jpg' })
    assert.deepEqual([odd.fileName, odd.folder], ['a\\b.jpg', '/home'])
  })

  test('a photo in another profile has another address', async () => {
    assert.notEqual((await photoOf(saved)).thumbnail, (await photoOf({ ...saved, developedAs: 'canon' })).thumbnail)
  })

  test('there is no library if another Sharply has it', async () => {
    const opened = await run(async (saved) => {
      const { openLibrary } = (window as any).bench
      Object.assign(window, { reply: null })
      const none = await openLibrary()
      Object.assign(window, { reply: { photos: [saved], damaged: false } })
      return [none === undefined, (await openLibrary()).photos[0].title]
    }, saved)
    assert.deepEqual(opened, [true, 'DSC 1.final'])
  })

  test('going back to a photo does not read it again', async () => {
    const result = await run(async () => {
      const { pictureToEdit, calls } = (window as any).bench
      calls.length = 0
      for (const key of ['a', 'b', 'a']) await pictureToEdit({ key }, 'auto')
      const picture: Blob = await pictureToEdit({ key: 'a' }, 'canon')
      return { calls, bytes: [...new Uint8Array(await picture.arrayBuffer())] }
    })
    assert.deepEqual(result.calls, [['open_photo', { key: 'a', profile: 'auto' }], ['open_photo', { key: 'b', profile: 'auto' }], ['open_photo', { key: 'a', profile: 'canon' }]])
    assert.deepEqual(result.bytes, [1, 2, 255])
  })
})
