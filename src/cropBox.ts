import { angleOf, clamp, frameOf, largestCrop, ratioOf, reachOf, turnedSize, type Crop, type Framing, type Place, type Size } from './photoFrame.ts'

// The crop while it is being changed: its middle and its size, in pixels of the
// photo after any quarter turns. The box is always upright, and the photo can
// lie at an angle under it.
export type Box = Size & { x: number; y: number }

// The side or corner that is being dragged: -1 is left or top, 1 right or
// bottom, and 0 neither.
export type Handle = [across: -1 | 0 | 1, down: -1 | 0 | 1]

type Point = [number, number]

// From a step on the screen to one in the photo.
const inPhoto = ([right, below]: Point, angle: number): Point => {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  return [right * cos + below * sin, below * cos - right * sin]
}

export function boxOf(framing: Framing, photo: Size): Box {
  const { width, height, centre: [x, y] } = frameOf(framing, photo.width, photo.height)
  return { x, y, width, height }
}

export function moveBox(box: Box, by: Point, full: Size, angle: number): Box {
  const [right, below] = inPhoto(by, angle)
  const [reachX, reachY] = reachOf(box, angle)
  return { ...box, x: clamp(box.x + right, reachX, full.width - reachX), y: clamp(box.y + below, reachY, full.height - reachY) }
}

// How far along `step` a point can go before it leaves the photo, from 0 to 1.
function furthest([x, y]: Point, [right, below]: Point, full: Size): number {
  const along = (at: number, step: number, most: number) => {
    if (Math.abs(step) < 1e-9) return 1
    return ((step > 0 ? most : 0) - at) / step
  }
  return clamp(Math.min(along(x, right, full.width), along(y, below, full.height)), 0, 1)
}

// Boxes are whole pixels wide and high, which puts them a little off their
// shape. That would grow with them. The side or corner across from the handle
// stays where it is.
function shaped(box: Box, ratio: number, [across, down]: Handle, angle: number): Box {
  const width = Math.min(box.width, box.height * ratio)
  const height = Math.min(box.height, box.width / ratio)
  const [x, y] = inPhoto([across * (width - box.width) / 2, down * (height - box.height) / 2], angle)
  return { x: box.x + x, y: box.y + y, width, height }
}

// Drags a side or a corner, and leaves the one opposite where it is. With a
// `ratio`, the box keeps that shape.
export function resizeBox(from: Box, handle: Handle, by: Point, full: Size, angle: number, ratio?: number): Box {
  const [across, down] = handle
  const box = ratio ? shaped(from, ratio, handle, angle) : from
  const least = Math.min(box.width, box.height, Math.max(16, Math.min(full.width, full.height) * .03))
  const at = (right: number, below: number): Point => {
    const [x, y] = inPhoto([right, below], angle)
    return [box.x + x, box.y + y]
  }

  if (ratio) {
    const anchor: Point = [-across * box.width / 2, -down * box.height / 2]
    const grown = Math.max(across ? 1 + across * by[0] / box.width : 0, down ? 1 + down * by[1] / box.height : 0)
    let scale = Math.max(grown, least / Math.min(box.width, box.height))
    if (scale > 1) {
      // Every corner goes straight away from the anchor.
      const allowed = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([right, below]) => {
        const corner: Point = [right * box.width / 2, below * box.height / 2]
        return furthest(at(...corner), inPhoto([(corner[0] - anchor[0]) * (scale - 1), (corner[1] - anchor[1]) * (scale - 1)], angle), full)
      })
      scale = 1 + (scale - 1) * Math.min(...allowed)
    }
    const [x, y] = at(anchor[0] * (1 - scale), anchor[1] * (1 - scale))
    return { x, y, width: box.width * scale, height: box.height * scale }
  }

  let [left, top, right, bottom] = [-box.width / 2, -box.height / 2, box.width / 2, box.height / 2]
  // One side after the other, each as far as both its ends can go.
  if (across) {
    const from = across > 0 ? right : left
    const target = across > 0 ? Math.max(left + least, right + by[0]) : Math.min(right - least, left + by[0])
    const step = inPhoto([target - from, 0], angle)
    const to = from + (target - from) * Math.min(furthest(at(from, top), step, full), furthest(at(from, bottom), step, full))
    if (across > 0) right = to
    else left = to
  }
  if (down) {
    const from = down > 0 ? bottom : top
    const target = down > 0 ? Math.max(top + least, bottom + by[1]) : Math.min(bottom - least, top + by[1])
    const step = inPhoto([0, target - from], angle)
    const to = from + (target - from) * Math.min(furthest(at(left, from), step, full), furthest(at(right, from), step, full))
    if (down > 0) bottom = to
    else top = to
  }
  const [x, y] = at((left + right) / 2, (top + bottom) / 2)
  return { x, y, width: right - left, height: bottom - top }
}

const short = (value: number) => Math.round(value * 1e5) / 1e5

// What to remember about a box. The whole photo isn't a crop at all.
export function placeOf(box: Box, crop: Crop, full: Size): Place | undefined {
  const free = crop === 'free'
  const ratio = free ? box.width / box.height : ratioOf({ crop }, full)
  const scale = Math.min(1, short(box.width / largestCrop(ratio, full).width))
  if (crop === 'original' && scale > .999) return undefined
  return { x: short(box.x / full.width), y: short(box.y / full.height), scale, ...(free && { ratio: short(ratio) }) }
}

// The same crop somewhere else. It keeps the size that was chosen for it, even
// if there's less room for it while the photo is at an angle.
export const placeAt = ({ x, y }: Box, { place }: Framing, full: Size): Place => ({ ...(place ?? { scale: 1 }), x: short(x / full.width), y: short(y / full.height) })

// Another shape around the same middle, as large as it can be. A free crop
// starts out as whatever was there.
export function withShape(framing: Framing, crop: Crop, photo: Size): Pick<Framing, 'crop' | 'place'> {
  const full = turnedSize(framing.rotation, photo)
  if (crop === 'free') return { crop, place: placeOf(boxOf(framing, photo), crop, full) }
  const { place } = framing
  return { crop, place: crop === 'original' || !place ? undefined : { x: place.x, y: place.y, scale: 1 } }
}

// The crop stays on the same part of the photo when that gets a quarter turn.
export function turnPlace(place: Place | undefined, quarters: number): Place | undefined {
  if (!place) return undefined
  let turned = place
  for (let left = ((quarters % 4) + 4) % 4; left > 0; left -= 1) {
    turned = { ...turned, x: short(1 - turned.y), y: turned.x, ...(turned.ratio && { ratio: short(1 / turned.ratio) }) }
  }
  return turned
}

// Leaves some room for the handles around the photo.
export const roomToCrop = ({ width, height }: Size): Size => ({ width: Math.max(1, width - 40), height: Math.max(1, height - 40) })

// Makes room for the whole photo at an angle. Photo pixels times `scale` are
// page pixels.
export function fitTilted(full: Size, space: Size, straighten?: number): number {
  const [reachX, reachY] = reachOf(full, angleOf(straighten))
  return Math.min(1, space.width / 2 / reachX, space.height / 2 / reachY)
}

// The shape that a box has to keep.
export const shapeOf = (framing: Framing, full: Size) => framing.crop === 'free' ? undefined : ratioOf(framing, full)
