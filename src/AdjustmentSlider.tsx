import { useRef, type CSSProperties } from 'react'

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
