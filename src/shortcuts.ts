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
