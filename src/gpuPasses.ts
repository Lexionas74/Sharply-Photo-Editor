import type { Adjustments } from './imageAdjustments'

// A box blur in one direction, as the graphics chip runs it: a sample in the
// middle, and one either side at each `[offset, weight]`. The chip reads
// between two pixels for the price of one, so each of those covers two pixels.
// With `shrink` above 1 it runs on a copy that many times smaller.
export type Blur = { shrink: number; centre: number; taps: [offset: number, weight: number][] }

// More than any blur below needs. The shaders make room for this many.
export const MOST_TAPS = 6

// Adds the difference between the picture and its blurred copy, `amount` times
// over: to each colour channel by itself, or to all three alike.
export type DetailPass = { blur: Blur; amount: number; perChannel: boolean; crush: number; boost: number }

// `scale` is the size of the copy being worked on compared to the photo.
// Shrinking a blur's radius with it would round small ones to nothing, so its
// spread is matched instead. At full size that gives exactly the box blur in
// imageAdjustments.ts.
export function blurFor(radius: number, scale: number): Blur {
  // Wide blurs hold no fine detail, so a smaller copy does for them.
  const shrink = 2 ** Math.max(0, Math.floor(Math.log2(radius * scale / 4)))
  // Making that copy and reading between its pixels already blur a little.
  const own = shrink > 1 ? (shrink ** 2 - 1) / 12 + shrink ** 2 / 6 : 0
  const spread = (scale ** 2 * radius * (radius + 1) / 3 - own) / shrink ** 2

  // Whole pixels either side, then an outer one that only counts for `edge`.
  const whole = Math.floor((Math.sqrt(1 + 12 * spread) - 1) / 2 + 1e-9)
  const inner = whole * (whole + 1) * (2 * whole + 1) / 3
  const edge = Math.max(0, (spread * (2 * whole + 1) - inner) / (2 * ((whole + 1) ** 2 - spread)))
  const total = 1 + 2 * whole + 2 * edge

  const weights = new Array<number>(whole).fill(1 / total)
  if (edge > 1e-9) weights.push(edge / total)
  const taps: Blur['taps'] = []
  for (let index = 0; index < weights.length; index += 2) {
    const weight = weights[index] + (weights[index + 1] ?? 0)
    taps.push([index + 1 + (weights[index + 1] ?? 0) / weight, weight])
  }
  return { shrink, centre: 1 / total, taps }
}

// The neighbourhood adjustments, with the radii and strengths they have in
// imageAdjustments.ts. `frame` is the size of the finished picture.
export function detailPasses(adjustments: Adjustments, frame: { width: number; height: number }, scale: number): DetailPass[] {
  const { texture, clarity, dehaze, sharpening, noiseReduction } = adjustments
  const shortSide = Math.min(frame.width, frame.height)
  const haze = Math.max(0, dehaze / 100)
  const passes: DetailPass[] = []
  const add = (radius: number, amount: number, change: Partial<DetailPass> = {}) =>
    passes.push({ blur: blurFor(radius, scale), amount, perChannel: false, crush: 0, boost: 1, ...change })

  if (texture !== 0) add(2, (texture / 100) * 0.5)
  if (clarity !== 0) add(Math.max(4, Math.round(shortSide * 0.012)), (clarity / 100) * 0.45)
  if (dehaze !== 0) add(Math.max(8, Math.round(shortSide * 0.04)), (dehaze / 100) * 0.6, { crush: haze * 0.05, boost: 1 + haze * 0.15 })
  if (sharpening > 0) add(1, (sharpening / 100) * 0.8)
  // Mixing in some of the blurred copy is the same as taking away some of the
  // difference.
  if (noiseReduction > 0) add(1 + Math.round((noiseReduction / 100) * 3), (noiseReduction / 100) * -0.6, { perChannel: true })
  return passes
}
