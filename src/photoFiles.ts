import { invoke } from '@tauri-apps/api/core'
import type { CameraProfileKey, Photo } from './library'
import { keepRecent } from './recent'

export type DevelopedRaw = { picture: Blob; cameraMake: string; cameraModel: string; profile: string; turn: number }

// Photos stay where they are on the disk and are read again when needed. What
// goes wrong later on doesn't say why, so this finds out if a file is gone.
async function check(file: File): Promise<File> {
  try {
    await file.slice(0, 1).arrayBuffer()
    return file
  } catch {
    throw new Error("The file can't be read any more. Is the card or drive that it's on still connected?")
  }
}

// Has the RAW file turned into a picture by `decode_raw` in src-tauri/src/lib.rs.
async function develop(file: File, profile: CameraProfileKey, size: 'preview' | 'full'): Promise<DevelopedRaw> {
  await check(file)
  // Tauri sends bytes as they are only when they are all there is to send.
  // Inside an object they'd be written out as text first, which takes longer
  // than developing the photo does.
  const reply = await invoke<ArrayBuffer>('decode_raw', await file.arrayBuffer(), { headers: { profile, size } })
  // The length of the details, the details as JSON, then the picture.
  const length = new DataView(reply).getUint32(0, true)
  const details = JSON.parse(new TextDecoder().decode(new Uint8Array(reply, 4, length)))
  return { ...details, picture: new Blob([new Uint8Array(reply, 4 + length)], { type: 'image/png' }) }
}

// A developed photo is about 6 MB. Keeping that for hundreds of them would fill
// the memory of most laptops, and developing one again takes about a second.
const recent = keepRecent<DevelopedRaw>(8)

export function developPreview(file: File, key: string, profile: CameraProfileKey): Promise<DevelopedRaw> {
  return recent(`${profile} ${key}`, () => develop(file, profile, 'preview'))
}

type Source = Pick<Photo, 'kind' | 'file' | 'key'>

export async function pictureToEdit({ kind, file, key }: Source, profile: CameraProfileKey): Promise<Blob> {
  return kind === 'RAW' ? (await developPreview(file, key, profile)).picture : check(file)
}

// RAW photos are edited at preview size, so exporting one develops the file
// again with every pixel that the camera recorded.
export async function pictureToExport({ kind, file }: Source, profile: CameraProfileKey): Promise<Blob> {
  return kind === 'RAW' ? (await develop(file, profile, 'full')).picture : check(file)
}
