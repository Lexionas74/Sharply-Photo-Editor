import { invoke } from '@tauri-apps/api/core'
import type { ExportOptions } from './exportOptions'
import type { Size } from './photoFrame'

export type Watermark = Size & { file: Blob }

// Large enough to stay sharp on any photo.
const LONGEST = 3000
const HIGHEST = 600

// White with a soft shadow, which can be read on light and dark photos.
async function drawText(text: string): Promise<Watermark | undefined> {
  const font = (size: number) => `600 ${size}px Archivo, system-ui, sans-serif`
  await document.fonts.load(font(100), text)
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return undefined

  context.font = font(100)
  const measured = context.measureText(text)
  const [left, right] = [measured.actualBoundingBoxLeft, measured.actualBoundingBoxRight]
  const [above, below] = [measured.actualBoundingBoxAscent, measured.actualBoundingBoxDescent]
  if (left + right <= 0 || above + below <= 0) return undefined

  const scale = Math.min(LONGEST / (left + right), HIGHEST / (above + below))
  const blur = 8 * scale
  canvas.width = Math.ceil((left + right) * scale + 2 * blur)
  canvas.height = Math.ceil((above + below) * scale + 2 * blur)
  // A new size resets everything else.
  context.font = font(100 * scale)
  context.fillStyle = 'white'
  context.shadowColor = 'rgb(0 0 0 / .6)'
  context.shadowBlur = blur
  context.fillText(text, left * scale + blur, above * scale + blur)
  const file = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  return file ? { file, width: canvas.width, height: canvas.height } : undefined
}

async function readLogo(): Promise<Watermark | undefined> {
  const file = new Blob([await invoke<ArrayBuffer>('logo')], { type: 'image/png' })
  if (file.size === 0) return undefined
  const { width, height } = await createImageBitmap(file)
  return { file, width, height }
}

// The user's text or logo as a picture, if there is one.
export async function makeWatermark({ watermark, text }: Pick<ExportOptions, 'watermark' | 'text'>): Promise<Watermark | undefined> {
  if (watermark === 'text') return text.trim() ? drawText(text.trim()) : undefined
  return watermark === 'logo' ? readLogo() : undefined
}

export const chooseLogo = () => invoke<boolean>('choose_logo')
