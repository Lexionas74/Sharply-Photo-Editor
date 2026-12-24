// Remembers the last `limit` things that were loaded, by key. Anything older is
// let go and loaded again if it's needed after all, so memory stays bounded.
export function keepRecent<Value>(limit: number) {
  const kept = new Map<string, Promise<Value>>()

  return (key: string, load: () => Promise<Value>): Promise<Value> => {
    const value = kept.get(key) ?? load()
    // Taking it out and putting it back moves it to the end of the line.
    kept.delete(key)
    kept.set(key, value)
    value.catch(() => {
      if (kept.get(key) === value) kept.delete(key)
    })
    for (const oldest of kept.keys()) {
      if (kept.size <= limit) break
      kept.delete(oldest)
    }
    return value
  }
}
