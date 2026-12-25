import { useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { startBackground } from './background'
import { exportAll, reasonOf, type Exported } from './exportAll'
import type { Edits, Photo } from './library'
import { pictureToExport } from './photoFiles'

export type ExportStatus =
  | { step: 'idle' | 'choosing' | 'exportingOne' }
  | { step: 'exporting'; done: number; total: number; stopping: boolean }
  | { step: 'finished'; result: Exported<Photo>; total: number; folder: string }
  | { step: 'failed'; problem: string }

type Job = { photo: Photo; edits: Edits }

const fileNameOf = ({ title }: Photo) => `${title}-sharply.jpg`

export function useExport() {
  const [status, setStatus] = useState<ExportStatus>({ step: 'idle' })
  const isStopped = useRef(false)

  const develop = async (background: ReturnType<typeof startBackground>, { photo, edits }: Job) =>
    background.ask('exportJpeg', await pictureToExport(photo, edits.profile), edits, photo.width)

  const download = async (job: Job) => {
    const link = document.createElement('a')
    link.download = fileNameOf(job.photo)
    link.href = URL.createObjectURL(await develop(startBackground(), job))
    link.click()
    // Saving it starts a moment later, and needs the address until then.
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
  }

  // The layout is the one that `save_export` in src-tauri/src/exports.rs reads.
  const saveToFolder = async (background: ReturnType<typeof startBackground>, job: Job) => {
    const jpeg = await develop(background, job)
    const name = new TextEncoder().encode(fileNameOf(job.photo))
    const length = new DataView(new ArrayBuffer(4))
    length.setUint32(0, name.length, true)
    await invoke('save_export', await new Blob([length, name, jpeg]).arrayBuffer())
  }

  // One photo goes to the downloads folder. For several, the user picks one.
  const start = async (photos: Photo[], editsOf: (key: string) => Edits) => {
    // The edits as they are now, whatever happens to them during the export.
    const jobs = photos.map((photo) => ({ photo, edits: editsOf(photo.key) }))
    const total = jobs.length
    try {
      if (total === 1) {
        setStatus({ step: 'exportingOne' })
        await download(jobs[0])
        setStatus({ step: 'idle' })
        return
      }
      setStatus({ step: 'choosing' })
      const folder = await invoke<string | null>('choose_export_folder')
      if (folder === null) {
        setStatus({ step: 'idle' })
        return
      }
      isStopped.current = false
      const background = startBackground()
      const { failed, ...result } = await exportAll(jobs, (job) => saveToFolder(background, job), {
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
    isBusy: ['choosing', 'exportingOne', 'exporting'].includes(status.step),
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
