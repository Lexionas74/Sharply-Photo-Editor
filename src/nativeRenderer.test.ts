import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { initialAdjustments, processImage, type Adjustments } from './imageAdjustments.ts'

// Exports are drawn by src-tauri/src/render.rs. Its tests compare that with the
// pictures made here. After changing imageAdjustments.ts, make them again:
// UPDATE_FIXTURES=1 node --test src/nativeRenderer.test.ts

const [width, height] = [96, 72]
const each: Partial<Adjustments>[] = [
  {}, { exposure: 45 }, { exposure: -70 }, { contrast: 60 }, { contrast: -50 }, { highlights: -80, shadows: 70 }, { whites: 60, blacks: -40 },
  { temperature: 50, tint: -30 }, { vibrance: 80 }, { saturation: -60 }, { texture: 70 }, { clarity: 80 }, { clarity: -60 },
  { dehaze: 70 }, { dehaze: -50 }, { sharpening: 90 }, { noiseReduction: 80 }, { vignette: 100 },
  { exposure: 15, contrast: 25, highlights: -30, shadows: 20, temperature: 12, vibrance: 30, texture: 20, clarity: 25, dehaze: 15, sharpening: 40, noiseReduction: 20, vignette: 30 },
]
const cases = [
  ...each.map((adjustments) => ({ adjustments, detailScale: 1 })),
  // Fine detail in a file that is larger than what was edited.
  ...[{ texture: 70 }, { sharpening: 90 }, { noiseReduction: 80 }].map((adjustments) => ({ adjustments, detailScale: 2.5 })),
].map(({ adjustments, detailScale }) => ({
  name: `${Object.entries(adjustments).map((entry) => entry.join(' ')).join(', ') || 'nothing'}${detailScale === 1 ? '' : ` at ${detailScale}x`}`,
  adjustments: { ...initialAdjustments, ...adjustments },
  detailScale,
}))

// Soft colour, fine grain and hard edges.
function photo(): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4)
  let grain = 1
  for (let index = 0; index < width * height; index += 1) {
    const [x, y] = [index % width, Math.floor(index / width)]
    grain = (grain * 16807) % 2147483647
    const noise = (grain / 2147483647 - .5) * 24
    let rgb = [20 + 220 * x / width, 40 + 190 * y / height, 220 - 200 * x * y / width / height].map((value) => value + noise)
    if (Math.hypot(x - 28, y - 24) < 10) rgb = [250, 244, 214]
    if (x > 58 && x < 80 && y > 40 && y < 60) rgb = (x >> 2) + (y >> 2) & 1 ? [12, 14, 22] : [120, 30, 36]
    data.set([...rgb, 255], index * 4)
  }
  return data
}

const withoutAlpha = (data: Uint8ClampedArray) => Buffer.from(data.filter((_, index) => index % 4 < 3))

test('exports are held to the same maths as the window', async () => {
  const pictures = [withoutAlpha(photo())]
  for (const { adjustments, detailScale } of cases) {
    const data = photo()
    processImage({ data, width, height }, adjustments, detailScale)
    pictures.push(withoutAlpha(data))
  }
  const made = Buffer.concat(pictures)
  const description = `${JSON.stringify({ width, height, cases }, undefined, 1)}\n`

  const file = (name: string) => new URL(`../src-tauri/fixtures/adjustments.${name}`, import.meta.url)
  if (process.env.UPDATE_FIXTURES) {
    await writeFile(file('json'), description)
    await writeFile(file('rgb'), made)
  }
  assert.equal(await readFile(file('json'), 'utf8'), description, 'the cases have changed')
  assert.ok(made.equals(await readFile(file('rgb'))), 'the pictures have changed')
})
