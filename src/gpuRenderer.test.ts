import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeInBrowser } from '../tests/page.ts'
import { initialAdjustments, type Adjustments } from './imageAdjustments.ts'
import type { Crop, Place } from './photoFrame.ts'

// Draws pictures with the graphics code in a real browser and holds them
// against the reference maths in imageAdjustments.ts.

type Case = {
  adjustments?: Partial<Adjustments>
  rotation?: number
  crop?: Crop
  straighten?: number
  place?: Place
  photo?: [width: number, height: number]
  // Work on a copy this many times smaller than the photo.
  copy?: number
  level?: number
  // Show the picture this many times smaller than it was worked out.
  view?: number
}

// Runs once in the page, before the tests.
async function setUp() {
  const load = (name: string) => import(`/${name}`)
  const { createGpuRenderer } = await load('gpuRenderer')
  const { processImage, initialAdjustments: neutral } = await load('imageAdjustments')
  const { frameOf } = await load('photoFrame')
  const RATIOS = { square: 1, portrait: 4 / 5, wide: 16 / 9, free: 1 }
  type Pixels = { data: Uint8ClampedArray; width: number; height: number }

  // Soft colour, fine grain, hard edges, and no two corners alike.
  function testPhoto(width: number, height: number): Pixels {
    const data = new Uint8ClampedArray(width * height * 4)
    let grain = 1
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [u, v] = [x / width, y / height]
        grain = (grain * 16807) % 2147483647
        const noise = (grain / 2147483647 - .5) * 24
        let rgb = [40 + 190 * u, 60 + 150 * v, 200 - 150 * u * v].map((value) => value + noise)
        if (Math.hypot(u - .3, v - .35) < .13) rgb = [250, 244, 214]
        if (u > .6 && u < .85 && v > .55 && v < .8) rgb = (Math.floor(x / 6) + Math.floor(y / 6)) % 2 ? [12, 14, 22] : [90, 30, 36]
        if (Math.abs(v - .9 + u * .2) < .006) rgb = [235, 40, 30]
        data.set([...rgb, 255], (y * width + x) * 4)
      }
    }
    return { data, width, height }
  }

  function move(from: Pixels, width: number, height: number, pick: (x: number, y: number) => [number, number]): Pixels {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [fromX, fromY] = pick(x, y)
        const start = (fromY * from.width + fromX) * 4
        data.set(from.data.subarray(start, start + 4), (y * width + x) * 4)
      }
    }
    return { data, width, height }
  }

  function shrink(from: Pixels, times: number): Pixels {
    if (times === 1) return from
    const [width, height] = [from.width / times, from.height / times]
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        for (let channel = 0; channel < 4; channel += 1) {
          let sum = 0
          for (let dy = 0; dy < times; dy += 1) for (let dx = 0; dx < times; dx += 1) sum += from.data[((y * times + dy) * from.width + x * times + dx) * 4 + channel]
          data[(y * width + x) * 4 + channel] = sum / times ** 2
        }
      }
    }
    return { data, width, height }
  }

  function reference(photo: Pixels, { adjustments, rotation = 0, crop = 'original' }: Case): Pixels {
    let picture = move(photo, photo.width, photo.height, (x, y) => [x, y])
    for (let turned = 0; turned < rotation; turned += 90) {
      const from = picture
      picture = move(from, from.height, from.width, (x, y) => [y, from.height - 1 - x])
    }
    if (crop !== 'original') {
      const from = picture
      const [width, height] = [Math.min(from.width, Math.round(from.height * RATIOS[crop])), Math.min(from.height, Math.round(from.width / RATIOS[crop]))]
      const [left, top] = [Math.floor((from.width - width) / 2), Math.floor((from.height - height) / 2)]
      picture = move(from, width, height, (x, y) => [x + left, y + top])
    }
    processImage(picture, adjustments)
    return picture
  }

  // The same for any crop at any angle: each pixel of the finished picture is a
  // mix of the four around the place it comes from.
  function straightened(photo: Pixels, { adjustments, rotation = 0, crop = 'original', straighten, place }: Case): Pixels {
    const turned = reference(photo, { rotation, adjustments: { ...neutral } })
    const { width, height, angle, centre } = frameOf({ rotation, crop, straighten, place }, photo.width, photo.height)
    const picture = { data: new Uint8ClampedArray(width * height * 4), width, height }
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    const at = (x: number, y: number, channel: number) => turned.data[(Math.min(Math.max(y, 0), turned.height - 1) * turned.width + Math.min(Math.max(x, 0), turned.width - 1)) * 4 + channel]
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const [right, below] = [x + .5 - width / 2, y + .5 - height / 2]
        const [fromX, fromY] = [centre[0] + right * cos + below * sin - .5, centre[1] + below * cos - right * sin - .5]
        const [left, top] = [Math.floor(fromX), Math.floor(fromY)]
        const [u, v] = [fromX - left, fromY - top]
        for (let channel = 0; channel < 4; channel += 1) {
          picture.data[(y * width + x) * 4 + channel] = (at(left, top, channel) * (1 - u) + at(left + 1, top, channel) * u) * (1 - v) + (at(left, top + 1, channel) * (1 - u) + at(left + 1, top + 1, channel) * u) * v
        }
      }
    }
    processImage(picture, adjustments)
    return picture
  }

  // One renderer for everything, the way the app uses it.
  const renderer = createGpuRenderer()
  if (!renderer) throw new Error('This browser has no WebGL2')
  const gl: WebGL2RenderingContext = renderer.canvas.getContext('webgl2')

  // Colour differences, from 0 to 255. `max` leaves out the most different one
  // in a thousand: hard edges, where rounding can fall either side.
  function compare(options: Case) {
    const { rotation = 0, crop = 'original', straighten, place, photo: [width, height] = [360, 240], copy = 1, level = 0, view = 1 } = options
    const photo = testPhoto(width, height)
    const expected = shrink((straighten || place ? straightened : reference)(photo, options), copy * view)
    renderer.setPicture({ pixels: shrink(photo, copy), width, height })
    void renderer.draw({ adjustments: options.adjustments, rotation, crop, straighten, place }, expected, level)
    const actual = new Uint8Array(expected.data.length)
    gl.readPixels(0, 0, expected.width, expected.height, gl.RGBA, gl.UNSIGNED_BYTE, actual)
    const error = gl.getError()
    if (error) throw new Error(`WebGL error ${error}`)

    const counts = new Array<number>(256).fill(0)
    const row = expected.width * 4
    for (let y = 0; y < expected.height; y += 1) {
      for (let x = 0; x < row; x += 1) counts[Math.abs(expected.data[y * row + x] - actual[(expected.height - 1 - y) * row + x])] += 1
    }
    const mean = counts.reduce((sum, count, difference) => sum + count * difference, 0) / expected.data.length
    let left = expected.data.length * .999
    const max = counts.findIndex((count) => (left -= count) <= 0)
    return { mean, max }
  }

  Object.assign(window, { bench: { renderer, gl, compare, testPhoto } })
}

describeInBrowser('drawing on the graphics chip', setUp, (run) => {
  // A colour value or two is less than anyone can see.
  async function matches(options: Case, { mean, max } = { mean: .5, max: 2 }) {
    const result = await run((options: Case) => (window as any).bench.compare(options), { ...options, adjustments: { ...initialAdjustments, ...options.adjustments } })
    const label = JSON.stringify(options)
    assert.ok(result.mean <= mean, `${label}: off by ${result.mean} on average`)
    assert.ok(result.max <= max, `${label}: off by up to ${result.max}`)
  }

  test('an unedited photo is untouched', () => matches({}, { mean: 0, max: 0 }))

  for (const name of ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation'] as const) {
    test(`${name} matches the reference`, async () => {
      for (const value of [-100, -35, 20, 100]) await matches({ adjustments: { [name]: value } })
    })
  }

  for (const name of ['texture', 'clarity', 'dehaze', 'sharpening', 'noiseReduction', 'vignette'] as const) {
    test(`${name} matches the reference`, async () => {
      for (const value of [-60, 30, 100]) await matches({ adjustments: { [name]: value } })
    })
  }

  // Large enough for clarity and dehaze to take the short cut for wide blurs.
  const photo: Case['photo'] = [960, 640]

  test('wide blurs match the reference', async () => {
    for (const name of ['clarity', 'dehaze']) {
      for (const value of [-60, 100]) await matches({ photo, adjustments: { [name]: value } })
    }
  })

  const everything = { exposure: 15, contrast: 20, highlights: -30, shadows: 35, whites: 10, blacks: -10, temperature: 12, tint: -8, texture: 25, clarity: 30, dehaze: 20, vibrance: 25, saturation: 10, sharpening: 40, noiseReduction: 30, vignette: 40 }

  // The reference rounds to whole colour values after every step, which adds
  // up. The graphics chip keeps more precision in between.
  test('every slider at once matches the reference', () => matches({ photo, adjustments: everything }, { mean: .75, max: 3 }))

  test('every crop at every rotation matches the reference', async () => {
    for (const crop of ['original', 'square', 'portrait', 'wide'] as const) {
      for (const rotation of [0, 90, 180, 270]) await matches({ crop, rotation, adjustments: { exposure: 10, clarity: 40, vignette: 80 } })
    }
  })

  test('a crop anywhere in the photo matches the reference', async () => {
    const adjustments = { exposure: 10, clarity: 40, vignette: 80 }
    for (const rotation of [0, 90, 180, 270]) {
      await matches({ rotation, crop: 'square', place: { x: .3, y: .6, scale: .5 }, adjustments })
      await matches({ rotation, crop: 'free', place: { x: .7, y: .2, scale: .4, ratio: 2.5 }, adjustments })
    }
  })

  // Graphics chips mix pixels in steps of 1/256, which shows in fine grain.
  test('a straightened photo matches the reference', async () => {
    for (const straighten of [-30, -1.3, .1, 7.5, 45]) {
      for (const rotation of [0, 90]) await matches({ straighten, rotation, adjustments: { exposure: 10, vignette: 80 } }, { mean: .6, max: 3 })
      await matches({ straighten, rotation: 180, crop: 'wide', place: { x: .4, y: .6, scale: .5 } }, { mean: .6, max: 3 })
    }
  })

  test('a smaller view averages the finished pixels', async () => {
    for (const view of [2, 4]) await matches({ view, photo, adjustments: everything })
  })

  // Averaging pixels before editing them instead of after shows at hard edges
  // only, so these allow for those and keep to the same average.
  test('editing a smaller copy looks like editing the photo', async () => {
    for (const copy of [2, 4]) await matches({ copy, photo, adjustments: { exposure: 20, clarity: 40, dehaze: 20, vignette: 50 } }, { mean: .5, max: 32 })
  })

  test('a quick draft looks like the finished picture', async () => {
    for (const level of [1, 2]) await matches({ level, view: 4, photo, adjustments: everything }, { mean: .5, max: 32 })
  })

  // Counts what a second drawing costs after a first one.
  const drawings = (first: Case, second: Case) => run(([first, second]: Case[]) => {
    const { renderer, gl, testPhoto } = (window as any).bench
    renderer.setPicture({ pixels: testPhoto(360, 240), width: 360, height: 240 })
    void renderer.draw({ rotation: 0, crop: 'original', ...first }, { width: 180, height: 120 }, first.level ?? 0)
    let count = 0
    gl.drawArrays = (...args: [number, number, number]) => {
      count += 1
      WebGL2RenderingContext.prototype.drawArrays.apply(gl, args)
    }
    void renderer.draw({ rotation: 0, crop: 'original', ...second }, { width: 240, height: 160 }, second.level ?? 0)
    delete gl.drawArrays
    return count
  }, [first, second])

  test('zooming and the vignette only redo the last step', async () => {
    const adjustments = { ...initialAdjustments, exposure: 20, clarity: 30 }
    assert.equal(await drawings({ adjustments }, { adjustments }), 1)
    assert.equal(await drawings({ adjustments }, { adjustments: { ...adjustments, vignette: 60 } }), 1)
    assert.ok(await drawings({ adjustments }, { adjustments: { ...adjustments, clarity: 31 } }) > 1)
  })

  test('moving the crop or straightening draws the photo anew', async () => {
    const adjustments = { ...initialAdjustments, exposure: 20, clarity: 30 }
    const place = { x: .4, y: .5, scale: .5 }
    assert.ok(await drawings({ adjustments }, { adjustments, straighten: 2 }) > 1)
    assert.ok(await drawings({ adjustments, crop: 'square', place }, { adjustments, crop: 'square', place: { ...place, x: .6 } }) > 1)
    assert.equal(await drawings({ adjustments, crop: 'square', place }, { adjustments, crop: 'square', place: { ...place } }), 1)
  })

  test('a draft never takes the place of a finer picture of the same edits', async () => {
    const adjustments = { ...initialAdjustments, exposure: 20, clarity: 30 }
    assert.equal(await drawings({ adjustments, level: 0 }, { adjustments, level: 2 }), 1)
    assert.ok(await drawings({ adjustments, level: 2 }, { adjustments, level: 0 }) > 1)
  })

  test('memory for sizes that are no longer shown is let go', async () => {
    const left = await run((adjustments: Adjustments) => {
      const { renderer, gl, testPhoto } = (window as any).bench
      const alive = new Set()
      gl.createTexture = () => {
        const texture = WebGL2RenderingContext.prototype.createTexture.call(gl)
        alive.add(texture)
        return texture
      }
      gl.deleteTexture = (texture: WebGLTexture) => {
        alive.delete(texture)
        WebGL2RenderingContext.prototype.deleteTexture.call(gl, texture)
      }
      for (let width = 40; width < 240; width += 1) {
        renderer.setPicture({ pixels: testPhoto(width, 30), width, height: 30 })
        void renderer.draw({ adjustments, rotation: 0, crop: 'original' }, { width, height: 30 }, 0)
      }
      const most = alive.size
      for (let again = 0; again < 40; again += 1) void renderer.draw({ adjustments, rotation: 0, crop: 'original' }, { width: 239, height: 30 }, 0)
      return { most, now: alive.size }
    }, { ...initialAdjustments, ...everything })
    // 200 sizes went by, with four pictures each.
    assert.ok(left.most < 200, `${left.most} pictures in memory at once`)
    assert.ok(left.now <= 4, `${left.now} pictures still in memory`)
  })
})
