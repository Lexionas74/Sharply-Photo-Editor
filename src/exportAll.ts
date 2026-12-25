export type Failed<Photo> = { photo: Photo; reason: string }
export type Exported<Photo> = { saved: number; failed: Failed<Photo>[]; stopped: boolean }

export const reasonOf = (error: unknown) => error instanceof Error ? error.message : String(error)

// Saves photos one after the other, because each can take a lot of memory. One
// that fails doesn't stop the others.
export async function exportAll<Photo>(photos: Photo[], save: (photo: Photo) => Promise<unknown>, { onProgress, isStopped }: { onProgress: (done: number) => void; isStopped: () => boolean }): Promise<Exported<Photo>> {
  const failed: Failed<Photo>[] = []
  let done = 0
  onProgress(done)
  for (const photo of photos) {
    if (isStopped()) break
    try {
      await save(photo)
    } catch (error) {
      failed.push({ photo, reason: reasonOf(error) })
    }
    done += 1
    onProgress(done)
  }
  return { saved: done - failed.length, failed, stopped: done < photos.length }
}

export function describeExport({ saved, failed, stopped }: Exported<unknown>, total: number, folder: string): string {
  const count = saved === total ? `${total} photos` : saved === 0 ? 'None of the photos were' : `${saved} of ${total} photos`
  const problem = failed.length === 0 ? '' : ` ${failed.length === 1 ? 'This one' : 'These'} couldn't be exported:`
  return `${stopped ? 'Stopped. ' : ''}${count} exported to ${folder}.${problem}`
}
