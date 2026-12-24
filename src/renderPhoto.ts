import { Adjustments, isNeutral, processImage } from './imageAdjustments'

export type Crop = 'original' | 'square' | 'portrait' | 'wide'
export type Look = { adjustments: Adjustments; rotation: number; crop: Crop }

// Width divided by height of the finished picture, after any rotation.
const CROP_RATIOS = { square: 1, portrait: 4 / 5, wide: 16 / 9 }

export function isUnedited({ adjustments, rotation, crop }: Look): boolean {
  return isNeutral(adjustments) && rotation % 360 === 0 && crop === 'original'
}

export async function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = src
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('Failed to load image for processing'))
  })
  return image
}

// Draws the finished picture. Develop's preview and the exported file both come
// from here, so what is saved is what was on screen. Rotation is in quarter
// turns. The adjustments run last so that the vignette follows the cropped frame.
// `detailScale` is how many times larger `image` is than the preview.
export function renderPhoto(image: HTMLImageElement, { adjustments, rotation, crop }: Look, detailScale = 1): HTMLCanvasElement {
  const sideways = rotation % 180 !== 0
  const fullWidth = sideways ? image.naturalHeight : image.naturalWidth
  const fullHeight = sideways ? image.naturalWidth : image.naturalHeight
  const ratio = crop === 'original' ? fullWidth / fullHeight : CROP_RATIOS[crop]

  const canvas = document.createElement('canvas')
  canvas.width = Math.min(fullWidth, Math.round(fullHeight * ratio))
  canvas.height = Math.min(fullHeight, Math.round(fullWidth / ratio))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not draw the photo')

  // Whole-pixel offsets for the centred crop keep the picture sharp.
  const left = Math.floor((fullWidth - canvas.width) / 2)
  const top = Math.floor((fullHeight - canvas.height) / 2)
  context.translate(fullWidth / 2 - left, fullHeight / 2 - top)
  context.rotate((rotation * Math.PI) / 180)
  context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2)

  if (!isNeutral(adjustments)) {
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height)
    processImage({ data: imageData.data, width: canvas.width, height: canvas.height }, adjustments, detailScale)
    context.putImageData(imageData, 0, 0)
  }
  return canvas
}
