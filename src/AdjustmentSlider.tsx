import type { CSSProperties } from 'react'

type AdjustmentSliderProps = {
  label: string
  value: number
  min?: number
  onChange: (value: number) => void
}

// Sliders that run either side of zero fill outwards from the middle, so an
// untouched one shows an empty track and an edited one shows how far it moved.
export function AdjustmentSlider({ label, value, min = -100, onChange }: AdjustmentSliderProps) {
  const position = (amount: number) => (amount - min) / (100 - min)
  const zero = position(0)
  const current = position(value)
  const fill = { '--from': Math.min(zero, current), '--to': Math.max(zero, current) } as CSSProperties

  return (
    <label className="adjustment">
      <span className="field-label">{label}</span>
      <output className="field-label">{min < 0 && value > 0 ? '+' : ''}{value}</output>
      <input type="range" min={min} max="100" value={value} style={fill} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  )
}
