import type { Picture, Size } from './gpuRenderer'
import type { PixelBuffer } from './imageAdjustments'
import type { Look } from './photoFrame'
import { renderPhoto } from './renderPhoto'

// Runs in the background (see background.ts). Reading a photo takes a few
// tenths of a second and exporting one a few seconds. In the window itself,
// nothing would respond for that long.

const THUMBNAIL_EDGE = 640

function resize(picture: ImageBitmap | OffscreenCanvas, width: number, height: number) {
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)))
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('Could not draw the photo')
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
let copies: OffscreenCanvas[] = []

const jobs = {
  async thumbnail(photo: Blob) {
    const { canvas, width, height } = await shrink(photo, THUMBNAIL_EDGE)
    return { thumbnail: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }), width, height }
  },

  async open(photo: Blob, edge: number): Promise<Picture> {
    const { canvas, context, width, height } = await shrink(photo, edge)
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
    return { pixels: { data, width: canvas.width, height: canvas.height }, width, height }
  },

  // `editedWidth` is the width of the photo that the edits were made on.
  async exportJpeg(photo: Blob, look: Look, editedWidth: number) {
    const full = await createImageBitmap(photo)
    return renderPhoto(full, look, full.width / editedWidth).convertToBlob({ type: 'image/jpeg', quality: 0.92 })
  },

  async startEditing({ data, width, height }: PixelBuffer) {
    const photo = await createImageBitmap(new ImageData(new Uint8ClampedArray(data), width, height))
    copies = [1, 2, 4].map((smaller) => resize(photo, width / smaller, height / smaller).canvas)
    photo.close()
  },

  async edit(look: Look, { width, height }: Size, level: number) {
    return resize(renderPhoto(copies[level], look), width, height).canvas.transferToImageBitmap()
  },
}

export type Jobs = typeof jobs
export type Request = { [Job in keyof Jobs]: { id: number; job: Job; input: Parameters<Jobs[Job]> } }[keyof Jobs]
export type Reply = { id: number; result?: unknown; error?: string }

async function run({ id, job, input }: Request) {
  try {
    const result = await (jobs[job] as (...input: unknown[]) => Promise<unknown>)(...input)
    // Handing over large pictures instead of copying them.
    const transfer = result instanceof ImageBitmap ? [result] : job === 'open' ? [(result as Picture).pixels.data.buffer] : []
    postMessage({ id, result } satisfies Reply, { transfer })
  } catch (error) {
    postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies Reply)
  }
}

// One at a time and in order: `edit` relies on `startEditing` having finished.
let last = Promise.resolve()
onmessage = ({ data }: MessageEvent<Request>) => {
  last = last.then(() => run(data))
}
