import type { Jobs, Reply } from './photoWorker'

// Does the jobs in photoWorker.ts one after the other, without holding up the
// window. After `idleTime` milliseconds with nothing to do, the task behind it
// ends, because only then does the memory that large photos took come back. The
// next job starts another, which takes a few milliseconds.
export function startBackground(idleTime = 2000) {
  const waiting = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>()
  let asked = 0
  let worker: Worker | undefined
  let ending: ReturnType<typeof setTimeout> | undefined

  function end() {
    worker?.terminate()
    worker = undefined
  }

  function start(): Worker {
    const next = new Worker(new URL('./photoWorker.ts', import.meta.url), { type: 'module' })
    next.onmessage = ({ data: { id, result, error } }: MessageEvent<Reply>) => {
      const { resolve, reject } = waiting.get(id)!
      waiting.delete(id)
      if (error === undefined) resolve(result)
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
      const id = (asked += 1)
      worker.postMessage({ id, job, input })
      return new Promise((resolve, reject) => waiting.set(id, { resolve, reject })) as ReturnType<Jobs[Job]>
    },
  }
}

// For reading photos. Exports get their own, so that they hold up nothing else.
export const background = startBackground()
