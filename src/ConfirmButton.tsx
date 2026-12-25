import { useState, type ReactNode } from 'react'

type ConfirmButtonProps = { className?: string; title: string; icon: ReactNode; label: string; question: string; onConfirm: () => void }

// Takes a second click. Doing anything else instead calls it off.
export function ConfirmButton({ className = '', title, icon, label, question, onConfirm }: ConfirmButtonProps) {
  const [isAsking, setIsAsking] = useState(false)
  return (
    <button className={`button outline ${className}`} title={title} onBlur={() => setIsAsking(false)} onClick={() => {
      if (isAsking) onConfirm()
      setIsAsking(!isAsking)
    }}>{icon} {isAsking ? question : label}</button>
  )
}
