// Every version of something, for going back and forth between them. Versions
// are never changed, only replaced, so they share whatever is the same in them.
export type History<State> = { past: State[]; present: State; future: State[]; step?: object }

const MOST_STEPS = 100

export function startHistory<State>(present: State): History<State> {
  return { past: [], present, future: [] }
}

// Changes with the same `step` in a row count as one: a slider sends dozens for
// a single drag.
export function record<State>(history: History<State>, present: State, step?: object): History<State> {
  if (present === history.present) return history
  if (step && step === history.step) return { ...history, present }
  return { past: [...history.past, history.present].slice(-MOST_STEPS), present, future: [], step }
}

export function undo<State>(history: History<State>): History<State> {
  const { past, present, future } = history
  if (past.length === 0) return history
  return { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] }
}

export function redo<State>(history: History<State>): History<State> {
  const { past, present, future } = history
  if (future.length === 0) return history
  return { past: [...past, present], present: future[0], future: future.slice(1) }
}

// Corrects something in every version, for what the user didn't do and so can't
// take back.
export function amend<State>({ past, present, future, step }: History<State>, change: (state: State) => State): History<State> {
  return { past: past.map(change), present: change(present), future: future.map(change), step }
}
