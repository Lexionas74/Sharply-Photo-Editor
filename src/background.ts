import { jobs, type Jobs } from './photoJobs'
import type { Reply, Request } from './photoWorker'

// Ubuntu's browser engine only learned to draw in the background in version
// 2.46, from 2024. On a computer with an older one, the window has to do the
// jobs itself. It doesn't respond while it's at it, but everything works.
let last: Promise<unknown> = Promise.resolve()
function doInWindow({ job, input }: Request): Promise<unknown> {
  const result = last.then(() => (jobs[job] as (...input: unknown[]) => Promise<unknown>)(...input))
  last = result.catch(() => {})
  return result
}

// Does the jobs in photoJobs.ts one after the other, without holding up the
// window. After `idleTime` milliseconds with nothing to do, the task behind it
// ends, because only then does the memory that large photos took come back. The
// next job starts another, which takes a few milliseconds.
export function startBackground(idleTime = 2000) {
  const waiting = new Map<number, { request: Request; resolve: (result: any) => void; reject: (error: Error) => void }>()
  let asked = 0
  let worker: Worker | undefined
  let ending: ReturnType<typeof setTimeout> | undefined

  function end() {
    worker?.terminate()
    worker = undefined
  }

  function start(): Worker {
    const next = new Worker(new URL('./photoWorker.ts', import.meta.url), { type: 'module' })
    next.onmessage = ({ data: { id, result, error, canNotDraw } }: MessageEvent<Reply>) => {
      const { request, resolve, reject } = waiting.get(id)!
      waiting.delete(id)
      if (canNotDraw) resolve(doInWindow(request))
      else if (error === undefined) resolve(result)
      else reject(new Error(error))
      if (waiting.size === 0 && idleTime < Infinity) ending = setTimeout(end, idleTime)
    }
    // A job that fails sends a reply, so this is the task itself: it never started.
    next.onerror = ({ message }) => {
      end()
      for (const { reject } of waiting.values()) reject(new Error(message || 'The background task could not be started'))
      waiting.clear()
    }
    return next
  }

  return {
    ask<Job extends keyof Jobs>(job: Job, ...input: Parameters<Jobs[Job]>): ReturnType<Jobs[Job]> {
      clearTimeout(ending)
      worker ??= start()
      const request = { id: (asked += 1), job, input } as Request
      worker.postMessage(request)
      return new Promise((resolve, reject) => waiting.set(request.id, { request, resolve, reject })) as ReturnType<Jobs[Job]>
    },
  }
}

// For reading photos. Exports get their own, so that they hold up nothing else.
export const background = startBackground()
