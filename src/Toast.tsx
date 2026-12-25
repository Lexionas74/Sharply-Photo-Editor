import { useEffect } from 'react'

export type Message = { text: string }

// Says that something worked, then goes away by itself. A new `message` starts
// the time again, even with the same text.
export function Toast({ message, onDone }: { message?: Message; onDone: () => void }) {
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(onDone, 5000)
    return () => clearTimeout(timer)
  }, [message])

  return <div className="toast" role="status">{message && <p>{message.text}</p>}</div>
}
