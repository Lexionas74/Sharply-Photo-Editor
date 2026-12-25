import { isNeutral, processImage } from './imageAdjustments'
import { createCanvas, type Canvas } from './photoCanvas'
import { frameOf, type Look } from './photoFrame'

export function isUnedited({ adjustments, rotation, crop, straighten, place }: Look): boolean {
  return isNeutral(adjustments) && rotation % 360 === 0 && crop === 'original' && !straighten && !place
}

// Draws the finished picture with the reference maths, for computers without a
// graphics chip that can do it. The adjustments run last so that the vignette
// follows the cropped frame.
export function renderPhoto(photo: ImageBitmap | Canvas, look: Look): Canvas {
  const { width, height, turns, angle, centre: [x, y] } = frameOf(look, photo.width, photo.height)
  const [fullWidth, fullHeight] = turns % 2 ? [photo.height, photo.width] : [photo.width, photo.height]
  const { canvas, context } = createCanvas(width, height)
  context.translate(width / 2, height / 2)
  context.rotate(angle)
  context.translate(fullWidth / 2 - x, fullHeight / 2 - y)
  context.rotate((turns * Math.PI) / 2)
  context.drawImage(photo, -photo.width / 2, -photo.height / 2)

  if (!isNeutral(look.adjustments)) {
    const imageData = context.getImageData(0, 0, width, height)
    processImage(imageData, look.adjustments)
    context.putImageData(imageData, 0, 0)
  }
  return canvas
}
