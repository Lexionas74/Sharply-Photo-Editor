// Saves the latest value once nothing has changed for `wait` milliseconds. A
// slider changes dozens of times a second, which is too often to write to disk.
export function saveSoon<Value>(save: (value: Value) => void, wait: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let finish = () => {}

  return {
    change(value: Value) {
      clearTimeout(timer)
      finish = () => {
        clearTimeout(timer)
        finish = () => {}
        save(value)
      }
      timer = setTimeout(finish, wait)
    },
    // Saves what is still waiting, for when the app closes.
    finish: () => finish(),
  }
}
