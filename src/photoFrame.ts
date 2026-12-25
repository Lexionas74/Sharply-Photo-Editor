import type { Adjustments } from './imageAdjustments'

export type Crop = 'original' | 'square' | 'portrait' | 'wide'
export type Look = { adjustments: Adjustments; rotation: number; crop: Crop }

type Point = [number, number]
type Size = { width: number; height: number }

// The finished picture: its size in photo pixels, how many quarter turns
// clockwise the photo gets, and how much the crop then takes off the left and
// top. The rest says the same thing the other way round, for reading the photo
// pixel by pixel: `corner` is the part of it shown in the picture's top left
// corner, and `across` and `down` lead from there along the top and left edges.
// Those are fractions of the photo, so they hold for a copy of any size.
export type Frame = Size & { turns: number; left: number; top: number; corner: Point; across: Point; down: Point }

// Width divided by height of the finished picture, after any rotation.
const CROP_RATIOS = { square: 1, portrait: 4 / 5, wide: 16 / 9 }

export function frameOf({ rotation, crop }: Pick<Look, 'rotation' | 'crop'>, photoWidth: number, photoHeight: number): Frame {
  const turns = ((Math.round(rotation / 90) % 4) + 4) % 4
  const [fullWidth, fullHeight] = turns % 2 ? [photoHeight, photoWidth] : [photoWidth, photoHeight]
  const ratio = crop === 'original' ? fullWidth / fullHeight : CROP_RATIOS[crop]
  const width = Math.min(fullWidth, Math.round(fullHeight * ratio))
  const height = Math.min(fullHeight, Math.round(fullWidth / ratio))
  // Whole-pixel offsets for the centred crop keep the picture sharp.
  const left = Math.floor((fullWidth - width) / 2)
  const top = Math.floor((fullHeight - height) / 2)

  const [x, y, across, down] = [left / fullWidth, top / fullHeight, width / fullWidth, height / fullHeight]
  const place = { width, height, turns, left, top }
  switch (turns) {
    case 1: return { ...place, corner: [y, 1 - x], across: [0, -across], down: [down, 0] }
    case 2: return { ...place, corner: [1 - x, 1 - y], across: [-across, 0], down: [0, -down] }
    case 3: return { ...place, corner: [1 - y, x], across: [0, across], down: [-down, 0] }
    default: return { ...place, corner: [x, y], across: [across, 0], down: [0, down] }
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
