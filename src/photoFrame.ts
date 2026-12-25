import type { Adjustments } from './imageAdjustments'

export type Crop = 'original' | 'square' | 'portrait' | 'wide' | 'free'

// Which part of the photo a crop shows: its middle, as fractions of the photo
// after any quarter turns, and its size compared to the largest crop of that
// shape. A free crop also has a shape of its own: width divided by height.
export type Place = { x: number; y: number; scale: number; ratio?: number }

// `straighten` turns the photo under the crop, in degrees clockwise.
export type Look = { adjustments: Adjustments; rotation: number; crop: Crop; straighten?: number; place?: Place }
export type Framing = Omit<Look, 'adjustments'>

type Point = [number, number]
export type Size = { width: number; height: number }

// The finished picture: its size in photo pixels, how many quarter turns
// clockwise the photo gets, and then the angle that straightens it, around the
// photo pixel that is in the `centre` of the picture. The rest says the same
// thing the other way round, for reading the photo pixel by pixel: `corner` is
// the part of it shown in the picture's top left corner, and `across` and `down`
// lead from there along the top and left edges. Those are fractions of the
// photo, so they hold for a copy of any size.
export type Frame = Size & { turns: number; angle: number; centre: Point; corner: Point; across: Point; down: Point }

// Width divided by height of the finished picture, after any rotation.
const CROP_RATIOS = { square: 1, portrait: 4 / 5, wide: 16 / 9 }

export const turnsOf = (rotation: number) => ((Math.round(rotation / 90) % 4) + 4) % 4
export const angleOf = (straighten = 0) => (straighten * Math.PI) / 180
export const clamp = (value: number, least: number, most: number) => Math.min(Math.max(value, least), Math.max(least, most))

// The photo after its quarter turns.
export function turnedSize(rotation: number, { width, height }: Size): Size {
  return turnsOf(rotation) % 2 ? { width: height, height: width } : { width, height }
}

export function ratioOf({ crop, place }: Pick<Framing, 'crop' | 'place'>, { width, height }: Size): number {
  if (crop === 'original') return width / height
  return crop === 'free' ? place?.ratio ?? width / height : CROP_RATIOS[crop]
}

// The largest crop of a shape, if the photo isn't straightened.
export function largestCrop(ratio: number, { width, height }: Size): Size {
  return { width: Math.min(width, height * ratio), height: Math.min(height, width / ratio) }
}

// Half the room that a crop takes up in the photo, which lies at an angle to it.
export function reachOf({ width, height }: Size, angle: number): Point {
  const [cos, sin] = [Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))]
  return [(width * cos + height * sin) / 2, (width * sin + height * cos) / 2]
}

export function frameOf(framing: Framing, photoWidth: number, photoHeight: number): Frame {
  const turns = turnsOf(framing.rotation)
  const angle = angleOf(framing.straighten)
  const full = turnedSize(framing.rotation, { width: photoWidth, height: photoHeight })
  const largest = largestCrop(ratioOf(framing, full), full)
  const { x, y, scale } = framing.place ?? { x: .5, y: .5, scale: 1 }

  // Smaller if the photo would leave a corner empty. What was chosen is kept, so
  // it grows back when the photo is turned back.
  const chosen = { width: largest.width * scale, height: largest.height * scale }
  const [reachX, reachY] = reachOf(chosen, angle)
  const fit = Math.min(1, full.width / 2 / reachX, full.height / 2 / reachY)
  const whole = angle === 0 ? Math.round : Math.floor
  const width = Math.max(1, whole(chosen.width * fit))
  const height = Math.max(1, whole(chosen.height * fit))

  // As close to the chosen place as it can be.
  const [roomX, roomY] = reachOf({ width, height }, angle)
  let centre: Point = [clamp(x * full.width, roomX, full.width - roomX), clamp(y * full.height, roomY, full.height - roomY)]
  // Whole-pixel offsets keep the picture sharp.
  if (angle === 0) centre = [Math.floor(centre[0] - width / 2 + 1e-6) + width / 2, Math.floor(centre[1] - height / 2 + 1e-6) + height / 2]

  // From a step in the picture to one in the photo, starting at a pixel of it.
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  const step = (right: number, below: number, [x, y]: Point = [0, 0]): Point => [(x + right * cos + below * sin) / full.width, (y + below * cos - right * sin) / full.height]
  // Taken from 0, so that nothing becomes -0.
  const unturned = ([right, below]: Point): Point => turns === 1 ? [below, 0 - right] : turns === 2 ? [0 - right, 0 - below] : turns === 3 ? [0 - below, right] : [right, below]
  const [fromX, fromY] = [[0, 0], [0, 1], [1, 1], [1, 0]][turns]
  const [offsetX, offsetY] = unturned(step(-width / 2, -height / 2, centre))
  return {
    width, height, turns, angle, centre,
    corner: [fromX + offsetX, fromY + offsetY],
    across: unturned(step(width, 0)),
    down: unturned(step(0, height)),
  }
}

// Fits the picture into `space`. `shown` is its size in the page and `pixels`
// how many to draw for that: one for each pixel of the screen, which has
// `density` of them to every page pixel. `detail` is the size of the copy being
// edited compared to the photo; drawing more than that has would add nothing.
export function fitFrame(frame: Size, space: Size, { zoom, density, detail }: { zoom: number; density: number; detail: number }): { shown: Size; pixels: Size } {
  const fit = Math.min(1, space.width / frame.width, space.height / frame.height) * density
  const width = Math.max(1, Math.round(frame.width * fit))
  const height = Math.max(1, Math.round(frame.height * fit))
  const scale = Math.min(zoom, Math.max(1, frame.width * detail) / width)
  return {
    shown: { width: width / density, height: height / density },
    pixels: { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) },
  }
}
