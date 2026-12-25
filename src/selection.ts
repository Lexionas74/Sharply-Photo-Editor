// The selected photos by key, in the order they are shown in. `active` is the
// one on show in Develop and in the side panel. `head` is the photo that the
// keyboard went to last, if that made the selection longer or shorter. `wasIn`
// is the list as it was before something was done that can take photos out of it.
export type Selection = { active: string; keys: string[]; head?: string; wasIn?: string[] }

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

// Goes `by` photos forward, or back if that's less than 0. In a grid, going a
// row down from the last row but one always gets to the last. `extend` selects
// everything on the way too.
export function step(selection: Selection, visible: string[], by: number, extend: boolean): Selection {
  const { active, keys, head } = selection
  const from = extend ? head ?? (active === keys[0] ? keys[keys.length - 1] : keys[0]) : active
  const at = visible.indexOf(from)
  if (at < 0) return showing(selection, visible)

  const rows = Math.abs(by)
  const last = visible.length - 1
  let to = at + by
  if (to > last) to = Math.floor(at / rows) < Math.floor(last / rows) ? last : at
  if (to < 0) to = at
  return extend ? { ...pick(selection, visible[to], visible, 'range'), head: visible[to] } : only(visible[to])
}

// What is left of the selection in the current list. A list that isn't empty
// always has a photo selected.
export function showing({ active, keys, wasIn = [] }: Selection, visible: string[]): Selection {
  const selected = new Set(keys)
  const left = visible.filter((key) => selected.has(key))
  if (left.length === 0) {
    if (visible.length === 0) return { active: '', keys: [] }
    // The one that came after it, or else the one before.
    const isVisible = new Set(visible)
    const at = wasIn.indexOf(active)
    const neighbour = at < 0 ? undefined : wasIn.slice(at).find((key) => isVisible.has(key)) ?? wasIn.slice(0, at).reverse().find((key) => isVisible.has(key))
    return only(neighbour ?? visible[0])
  }
  return { active: left.includes(active) ? active : left[0], keys: left }
}
