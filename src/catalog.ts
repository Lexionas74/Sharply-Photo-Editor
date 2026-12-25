import type { Adjustments } from './imageAdjustments'
import type { CameraProfileKey, Edits, Marks } from './library'

// How a photo looks, without how it is framed. `profile` is only there if it
// was taken from a RAW photo.
type StyleOnly = { adjustments: Adjustments; profile?: CameraProfileKey }
export type Preset = StyleOnly & { name: string }
export type Copied = { edits: Edits; isRaw: boolean }
export type PasteParts = { crop: boolean; rotation: boolean }

export const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

// Changes what is saved about each of the photos. Gives back the same record if
// that makes no difference, so there's nothing to undo. `stamp` adds to those
// that did change.
export function changeEach<Entry extends object, Item extends { key: string }>(record: Record<string, Entry>, photos: Item[], none: Entry, change: (current: Entry, photo: Item) => Partial<Entry>, stamp?: (photo: Item) => object): Record<string, Entry> {
  const changed: Record<string, Entry> = {}
  for (const photo of photos) {
    const current = record[photo.key] ?? none
    const next = { ...current, ...change(current, photo) }
    if (JSON.stringify(next) !== JSON.stringify(current)) changed[photo.key] = { ...next, ...stamp?.(photo) }
  }
  return Object.keys(changed).length > 0 ? { ...record, ...changed } : record
}

export function changedKeys(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  return Object.keys({ ...before, ...after }).filter((key) => before[key] !== after[key])
}

// What all of the photos have in common.
export function sharedMarks([first, ...others]: Marks[]): Marks {
  return {
    rating: others.every(({ rating }) => rating === first.rating) ? first.rating : 0,
    favorite: first.favorite && others.every(({ favorite }) => favorite),
    flagged: first.flagged && others.every(({ flagged }) => flagged),
    keywords: first.keywords.filter((keyword) => others.every(({ keywords }) => keywords.some((other) => sameText(other, keyword)))),
  }
}

export function withLook(edits: Edits, { adjustments, profile }: StyleOnly, isRaw: boolean): Edits {
  return { ...edits, adjustments, profile: isRaw && profile ? profile : edits.profile }
}

export const styleOf = ({ edits, isRaw }: Copied): StyleOnly => ({ adjustments: edits.adjustments, ...(isRaw && { profile: edits.profile }) })

export function withPasted(edits: Edits, copied: Copied, parts: PasteParts, isRaw: boolean): Edits {
  return {
    ...withLook(edits, styleOf(copied), isRaw),
    crop: parts.crop ? copied.edits.crop : edits.crop,
    rotation: parts.rotation ? copied.edits.rotation : edits.rotation,
  }
}

export function savePreset(presets: Preset[], preset: Preset): Preset[] {
  const exists = presets.some(({ name }) => sameText(name, preset.name))
  return exists ? presets.map((other) => sameText(other.name, preset.name) ? preset : other) : [...presets, preset]
}
