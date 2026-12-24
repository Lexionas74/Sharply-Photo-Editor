import { useEffect, useRef } from 'react'
import { createStage, type Scene } from './stage'

let stage: ReturnType<typeof createStage> | undefined

// The photo in Develop. React only passes on what to show: drawing goes past
// it, straight to the graphics chip.
export function PhotoStage({ photo, look, zoom, open, onProblem }: Scene) {
  const host = useRef<HTMLDivElement>(null)
  const { adjustments, rotation, crop } = look

  useEffect(() => (stage ??= createStage()).attach(host.current!), [])
  useEffect(() => stage?.show({ photo, look: { adjustments, rotation, crop }, zoom, open, onProblem }), [photo, adjustments, rotation, crop, zoom])

  return <div className="canvas" ref={host} role="img" aria-label={photo.title} />
}
