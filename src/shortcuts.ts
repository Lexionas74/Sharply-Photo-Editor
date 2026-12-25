export type Shortcut = 'search' | 'develop' | 'selectAll' | 'copy' | 'paste' | 'undo' | 'redo'

const EDITING_KEYS: Record<string, Shortcut> = { a: 'selectAll', c: 'copy', v: 'paste', z: 'undo', y: 'redo' }

// While someone types in a text box, the keys that edit text go to that text.
export function shortcutOf({ key, ctrlKey, metaKey, shiftKey, altKey }: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>, isTyping: boolean): Shortcut | undefined {
  // Ctrl and Alt together is how some keyboards type characters like @.
  if (!(ctrlKey || metaKey) || altKey) return undefined
  const letter = key.toLowerCase()
  if (shiftKey) return letter === 'z' && !isTyping ? 'redo' : undefined
  if (letter === 'k') return 'search'
  if (letter === 'd') return 'develop'
  return isTyping ? undefined : EDITING_KEYS[letter]
}

export type Direction = 'left' | 'right' | 'up' | 'down'
export type SortingKey = { does: 'move'; to: Direction; extend: boolean } | { does: 'rate'; stars: number }

const ARROWS: Record<string, Direction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }

// The keys for going through photos and rating them. `focus` is what has the
// keyboard, if that needs keys of its own.
export function sortingKeyOf({ key, code, ctrlKey, metaKey, shiftKey, altKey }: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>, focus?: 'text' | 'slider'): SortingKey | undefined {
  if (ctrlKey || metaKey || altKey || focus === 'text') return undefined
  const to = ARROWS[key]
  if (to) return focus === 'slider' ? undefined : { does: 'move', to, extend: shiftKey }
  // On French keyboards, for one, the number keys only type numbers with Shift.
  const stars = /^[0-5]$/.exec(key)?.[0] ?? (shiftKey ? undefined : /^Digit([0-5])$/.exec(code)?.[1])
  return stars === undefined ? undefined : { does: 'rate', stars: Number(stars) }
}

export function focusOf(target: EventTarget | null): 'text' | 'slider' | undefined {
  if (target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return 'text'
  if (!(target instanceof HTMLInputElement) || target.type === 'checkbox') return undefined
  return target.type === 'range' ? 'slider' : 'text'
}
