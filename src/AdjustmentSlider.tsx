import { useRef, type CSSProperties } from 'react'
import { clamp } from './photoFrame'

type AdjustmentSliderProps = {
  label: string
  value: number
  min?: number
  // `step` is the same object for as long as one drag or key press lasts.
  onChange: (value: number, step: object) => void
}

// Sliders that run either side of zero fill outwards from the middle, so an
// untouched one shows an empty track and an edited one shows how far it moved.
export function AdjustmentSlider({ label, value, min = -100, onChange }: AdjustmentSliderProps) {
  const step = useRef({})
  const position = (amount: number) => (amount - min) / (100 - min)
  const zero = position(0)
  const current = position(value)
  const fill = { '--from': Math.min(zero, current), '--to': Math.max(zero, current) } as CSSProperties

  return (
    <label className="adjustment">
      <span className="field-label">{label}</span>
      <output className="field-label">{min < 0 && value > 0 ? '+' : ''}{value}</output>
      <input
        type="range"
        min={min}
        max="100"
        value={value}
        style={fill}
        onPointerDown={() => { step.current = {} }}
        onKeyDown={(event) => { if (!event.repeat) step.current = {} }}
        onChange={(event) => onChange(Number(event.target.value), step.current)}
      />
    </label>
  )
}

const FURTHEST = 45

// Turns a photo by up to 45 degrees. Most horizons are off by one or two, so the
// slider goes slower near the middle. The arrow keys go a tenth at a time.
export function StraightenSlider({ value, onChange }: { value: number; onChange: (value: number, step: object) => void }) {
  const step = useRef({})
  const position = Math.sign(value) * Math.sqrt(Math.abs(value) / FURTHEST) * 100
  const fill = { '--from': Math.min(.5, .5 + position / 200), '--to': Math.max(.5, .5 + position / 200) } as CSSProperties
  const change = (degrees: number) => onChange(Math.round(clamp(degrees, -FURTHEST, FURTHEST) * 10) / 10, step.current)
  const nudges: Record<string, number> = { ArrowLeft: -.1, ArrowDown: -.1, ArrowRight: .1, ArrowUp: .1, PageDown: -1, PageUp: 1 }

  return (
    <label className="adjustment">
      <span className="field-label">Straighten</span>
      <output className="field-label">{value > 0 ? '+' : ''}{value.toFixed(1)}°</output>
      <input
        type="range"
        min={-100}
        max={100}
        step="any"
        value={position}
        aria-valuetext={`${value.toFixed(1)} degrees`}
        style={fill}
        onPointerDown={() => { step.current = {} }}
        onKeyDown={(event) => {
          if (!event.repeat) step.current = {}
          if (!(event.key in nudges)) return
          event.preventDefault()
          change(value + nudges[event.key])
        }}
        onChange={(event) => {
          const position = Number(event.target.value) / 100
          change(Math.sign(position) * position ** 2 * FURTHEST)
        }}
      />
    </label>
  )
}
