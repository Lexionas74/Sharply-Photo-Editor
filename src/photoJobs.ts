import type { Picture, Size } from './gpuRenderer'
import type { PixelBuffer } from './imageAdjustments'
import { createCanvas, toJpeg, type Canvas } from './photoCanvas'
import type { Look } from './photoFrame'
import { renderPhoto } from './renderPhoto'

// The slow work on photos, which background.ts keeps away from the window.
// Reading a photo takes a few tenths of a second and exporting one a few
// seconds. In the window itself, nothing would respond for that long.

const THUMBNAIL_EDGE = 640

function resize(picture: ImageBitmap | Canvas, width: number, height: number) {
  const { canvas, context } = createCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)))
  context.imageSmoothingQuality = 'high'
  context.drawImage(picture, 0, 0, canvas.width, canvas.height)
  return { canvas, context }
}

async function shrink(photo: Blob, edge: number) {
  const full = await createImageBitmap(photo)
  const { width, height } = full
  const scale = Math.min(1, edge / Math.max(width, height))
  const small = resize(full, width * scale, height * scale)
  full.close()
  return { ...small, width, height }
}

// The photo being edited without a graphics chip: at full, half and quarter
// size, one for each level that cpuRenderer.ts can ask for.
let copies: Canvas[] = []

export const jobs = {
  async thumbnail(photo: Blob) {
    const { canvas, width, height } = await shrink(photo, THUMBNAIL_EDGE)
    return { thumbnail: await toJpeg(canvas, 0.85), width, height }
  },

  async open(photo: Blob, edge: number): Promise<Picture> {
    const { canvas, context, width, height } = await shrink(photo, edge)
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
    return { pixels: { data, width: canvas.width, height: canvas.height }, width, height }
  },

  // `editedWidth` is the width of the photo that the edits were made on.
  async exportJpeg(photo: Blob, look: Look, editedWidth: number) {
    const full = await createImageBitmap(photo)
    return toJpeg(renderPhoto(full, look, full.width / editedWidth), 0.92)
  },

  async startEditing({ data, width, height }: PixelBuffer) {
    const photo = await createImageBitmap(new ImageData(new Uint8ClampedArray(data), width, height))
    copies = [1, 2, 4].map((smaller) => resize(photo, width / smaller, height / smaller).canvas)
    photo.close()
  },

  async edit(look: Look, { width, height }: Size, level: number) {
    return createImageBitmap(resize(renderPhoto(copies[level], look), width, height).canvas)
  },
}

export type Jobs = typeof jobs
