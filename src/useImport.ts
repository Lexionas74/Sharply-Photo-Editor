import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { reasonOf } from './exportAll'
import type { CameraProfileKey, Library, Photo } from './library'
import { choosePhotos, developPhoto, importPhoto, openLibrary, type Found } from './photoFiles'

type Progress = { done: number; total: number; stopping: boolean }

const countOf = (count: number, one: string, more: string) => `${count} ${count === 1 ? `photo ${one}` : `photos ${more}`}`

// Photos are in the order they were imported in, but they don't always finish
// in that order.
function withPhoto(photos: Photo[], photo: Photo): Photo[] {
  let at = photos.length
  while (at > 0 && (photos[at - 1].batch - photo.batch || photos[at - 1].place - photo.place) > 0) at -= 1
  return [...photos.slice(0, at), photo, ...photos.slice(at)]
}

// Two photos at once make better use of a computer with four processor cores or
// more. On a smaller one, that would leave nothing for the window.
const AT_ONCE = navigator.hardwareConcurrency >= 4 ? 2 : 1

type Importing = {
  photos: Photo[]
  setPhotos: (change: (photos: Photo[]) => Photo[]) => void
  library: Pick<Library, 'editsOf' | 'matchTurn'>
  // The first photo is in the library.
  onStart: () => void
}

export function useImport({ photos, setPhotos, library, onStart }: Importing) {
  const [progress, setProgress] = useState<Progress>()
  const [note, setNote] = useState('')
  const [problems, setProblems] = useState<string[]>([])
  const [isDragging, setIsDragging] = useState(false)
  const latest = useRef({ photos, library, onStart })
  latest.current = { photos, library, onStart }
  const isStopped = useRef(false)
  const last = useRef(Promise.resolve())

  const addProblem = (problem: string) => setProblems((current) => [...current, problem])

  const importAll = async ({ photos: found, known, moved }: Found) => {
    // The user changed their mind.
    if (found.length + known === 0) return
    setProblems([])
    setNote([
      known > 0 && `${countOf(known, 'is', 'are')} already in your library.`,
      moved > 0 && `${countOf(moved, 'was', 'were')} in another place, and Sharply uses the new one from now on.`,
    ].filter(Boolean).join(' '))
    if (moved > 0) {
      const opened = await openLibrary()
      if (opened) setPhotos(() => opened.photos)
    }
    if (found.length === 0) return

    isStopped.current = false
    const batch = (latest.current.photos.at(-1)?.batch ?? 0) + 1
    let [next, done, imported] = [0, 0, 0]
    const showProgress = () => setProgress({ done, total: found.length, stopping: isStopped.current })
    showProgress()
    const work = async () => {
      while (next < found.length && !isStopped.current) {
        const place = next
        const { key, fileName } = found[place]
        next += 1
        try {
          const photo = await importPhoto(key, batch, place, latest.current.library.editsOf(key).profile)
          latest.current.library.matchTurn(key, photo.turn)
          setPhotos((current) => withPhoto(current, photo))
          // Only the first one brings up the library. The rest are added while
          // the user goes on, possibly with editing.
          if (imported === 0) latest.current.onStart()
          imported += 1
        } catch (error) {
          addProblem(`${fileName} could not be imported: ${reasonOf(error)}`)
        }
        done += 1
        showProgress()
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, work))
    setProgress(undefined)
  }

  // One import after the other, whatever is dropped during one.
  const queue = (found: Found) => {
    last.current = last.current.then(() => importAll(found)).catch((error) => {
      setProgress(undefined)
      addProblem(reasonOf(error))
    })
  }

  useEffect(() => {
    const listening = [
      listen<boolean>('photos-over', ({ payload }) => setIsDragging(payload)),
      listen<Found>('photos-dropped', ({ payload }) => {
        queue(payload)
        if (payload.photos.length + payload.known === 0) setNote('Sharply found no photos there. It opens RAW, JPG, PNG, TIFF, WebP, BMP and GIF files.')
      }),
    ]
    return () => listening.forEach((stop) => void stop.then((stop) => stop()))
  }, [])

  return {
    progress, note, problems, isDragging,
    choose: () => void choosePhotos().then(queue, (error) => addProblem(reasonOf(error))),
    stop: () => {
      isStopped.current = true
      setProgress((current) => current && { ...current, stopping: true })
    },
    dismiss: () => {
      setNote('')
      setProblems([])
    },
    developAgain: async ({ key, title }: Photo, profile: CameraProfileKey) => {
      try {
        const developed = await developPhoto(key, profile)
        setPhotos((current) => current.map((photo) => photo.key === key ? developed : photo))
      } catch (error) {
        addProblem(`The camera profile could not be applied to ${title}: ${reasonOf(error)}`)
      }
    },
  }
}

export type Imports = ReturnType<typeof useImport>
