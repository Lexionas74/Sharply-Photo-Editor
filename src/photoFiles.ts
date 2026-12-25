import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import type { CameraProfileKey, Photo } from './library'
import { keepRecent } from './recent'

// What src-tauri/src/library.rs knows about a photo. The files are read there,
// and this only asks for them by key.
export type SavedPhoto = {
  key: string
  path: string
  // Photos imported together have the same batch, and a place in it.
  batch: number
  place: number
  kind: 'RAW' | 'JPG' | 'PNG' | 'TIFF' | 'WEBP' | 'BMP' | 'GIF'
  // The size of the picture that gets edited, and of an exported file.
  width: number
  height: number
  fullWidth: number
  fullHeight: number
  cameraMake: string
  cameraModel: string
  // The camera profile it was developed with: its name, and what was asked for.
  profile: string
  developedAs: CameraProfileKey
  turn: number
  // What its small copy is called.
  id: string
}

// Photos that the user chose. `known` of them are in the library already, and
// `moved` of those were in another place.
export type Found = { photos: { key: string; fileName: string }[]; known: number; moved: number }

export function photoOf(saved: SavedPhoto): Photo {
  // Windows has its own separator, which elsewhere can be part of a name.
  const separator = saved.path.startsWith('/') ? '/' : /[\\/]/
  const folders = saved.path.split(separator)
  const fileName = folders.pop() ?? ''
  return {
    ...saved,
    fileName,
    folder: saved.path.slice(0, -fileName.length - 1),
    title: fileName.replace(/\.[^/.]+$/, ''),
    location: saved.kind === 'RAW' ? `${saved.cameraMake} RAW import` : 'Imported photo',
    // Another picture needs another address, or the old one stays on show.
    thumbnail: `${convertFileSrc(saved.id, 'thumbnail')}?${saved.developedAs}`,
  }
}

// Nothing, if another Sharply has the library open.
export async function openLibrary(): Promise<{ photos: Photo[]; damaged: boolean } | undefined> {
  const opened = await invoke<{ photos: SavedPhoto[]; damaged: boolean } | null>('open_library')
  return opened ? { ...opened, photos: opened.photos.map(photoOf) } : undefined
}

export const choosePhotos = () => invoke<Found>('choose_photos')
export const importPhoto = async (key: string, batch: number, place: number, profile: CameraProfileKey) => photoOf(await invoke('import_photo', { key, batch, place, profile }))
export const developPhoto = async (key: string, profile: CameraProfileKey) => photoOf(await invoke('develop_photo', { key, profile }))
export const removePhotos = (keys: string[]) => invoke('remove_photos', { keys })

// Pages can show thumbnails by their address, but not read their pixels.
export const readThumbnail = async ({ id }: Photo) => new Blob([await invoke<ArrayBuffer>('open_thumbnail', { id })])

// The photo in Develop and the ones on either side of it.
const recent = keepRecent<Blob>(3)

export function pictureToEdit({ key }: Photo, profile: CameraProfileKey): Promise<Blob> {
  return recent(`${profile} ${key}`, async () => new Blob([await invoke<ArrayBuffer>('open_photo', { key, profile })]))
}
