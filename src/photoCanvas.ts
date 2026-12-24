export type Canvas = OffscreenCanvas | HTMLCanvasElement

// Somewhere to draw a photo. The window and the background each have their own
// kind of canvas.
export function createCanvas(width: number, height: number) {
  const canvas: Canvas = typeof document === 'undefined'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height })
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null
  if (!context) throw new Error('Could not draw the photo')
  return { canvas, context }
}

export function toJpeg(canvas: Canvas, quality: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: 'image/jpeg', quality })
  return new Promise((resolve, reject) => {
    canvas.toBlob((jpeg) => jpeg ? resolve(jpeg) : reject(new Error('Could not save the photo')), 'image/jpeg', quality)
  })
}
