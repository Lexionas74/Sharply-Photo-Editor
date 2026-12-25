import { useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { exportAll, reasonOf, type Exported } from './exportAll'
import { exportedSize, watermarkPlace, type ExportOptions } from './exportOptions'
import type { Edits, Photo } from './library'
import { frameOf } from './photoFrame'
import { makeWatermark } from './watermark'

export type Folder = { name: string; path: string; isThere: boolean }
export const exportFolder = () => invoke<Folder | null>('export_folder')
export const chooseExportFolder = () => invoke<Folder | null>('choose_export_folder')

export type ExportStatus =
  | { step: 'idle' }
  | { step: 'exporting'; done: number; total: number; stopping: boolean }
  | { step: 'finished'; result: Exported<Photo>; total: number; folder: string }
  | { step: 'failed'; problem: string }

type Job = { photo: Photo; edits: Edits }

// Each photo is developed and drawn by several processor cores already, but not
// all of the work can be shared out.
const AT_ONCE = navigator.hardwareConcurrency >= 4 ? 2 : 1

export function useExport() {
  const [status, setStatus] = useState<ExportStatus>({ step: 'idle' })
  const isStopped = useRef(false)

  const start = async (photos: Photo[], editsOf: (key: string) => Edits, options: ExportOptions, folder: string) => {
    // The edits as they are now, whatever happens to them during the export.
    const jobs = photos.map((photo) => ({ photo, edits: editsOf(photo.key) }))
    const total = jobs.length
    isStopped.current = false
    setStatus({ step: 'exporting', done: 0, total, stopping: false })
    try {
      const mark = await makeWatermark(options)
      // Tauri sends bytes as they are only when they are all there is to send.
      if (mark) await invoke('set_watermark', await mark.file.arrayBuffer())

      // `Order` in src-tauri/src/exports.rs reads this.
      const save = ({ photo, edits }: Job) => {
        const frame = frameOf(edits, photo.fullWidth, photo.fullHeight)
        return invoke('export_photo', {
          order: {
            key: photo.key,
            profile: edits.profile,
            name: `${photo.title}-sharply.jpg`,
            look: { adjustments: edits.adjustments, frame, editedWidth: photo.width },
            edge: options.isSmaller ? options.edge : null,
            quality: options.quality,
            watermark: mark ? watermarkPlace(exportedSize(frame, options), mark, options) : null,
            details: { camera: options.camera, location: options.camera && options.location, copyright: options.copyright.trim() },
          },
        })
      }
      const { failed, ...result } = await exportAll(jobs, save, {
        atOnce: AT_ONCE,
        onProgress: (done) => setStatus({ step: 'exporting', done, total, stopping: isStopped.current }),
        isStopped: () => isStopped.current,
      })
      setStatus({ step: 'finished', result: { ...result, failed: failed.map(({ photo: { photo }, reason }) => ({ photo, reason })) }, total, folder })
    } catch (error) {
      setStatus({ step: 'failed', problem: `Could not export ${total === 1 ? photos[0].title : 'these photos'}: ${reasonOf(error)}` })
    }
  }

  return {
    status,
    isBusy: status.step === 'exporting',
    start,
    stop: () => {
      isStopped.current = true
      setStatus((current) => current.step === 'exporting' ? { ...current, stopping: true } : current)
    },
    dismiss: () => setStatus({ step: 'idle' }),
    showFolder: () => void invoke('show_export_folder').catch((error) => setStatus({ step: 'failed', problem: `Could not open the folder: ${reasonOf(error)}` })),
  }
}

export type Exporting = ReturnType<typeof useExport>
