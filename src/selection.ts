// The selected photos by key, in the order they are shown in. `active` is the
// one on show in Develop and in the side panel.
export type Selection = { active: string; keys: string[] }

// A click, a Ctrl-click and a Shift-click.
export type HowToSelect = 'only' | 'toggle' | 'range'

export const howToSelect = ({ ctrlKey, metaKey, shiftKey }: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): HowToSelect =>
  shiftKey ? 'range' : ctrlKey || metaKey ? 'toggle' : 'only'

const only = (key: string): Selection => ({ active: key, keys: [key] })

export function pick({ active, keys }: Selection, key: string, visible: string[], how: HowToSelect): Selection {
  if (how === 'range') {
    const [from, to] = [visible.indexOf(active), visible.indexOf(key)].sort((a, b) => a - b)
    return from < 0 ? only(key) : { active, keys: visible.slice(from, to + 1) }
  }
  if (how === 'only') return only(key)
  if (!keys.includes(key)) return { active, keys: visible.filter((other) => other === key || keys.includes(other)) }

  const left = keys.filter((other) => other !== key)
  if (left.length === 0) return only(key)
  return { active: key === active ? left[Math.min(keys.indexOf(key), left.length - 1)] : active, keys: left }
}

// What is left of the selection in the current list. A list that isn't empty
// always has a photo selected.
export function showing({ active, keys }: Selection, visible: string[]): Selection {
  const selected = new Set(keys)
  const left = visible.filter((key) => selected.has(key))
  if (left.length === 0) return visible.length > 0 ? only(visible[0]) : { active: '', keys: [] }
  return { active: left.includes(active) ? active : left[0], keys: left }
}
