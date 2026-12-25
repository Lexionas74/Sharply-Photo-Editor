export type Failed<Photo> = { photo: Photo; reason: string }
export type Exported<Photo> = { saved: number; failed: Failed<Photo>[]; stopped: boolean }

export const reasonOf = (error: unknown) => error instanceof Error ? error.message : String(error)

// Saves the photos, `atOnce` of them at a time. One that fails doesn't stop the
// others.
export async function exportAll<Photo>(photos: Photo[], save: (photo: Photo) => Promise<unknown>, { atOnce = 1, onProgress, isStopped }: { atOnce?: number; onProgress: (done: number) => void; isStopped: () => boolean }): Promise<Exported<Photo>> {
  const problems = new Map<Photo, string>()
  let [next, done] = [0, 0]
  onProgress(done)
  const work = async () => {
    while (next < photos.length && !isStopped()) {
      const photo = photos[next]
      next += 1
      try {
        await save(photo)
      } catch (error) {
        problems.set(photo, reasonOf(error))
      }
      done += 1
      onProgress(done)
    }
  }
  await Promise.all(Array.from({ length: atOnce }, work))
  const failed = photos.filter((photo) => problems.has(photo)).map((photo) => ({ photo, reason: problems.get(photo)! }))
  return { saved: done - failed.length, failed, stopped: done < photos.length }
}

export function describeExport({ saved, failed, stopped }: Exported<unknown>, total: number, folder: string): string {
  if (total === 1) return saved === 1 ? `Exported to ${folder}.` : "The photo couldn't be exported:"
  const count = saved === total ? `${total} photos` : saved === 0 ? 'None of the photos were' : `${saved} of ${total} photos`
  const problem = failed.length === 0 ? '' : ` ${failed.length === 1 ? 'This one' : 'These'} couldn't be exported:`
  return `${stopped ? 'Stopped. ' : ''}${count} exported to ${folder}.${problem}`
}
