import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeInBrowser } from '../tests/page.ts'

// Runs in the page, before the tests. Photos here are a single shade of grey,
// and their thumbnails another, so that one pixel tells what is being shown.
async function setUp() {
  const load = (name: string) => import(`/${name}`)
  const { createStage } = await load('stage')
  const { initialAdjustments: neutral } = await load('imageAdjustments')

  async function grey(shade: number, width: number, height: number) {
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')!
    context.fillStyle = `rgb(${shade}, ${shade}, ${shade})`
    context.fillRect(0, 0, width, height)
    return canvas.convertToBlob()
  }

  async function photo(key: string, shade: number, thumbnail = shade + 10, [width, height] = [1200, 800]) {
    return { key, kind: 'JPG', width, height, file: await grey(shade, width, height), thumbnail: await grey(thumbnail, width / 4, height / 4) }
  }

  // Everything that reaches the screen, noted down as soon as it is drawn, with
  // the width it was worked out at.
  const frames: { shade: number; size: number[]; worked: number }[] = []
  const { fenceSync, viewport } = WebGL2RenderingContext.prototype
  let worked = 0
  WebGL2RenderingContext.prototype.viewport = function (x, y, width, height) {
    worked ||= width
    return viewport.call(this, x, y, width, height)
  }
  WebGL2RenderingContext.prototype.fenceSync = function (...args) {
    const [width, height] = [this.canvas.width, this.canvas.height]
    const pixel = new Uint8Array(4)
    this.readPixels(width >> 1, height >> 1, 1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel)
    frames.push({ shade: pixel[0], size: [width, height], worked })
    worked = 0
    return fenceSync.apply(this, args)
  }

  async function until(condition: () => unknown, what: string) {
    const start = performance.now()
    while (!condition()) {
      if (performance.now() - start > 5000) throw new Error(`Never happened: ${what}. Last drawn: ${JSON.stringify(frames.slice(-5))}`)
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }

  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  let close = () => {}
  function open([width, height] = [600, 400]) {
    close()
    frames.length = 0
    const host = document.createElement('div')
    host.style.cssText = `width: ${width}px; height: ${height}px`
    document.body.replaceChildren(host)
    const stage = createStage()
    close = stage.attach(host)
    const problems: string[] = []
    const opened: string[] = []
    const show = (photo: any, change: Record<string, unknown> = {}) => stage.show({
      photo,
      look: { adjustments: neutral, rotation: 0, crop: 'original' },
      zoom: 1,
      open: async () => { opened.push(photo.key); return photo.file },
      openSmall: async () => photo.thumbnail,
      onProblem: (error: Error) => problems.push(error.message),
      ...change,
    })
    const drawn = (shade: number) => until(() => Math.abs((frames.at(-1)?.shade ?? -9) - shade) <= 2, `a picture of ${shade}`)
    return { stage, host, detach: close, show, drawn, opened, problems, canvas: () => host.querySelector('canvas')! }
  }

  Object.assign(window, { bench: { open, photo, grey, frames, until, pause, neutral } })
}

describeInBrowser('the photo in Develop', setUp, (run) => {
  test('fills the space it has, with one pixel for each of the screen', async () => {
    const result = await run(async () => {
      const { open, photo } = (window as any).bench
      const { show, drawn, canvas } = open([600, 500])
      show(await photo('a', 100))
      await drawn(100)
      const { style, width, height } = canvas()
      return [style.width, style.height, width, height, style.transform]
    })
    assert.deepEqual(result, ['600px', '400px', 600, 400, 'scale(1)'])
  })

  test('shows its thumbnail until the photo itself has been read', async () => {
    const shades = await run(async () => {
      const { open, photo, frames, until } = (window as any).bench
      const { show, drawn } = open()
      const a = await photo('a', 100, 50)
      show(a, { open: async () => { await until(() => frames.length, 'a first picture'); return a.file } })
      await drawn(100)
      return frames.map(({ shade }: { shade: number }) => shade)
    })
    assert.ok(shades.includes(50), `drawn: ${shades}`)
    assert.equal(shades.at(-1), 100)
  })

  test('a thumbnail that comes late does not replace the photo', async () => {
    const shades = await run(async () => {
      const { open, photo, frames, pause } = (window as any).bench
      const { show, drawn } = open()
      const a = await photo('a', 100, 50)
      let isLate = true
      show(a, { openSmall: async () => { await pause(300); isLate = false; return a.thumbnail } })
      await drawn(100)
      if (!isLate) return undefined
      await pause(500)
      return frames.map(({ shade }: { shade: number }) => shade)
    })
    assert.ok(shades && !shades.includes(50), `drawn: ${shades}`)
  })

  test('a photo is sharp from its first picture, even on a slow graphics chip', async () => {
    const widths = await run(async () => {
      const { open, photo, frames, until, pause } = (window as any).bench
      const { getSyncParameter } = WebGL2RenderingContext.prototype
      let started = 0
      WebGL2RenderingContext.prototype.getSyncParameter = function (sync, name) {
        started ||= performance.now()
        if (performance.now() - started < 50) return this.UNSIGNALED
        started = 0
        return getSyncParameter.call(this, sync, name)
      }
      const { show, drawn } = open()
      const a = await photo('a', 100, 50)
      // By then, the thumbnail has shown how slow the chip is.
      show(a, { open: async () => { await until(() => frames.length, 'the thumbnail'); await pause(100); return a.file } })
      await drawn(100)
      WebGL2RenderingContext.prototype.getSyncParameter = getSyncParameter
      return frames.map(({ worked }: { worked: number }) => worked)
    })
    assert.equal(widths.at(-1), 1200, `drawn at: ${widths}`)
  })

  test('nothing is drawn while there is no space for it', async () => {
    const result = await run(async () => {
      const { open, photo, frames, pause } = (window as any).bench
      const { show, drawn, host } = open([0, 0])
      show(await photo('a', 100))
      await pause(300)
      const before = frames.length
      host.style.cssText = 'width: 600px; height: 400px'
      await drawn(100)
      return [before, frames[0].size]
    })
    assert.deepEqual(result, [0, [600, 400]])
  })

  test('the picture is still there for a window that repaints later', async () => {
    const shade = await run(async () => {
      const { open, photo, pause } = (window as any).bench
      const { show, drawn, canvas } = open()
      show(await photo('a', 100))
      await drawn(100)
      await pause(200)
      const copy = document.createElement('canvas').getContext('2d')!
      copy.drawImage(canvas(), 0, 0)
      return copy.getImageData(5, 5, 1, 1).data[0]
    })
    assert.equal(shade, 100)
  })

  test('an edit shows without reading the photo again', async () => {
    const opened = await run(async () => {
      const { bench } = window as any
      const { show, drawn, opened } = bench.open()
      const photo = await bench.photo('a', 100)
      show(photo)
      await drawn(100)
      show(photo, { look: { adjustments: { ...bench.neutral, exposure: 50 }, rotation: 0, crop: 'original' } })
      await drawn(138)
      return opened
    })
    assert.deepEqual(opened, ['a'])
  })

  test('zooming in draws more detail, and scales the picture', async () => {
    const result = await run(async () => {
      const { open, photo, until, frames } = (window as any).bench
      const { show, drawn, canvas } = open()
      const a = await photo('a', 100)
      show(a)
      await drawn(100)
      show(a, { zoom: 1.5 })
      await until(() => frames.at(-1).size[0] === 900, 'a larger picture')
      return [canvas().style.width, canvas().style.transform, canvas().width]
    })
    assert.deepEqual(result, ['600px', 'scale(1.5)', 900])
  })

  test('while cropping, the photo is turned without drawing it again', async () => {
    const result = await run(async () => {
      const { open, photo, frames, pause, neutral } = (window as any).bench
      const { show, drawn, canvas } = open([640, 440])
      const a = await photo('a', 100)
      const crop = (tilt: number) => show(a, { tilt, look: { adjustments: { ...neutral }, rotation: 0, crop: 'original' } })
      crop(0)
      await drawn(100)
      await pause(300)
      const [before, transforms] = [frames.length, [canvas().style.transform]]
      for (const tilt of [10, 90]) {
        crop(tilt)
        transforms.push(canvas().style.transform)
      }
      await pause(300)
      const drawnAgain = frames.length - before
      show(a)
      await pause(300)
      return { size: canvas().style.width, transforms, drawnAgain, after: canvas().style.transform }
    })
    assert.equal(result.drawnAgain, 0)
    assert.equal(result.transforms[0], 'rotate(0deg) scale(1)')
    // 600 x 400 at 10 degrees is 660 wide and 498 high, and there's room for 600 x 400.
    const [, angle, scale] = /rotate\((.+)deg\) scale\((.+)\)/.exec(result.transforms[1])!.map(Number)
    assert.equal(angle, 10)
    assert.ok(Math.abs(scale - 400 / (600 * Math.sin(Math.PI / 18) + 400 * Math.cos(Math.PI / 18))) < .001, `scaled by ${scale}`)
    assert.deepEqual([result.size, result.after], ['640px', 'scale(1)'])
  })

  test('refits when the space changes', async () => {
    const width = await run(async () => {
      const { open, photo, until, frames } = (window as any).bench
      const { show, drawn, canvas, host } = open()
      show(await photo('a', 100))
      await drawn(100)
      host.style.width = '300px'
      await until(() => frames.at(-1).size[0] === 300, 'a smaller picture')
      return canvas().style.width
    })
    assert.equal(width, '300px')
  })

  test('going through photos quickly only reads the ones that are still wanted', async () => {
    const result = await run(async () => {
      const { open, photo, frames, pause } = (window as any).bench
      const { show, drawn, opened } = open()
      const photos = await Promise.all([40, 80, 120, 160, 200].map((shade) => photo(`photo ${shade}`, shade)))
      show(photos[0])
      await drawn(40)
      for (const each of photos.slice(1)) show(each)
      await drawn(200)
      await pause(300)
      return { opened, last: frames.at(-1).shade }
    })
    assert.deepEqual(result.opened, ['photo 40', 'photo 200'])
    assert.equal(result.last, 200)
  })

  test('a photo is never shown with the edits of another', async () => {
    const shades = await run(async () => {
      const { open, photo, frames, neutral } = (window as any).bench
      const { show, drawn } = open()
      show(await photo('a', 100, 100))
      await drawn(100)
      // A stop brighter, 60 is 84 and 100 would be 138.
      show(await photo('b', 60, 60), { look: { adjustments: { ...neutral, exposure: 50 }, rotation: 0, crop: 'original' } })
      await drawn(84)
      return frames.map(({ shade }: { shade: number }) => shade)
    })
    assert.ok(shades.every((shade) => shade < 101), `drawn: ${shades}`)
  })

  test('another camera profile replaces the photo without showing its thumbnail in between', async () => {
    const shades = await run(async () => {
      const { open, photo, frames, pause } = (window as any).bench
      const { show, drawn } = open()
      show(await photo('a', 100))
      await drawn(100)
      frames.length = 0
      const other = await photo('a', 150, 50)
      show(other, { open: async () => { await pause(300); return other.file } })
      await drawn(150)
      return frames.map(({ shade }: { shade: number }) => shade)
    })
    assert.ok(!shades.includes(50), `drawn: ${shades}`)
  })

  test('a photo that can not be read is reported, and read again the next time', async () => {
    const result = await run(async () => {
      const { open, photo, until } = (window as any).bench
      const { stage, host, detach, show, drawn, problems, opened } = open()
      const a = await photo('a', 100, 50)
      const unreadable = { open: async () => { throw new Error('the card is gone') } }
      show(a, unreadable)
      await until(() => problems.length, 'a report')
      await drawn(50)
      const before = [...problems]
      show(a, { zoom: 1.2 })
      detach()
      stage.attach(host)
      show(a)
      await drawn(100)
      return { before, after: problems, opened }
    })
    assert.deepEqual(result, { before: ['the card is gone'], after: ['the card is gone'], opened: ['a'] })
  })

  test('a problem with a photo that is no longer shown is not reported', async () => {
    const problems = await run(async () => {
      const { open, photo, pause, until } = (window as any).bench
      const { show, drawn, problems } = open()
      // Both are made beforehand, so a busy computer can't be late with the second.
      const [first, second] = [await photo('a', 100), await photo('b', 150)]
      let fail: undefined | (() => void)
      show(first, { open: () => new Promise((_, reject) => { fail = () => reject(new Error('the card is gone')) }) })
      await until(() => fail, 'the first photo to be opened')
      show(second)
      fail!()
      await drawn(150)
      await pause(50)
      return problems
    })
    assert.deepEqual(problems, [])
  })

  test('the photo comes back when the graphics driver restarts', async () => {
    const result = await run(async () => {
      const { open, photo, frames, until } = (window as any).bench
      const { show, drawn, canvas, host, opened } = open()
      show(await photo('a', 100))
      await drawn(100)
      const lost = canvas()
      frames.length = 0
      lost.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()
      await drawn(100)
      return { canvases: host.children.length, replaced: canvas() !== lost, opened }
    })
    assert.deepEqual(result, { canvases: 1, replaced: true, opened: ['a'] })
  })

  test('a graphics chip that keeps failing is no longer used', async () => {
    const result = await run(async () => {
      const { open, photo, until } = (window as any).bench
      const { show, drawn, canvas } = open()
      show(await photo('a', 100))
      await drawn(100)
      let restarts = 0
      for (let gl = canvas().getContext('webgl2'); gl && restarts < 10; gl = canvas().getContext('webgl2')) {
        const lost = canvas()
        gl.getExtension('WEBGL_lose_context').loseContext()
        await until(() => canvas() !== lost, 'another canvas')
        restarts += 1
      }
      const context = canvas().getContext('2d')
      await until(() => canvas().width === 600 && context.getImageData(5, 5, 1, 1).data[0] === 100, 'the photo')
      return restarts
    })
    assert.equal(result, 3)
  })

  test('without a graphics chip, the same picture is made another way', async () => {
    const result = await run(async () => {
      const { open, photo, neutral, until } = (window as any).bench
      const { getContext } = HTMLCanvasElement.prototype
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: any[]) {
        return kind === 'webgl2' ? null : (getContext as any).call(this, kind, ...rest)
      } as typeof getContext
      const { show, canvas } = open()
      show(await photo('a', 100), { look: { adjustments: { ...neutral, exposure: 50 }, rotation: 0, crop: 'original' } })
      const shade = () => canvas().getContext('2d').getImageData(5, 5, 1, 1).data[0]
      await until(() => canvas().width === 600 && shade() === 138, 'an edited picture')
      HTMLCanvasElement.prototype.getContext = getContext
      return canvas().style.width
    })
    assert.equal(result, '600px')
  })
})
