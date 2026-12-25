import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { boxOf, fitTilted, moveBox, placeAt, placeOf, resizeBox, roomToCrop, shapeOf, type Box, type Handle } from './cropBox'
import type { Photo } from './library'
import { angleOf, turnedSize, type Framing, type Place } from './photoFrame'

const HANDLES: Handle[] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]
const CURSORS: Record<string, string> = { '-1,-1': 'nwse', '1,1': 'nwse', '1,-1': 'nesw', '-1,1': 'nesw', '0,-1': 'ns', '0,1': 'ns', '-1,0': 'ew', '1,0': 'ew' }
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

const needsArrows = (target: EventTarget | null) => target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && target.type !== 'checkbox')

type CropToolProps = {
  photo: Photo
  framing: Framing
  // `step` is the same object for as long as one key press lasts.
  onChange: (place: Place | undefined, step?: object) => void
}

// The crop as a box on top of the whole photo. It lies straight, and the photo
// at an angle under it, just as in the finished picture.
export function CropTool({ photo, framing, onChange }: CropToolProps) {
  const layer = useRef<HTMLDivElement>(null)
  const [space, setSpace] = useState({ width: 0, height: 0 })
  // The box while it's being dragged. The edits only change when it's let go.
  const [held, setHeld] = useState<Box>()
  const drag = useRef<{ handle?: Handle; x: number; y: number; box: Box }>(undefined)

  useLayoutEffect(() => {
    const resize = new ResizeObserver(([{ contentRect }]) => setSpace({ width: contentRect.width, height: contentRect.height }))
    resize.observe(layer.current!)
    return () => resize.disconnect()
  }, [])

  const full = turnedSize(framing.rotation, photo)
  const angle = angleOf(framing.straighten)
  const scale = fitTilted(full, roomToCrop(space), framing.straighten)
  const box = held ?? boxOf(framing, photo)

  const start = (event: PointerEvent<HTMLElement>, handle?: Handle) => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { handle, x: event.clientX, y: event.clientY, box }
  }
  const pull = (event: PointerEvent) => {
    if (!drag.current) return
    const { handle, x, y, box } = drag.current
    const by: [number, number] = [(event.clientX - x) / scale, (event.clientY - y) / scale]
    const next = handle ? resizeBox(box, handle, by, full, angle, shapeOf(framing, full)) : moveBox(box, by, full, angle)
    setHeld(JSON.stringify(next) === JSON.stringify(box) ? undefined : next)
  }
  const letGo = () => {
    if (held && drag.current?.handle) onChange(placeOf(held, framing.crop, full))
    else if (held) onChange(placeAt(held, framing, full))
    drag.current = undefined
    setHeld(undefined)
  }

  const nudge = (event: KeyboardEvent, step: object) => {
    const [right, below] = ARROWS[event.key]
    const by = (event.shiftKey ? 10 : 1) / scale
    const next = moveBox(box, [right * by, below * by], full, angle)
    if (next.x !== box.x || next.y !== box.y) onChange(placeAt(next, framing, full), step)
  }
  const latest = useRef(nudge)
  latest.current = nudge

  // The arrow keys move the crop, before they get to go to other photos.
  useEffect(() => {
    let step = {}
    const press = (event: KeyboardEvent) => {
      if (!(event.key in ARROWS) || event.ctrlKey || event.metaKey || event.altKey || needsArrows(event.target) || document.querySelector('dialog[open]')) return
      event.preventDefault()
      if (!event.repeat) step = {}
      latest.current(event, step)
    }
    window.addEventListener('keydown', press, { capture: true })
    return () => window.removeEventListener('keydown', press, { capture: true })
  }, [])

  // From the middle of the photo to the middle of the box, turned with the photo.
  const [right, below] = [box.x - full.width / 2, box.y - full.height / 2]
  const left = (right * Math.cos(angle) - below * Math.sin(angle)) * scale
  const top = (right * Math.sin(angle) + below * Math.cos(angle)) * scale
  const style = { width: box.width * scale, height: box.height * scale, transform: `translate(-50%, -50%) translate(${left}px, ${top}px)` }
  const inFile = photo.fullWidth / photo.width

  return (
    <div className="crop-layer" ref={layer}>
      {space.width > 0 && (
        <div className="crop-box" style={style} onPointerDown={start} onPointerMove={pull} onLostPointerCapture={letGo}>
          <span className="badge">{Math.round(box.width * inFile)} × {Math.round(box.height * inFile)}</span>
          {HANDLES.map((handle) => (
            <span className={`crop-handle ${handle[0] && handle[1] ? 'corner' : 'side'}`} key={String(handle)} style={{ left: `${(handle[0] + 1) * 50}%`, top: `${(handle[1] + 1) * 50}%`, cursor: `${CURSORS[String(handle)]}-resize` }} onPointerDown={(event) => start(event, handle)} />
          ))}
        </div>
      )}
    </div>
  )
}
