import { isNeutral, processImage } from './imageAdjustments'
import { frameOf, type Look } from './photoFrame'

export function isUnedited({ adjustments, rotation, crop }: Look): boolean {
  return isNeutral(adjustments) && rotation % 360 === 0 && crop === 'original'
}

// Draws the finished picture with the reference maths. Exported files come from
// here. It takes seconds on a large photo, so it runs in the background, and
// Develop shows what gpuRenderer.ts draws instead. The adjustments run last so
// that the vignette follows the cropped frame. `detailScale` is how many times
// larger `photo` is than the one that was edited.
export function renderPhoto(photo: ImageBitmap | OffscreenCanvas, look: Look, detailScale = 1): OffscreenCanvas {
  const { width, height, turns, left, top } = frameOf(look, photo.width, photo.height)
  const [fullWidth, fullHeight] = turns % 2 ? [photo.height, photo.width] : [photo.width, photo.height]
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('Could not draw the photo')

  context.translate(fullWidth / 2 - left, fullHeight / 2 - top)
  context.rotate((turns * Math.PI) / 2)
  context.drawImage(photo, -photo.width / 2, -photo.height / 2)

  if (!isNeutral(look.adjustments)) {
    const imageData = context.getImageData(0, 0, width, height)
    processImage(imageData, look.adjustments, detailScale)
    context.putImageData(imageData, 0, 0)
  }
  return canvas
}
