import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { describeInBrowser } from '../tests/page.ts'
import { initialAdjustments } from './imageAdjustments.ts'

// Runs in the page, before the tests.
async function setUp() {
  const { OffscreenCanvas } = window
  const { startBackground } = await import(`/background`)
  const { processImage } = await import(`/imageAdjustments`)

  // Black at the left to white at the right and more blue towards the bottom,
  // with a red corner at the top left.
  function drawing(width: number, height: number) {
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')!
    const image = context.createImageData(width, height)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const shade = (x / width) * 255
        const red = x < width / 10 && y < height / 10
        image.data.set(red ? [255, 0, 0, 255] : [shade, shade, Math.max(shade, (y / height) * 255), 255], (y * width + x) * 4)
      }
    }
    context.putImageData(image, 0, 0)
    return { canvas, image }
  }

  async function read(picture: Blob | ImageBitmap) {
    const bitmap = picture instanceof Blob ? await createImageBitmap(picture) : picture
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    return context.getImageData(0, 0, bitmap.width, bitmap.height)
  }

  function difference(a: { data: ArrayLike<number> }, b: { data: ArrayLike<number> }) {
    if (a.data.length !== b.data.length) return Infinity
    let sum = 0
    for (let index = 0; index < a.data.length; index += 1) sum += Math.abs(a.data[index] - b.data[index])
    return sum / a.data.length
  }

  Object.assign(window, { bench: { background: startBackground(), startBackground, processImage, drawing, read, difference, OffscreenCanvas } })
}

// Runs in the page. Leaves it with what Ubuntu's browser engine had before
// version 2.46: a canvas in the window, but none in the background.
function takeAwayOffscreenCanvas() {
  const RealWorker = window.Worker
  const script = (code: string) => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  window.Worker = class extends RealWorker {
    constructor(address: string | URL) {
      super(script(`import '${script('delete self.OffscreenCanvas')}'; import '${address}'`), { type: 'module' })
    }
  }
  delete (window as any).OffscreenCanvas
}

const look = { adjustments: initialAdjustments, rotation: 0, crop: 'original' }

for (const isOldEngine of [false, true]) describeInBrowser(isOldEngine ? 'the same work on an old browser engine' : 'work in the background', setUp, (run) => {
  if (isOldEngine) before(() => run(takeAwayOffscreenCanvas))

  test('a thumbnail is a small JPEG, and comes with the size of the photo', async () => {
    const result = await run(async () => {
      const { background, drawing, read } = (window as any).bench
      const photo = await drawing(1600, 1000).canvas.convertToBlob()
      const { thumbnail, width, height } = await background.ask('thumbnail', photo)
      const small = await read(thumbnail)
      return { type: thumbnail.type, width, height, small: [small.width, small.height] }
    })
    assert.deepEqual(result, { type: 'image/jpeg', width: 1600, height: 1000, small: [640, 400] })
  })

  test('opening a photo shrinks it to the size to edit at, but never enlarges it', async () => {
    const [large, small] = await run(async () => {
      const { background, drawing, difference } = (window as any).bench
      const { canvas, image } = drawing(1000, 500)
      const photo = await canvas.convertToBlob()
      return Promise.all([400, 4000].map(async (edge) => {
        const { pixels, width, height } = await background.ask('open', photo, edge)
        return { pixels: [pixels.width, pixels.height], photo: [width, height], difference: difference(pixels, image) }
      }))
    })
    assert.deepEqual([large.pixels, large.photo], [[400, 200], [1000, 500]])
    assert.deepEqual(small, { pixels: [1000, 500], photo: [1000, 500], difference: 0 })
  })

  test('a pattern too fine for the smaller size turns into an even grey', async () => {
    const ranges = await run(async (look) => {
      const { background, read, OffscreenCanvas } = (window as any).bench
      const canvas = new OffscreenCanvas(1000, 500)
      const context = canvas.getContext('2d')!
      context.fillStyle = 'white'
      context.fillRect(0, 0, 1000, 500)
      context.fillStyle = 'black'
      for (let x = 0; x < 1000; x += 2) context.fillRect(x, 0, 1, 500)
      const opened = (await background.ask('open', await canvas.convertToBlob(), 300)).pixels
      void background.ask('startEditing', context.getImageData(0, 0, 1000, 500))
      const edited = await read(await background.ask('edit', look, { width: 300, height: 150 }, 0))
      return [opened, edited].map(({ data }) => {
        const row = Array.from({ length: 280 }, (_, x) => data[(50 * 300 + 10 + x) * 4])
        return [Math.min(...row), Math.max(...row)]
      })
    }, look)
    for (const [darkest, lightest] of ranges) assert.ok(darkest > 100 && lightest < 155, `from ${darkest} to ${lightest}`)
  })

  test('a photo is exported at full size, with its edits, crop and rotation', async () => {
    const result = await run(async (look) => {
      const { background, drawing, read, difference, processImage, OffscreenCanvas } = (window as any).bench
      const { canvas } = drawing(1200, 800)
      const adjustments = { ...look.adjustments, exposure: 20, clarity: 30, vignette: 50 }
      const exported = await background.ask('exportJpeg', await canvas.convertToBlob(), { adjustments, rotation: 90, crop: 'square' }, 1200)

      // The same by hand: a quarter turn clockwise puts the left edge at the top.
      const turned = new OffscreenCanvas(800, 800).getContext('2d')!
      turned.setTransform(0, 1, -1, 0, 800, -200)
      turned.drawImage(canvas, 0, 0)
      const expected = turned.getImageData(0, 0, 800, 800)
      processImage(expected, adjustments)
      const actual = await read(exported)
      return { type: exported.type, size: [actual.width, actual.height], difference: difference(actual, expected) }
    }, look)
    assert.equal(result.type, 'image/jpeg')
    assert.deepEqual(result.size, [800, 800])
    assert.ok(result.difference < 1.5, `off by ${result.difference} on average`)
  })

  test('fine detail in an export matches what was edited at a smaller size', async () => {
    const [same, other] = await run(async (look) => {
      const { background, drawing, read, difference, processImage } = (window as any).bench
      const { canvas, image } = drawing(1200, 800)
      const adjustments = { ...look.adjustments, texture: 100 }
      // Edited on a copy 600 pixels wide, so half as large.
      const actual = await read(await background.ask('exportJpeg', await canvas.convertToBlob(), { ...look, adjustments }, 600))
      return [2, 1].map((detailScale) => {
        const expected = { data: new Uint8ClampedArray(image.data), width: 1200, height: 800 }
        processImage(expected, adjustments, detailScale)
        return difference(actual, expected)
      })
    }, look)
    assert.ok(same < other, `off by ${same}, and by ${other} at the wrong scale`)
  })

  test('without a graphics chip, every level is a little softer than the one before', async () => {
    const differences = await run(async (look) => {
      const { background, drawing, read, difference, processImage } = (window as any).bench
      const { image } = drawing(1200, 800)
      const adjustments = { ...look.adjustments, exposure: 20, clarity: 30 }
      void background.ask('startEditing', image)
      const pictures = await Promise.all([0, 1, 2].map(async (level) => read(await background.ask('edit', { ...look, adjustments }, { width: 1200, height: 800 }, level))))
      processImage(image, adjustments)
      return pictures.map((picture) => difference(picture, image))
    }, look)
    assert.equal(differences[0], 0)
    assert.ok(0 < differences[1] && differences[1] < differences[2] && differences[2] < 2, `off by ${differences}`)
  })

  test('a file that is not a photo fails by itself, not the work after it', async () => {
    const result = await run(async () => {
      const { background, drawing } = (window as any).bench
      const failing = background.ask('thumbnail', new Blob(['not a photo'])).then(() => 'worked', (error: unknown) => error instanceof Error && error.message)
      const next = background.ask('thumbnail', await drawing(20, 10).canvas.convertToBlob())
      return { failing: await failing, next: (await next).width }
    })
    assert.match(String(result.failing), /decode/)
    assert.equal(result.next, 20)
  })

  test('one job at a time, in the order they came', async () => {
    const order = await run(async () => {
      const { background, drawing } = (window as any).bench
      const [large, small] = await Promise.all([drawing(4000, 3000), drawing(20, 10)].map(({ canvas }) => canvas.convertToBlob()))
      const order: number[] = []
      await Promise.all([large, small].map(async (photo) => order.push((await background.ask('thumbnail', photo)).width)))
      return order
    })
    assert.deepEqual(order, [4000, 20])
  })
})

describeInBrowser('the background task', setUp, (run) => {
  test('it ends after a while with nothing to do, and starts again for the next job', async () => {
    const result = await run(async () => {
      const { startBackground, drawing } = (window as any).bench
      const photo = await drawing(20, 10).canvas.convertToBlob()
      const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
      const events: string[] = []
      const RealWorker = window.Worker
      // Every job takes 100 ms here, longer than the time it is given to idle.
      window.Worker = class extends RealWorker {
        constructor(...args: ConstructorParameters<typeof Worker>) { super(...args); events.push('starts') }
        terminate() { events.push('ends'); super.terminate() }
        set onmessage(handler: (event: MessageEvent) => void) {
          let last: Promise<unknown> = Promise.resolve()
          this.addEventListener('message', (event) => { last = last.then(() => pause(100)).then(() => handler(event)) })
        }
      }
      const background = startBackground(50)
      const work = async () => events.push(`width ${(await background.ask('thumbnail', photo)).width}`)
      await work()
      await pause(20)
      await Promise.all([work(), work()])
      await pause(150)
      await work()

      // Without a limit, it keeps what it has.
      const lasting = startBackground(Infinity)
      await lasting.ask('thumbnail', photo)
      await pause(150)
      window.Worker = RealWorker
      return events
    })
    assert.deepEqual(result, ['starts', 'width 20', 'width 20', 'width 20', 'ends', 'starts', 'width 20', 'starts', 'ends'])
  })

  test('if the background task itself breaks down, nobody waits for it forever', async () => {
    const results = await run(async () => {
      const { startBackground, drawing } = (window as any).bench
      const photo = await drawing(20, 10).canvas.convertToBlob()
      const background = startBackground()
      const work = () => background.ask('thumbnail', photo).then(({ width }: { width: number }) => width, (error: Error) => error.message)
      const RealWorker = window.Worker
      window.Worker = class extends RealWorker {
        constructor() { super('/missing', { type: 'module' }) }
      }
      const failed = await Promise.all([work(), work()])
      window.Worker = RealWorker
      return [...failed, await work()]
    })
    const message = 'The background task could not be started'
    assert.deepEqual(results, [message, message, 20])
  })
})
