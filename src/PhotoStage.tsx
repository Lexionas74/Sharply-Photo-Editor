import { useEffect, useRef, type ReactNode } from 'react'
import { createStage, type Scene } from './stage'

let stage: ReturnType<typeof createStage> | undefined

// The photo in Develop. React only passes on what to show: drawing goes past
// it, straight to the graphics chip. `children` go on top.
export function PhotoStage({ photo, look, zoom, tilt, open, openSmall, onProblem, children }: Scene & { children?: ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const { adjustments, rotation, crop, straighten, place } = look

  useEffect(() => (stage ??= createStage()).attach(host.current!), [])
  useEffect(() => stage?.show({ photo, look: { adjustments, rotation, crop, straighten, place }, zoom, tilt, open, openSmall, onProblem }), [photo, adjustments, rotation, crop, straighten, place, zoom, tilt])

  return (
    <div className="canvas">
      <div className={`photo ${tilt === undefined ? '' : 'tilting'}`} ref={host} role="img" aria-label={photo.title} />
      {children}
    </div>
  )
}
