import type { Picture } from './gpuRenderer'
import { jobs, type Jobs } from './photoJobs'

// The background task that background.ts starts. It does the jobs in
// photoJobs.ts.

export type Request = { [Job in keyof Jobs]: { id: number; job: Job; input: Parameters<Jobs[Job]> } }[keyof Jobs]
export type Reply = { id: number; result?: unknown; error?: string; canNotDraw?: true }

const canDraw = (() => {
  try {
    return Boolean(new OffscreenCanvas(1, 1).getContext('2d'))
  } catch {
    return false
  }
})()

async function run({ id, job, input }: Request) {
  if (!canDraw) return postMessage({ id, canNotDraw: true } satisfies Reply)
  try {
    const result = await (jobs[job] as (...input: unknown[]) => Promise<unknown>)(...input)
    // Handing over large pictures instead of copying them.
    const transfer = result instanceof ImageBitmap ? [result] : job === 'open' ? [(result as Picture).pixels.data.buffer] : []
    postMessage({ id, result } satisfies Reply, { transfer })
  } catch (error) {
    postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies Reply)
  }
}

// One at a time and in order: `edit` relies on `startEditing` having finished.
let last = Promise.resolve()
onmessage = ({ data }: MessageEvent<Request>) => {
  last = last.then(() => run(data))
}
