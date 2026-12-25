import type { Size } from './photoFrame'

export type Corner = 'top left' | 'top right' | 'centre' | 'bottom left' | 'bottom right'

// Sizes and opacities are percentages.
export type ExportOptions = {
  // The most pixels along the longer side, if photos are made smaller.
  isSmaller: boolean
  edge: number
  quality: number
  watermark: 'none' | 'text' | 'logo'
  text: string
  corner: Corner
  size: number
  opacity: number
  // Which details from the camera go into the file.
  camera: boolean
  location: boolean
  copyright: string
}

const STORAGE_KEY = 'sharply-export'

// Where a photo was taken can be someone's home, so that isn't given away
// unless it's asked for.
export const initialOptions: ExportOptions = {
  isSmaller: false,
  edge: 2048,
  quality: 92,
  watermark: 'none',
  text: '',
  corner: 'bottom right',
  size: 25,
  opacity: 70,
  camera: true,
  location: false,
  copyright: '',
}

export const LEAST_EDGE = 100
export const MOST_EDGE = 20000

export const isEdge = (edge: number) => Number.isInteger(edge) && edge >= LEAST_EDGE && edge <= MOST_EDGE

// What was saved, as far as it still makes sense.
export function optionsFrom(saved: string | null): ExportOptions {
  let found: Record<string, unknown> = {}
  try {
    found = Object(JSON.parse(saved ?? '{}'))
  } catch { /* Not something that was saved by Sharply. */ }
  const known = Object.entries(initialOptions).map(([name, initial]) => [name, typeof found[name] === typeof initial ? found[name] : initial])
  const options = Object.fromEntries(known) as ExportOptions
  if (!isEdge(options.edge)) options.edge = initialOptions.edge
  return options
}

export const loadOptions = () => optionsFrom(localStorage.getItem(STORAGE_KEY))
export const saveOptions = (options: ExportOptions) => localStorage.setItem(STORAGE_KEY, JSON.stringify(options))

// How large a picture gets.
export function exportedSize({ width, height }: Size, { isSmaller, edge }: Pick<ExportOptions, 'isSmaller' | 'edge'>): Size {
  const scale = isSmaller ? Math.min(1, edge / Math.max(width, height)) : 1
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

// Where the watermark goes, as fractions of the picture. Its longer side is a
// share of the average side of the picture, so that it looks equally large on
// upright photos and on wide ones. `Place` in src-tauri/src/exports.rs reads this.
export function watermarkPlace(picture: Size, mark: Size, { corner, size, opacity }: Pick<ExportOptions, 'corner' | 'size' | 'opacity'>) {
  const average = (picture.width + picture.height) / 2
  const margin = average * .025
  const scale = Math.min(average * size / 100 / Math.max(mark.width, mark.height), (picture.width - 2 * margin) / mark.width, (picture.height - 2 * margin) / mark.height)
  const [width, height] = [mark.width * scale, mark.height * scale]
  const x = corner === 'centre' ? (picture.width - width) / 2 : corner.endsWith('left') ? margin : picture.width - width - margin
  const y = corner === 'centre' ? (picture.height - height) / 2 : corner.startsWith('top') ? margin : picture.height - height - margin
  return { x: x / picture.width, y: y / picture.height, width: width / picture.width, height: height / picture.height, opacity: opacity / 100 }
}
