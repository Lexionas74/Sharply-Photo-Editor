import { initialAdjustments, type Adjustments } from './imageAdjustments.ts'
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

// Photos used to be known by the thousandth of a second that they were changed
// in, where the browser engine told. Now it's always the whole second.
const wholeSeconds = (key: string) => key.replace(/\|(-?\d+)$/, (_, time) => `|${Math.floor(Number(time) / 1000) * 1000}`)

export function withKeysOfToday<Saved extends { marks: Record<string, unknown>; edits: Record<string, unknown>; collections: { photoKeys: string[] }[] }>(saved: Saved): Saved {
  const renamed = <Entry>(record: Record<string, Entry>) => Object.fromEntries(Object.entries(record).map(([key, entry]) => [wholeSeconds(key), entry]))
  return {
    ...saved,
    marks: renamed(saved.marks),
    edits: renamed(saved.edits),
    collections: saved.collections.map((collection) => ({ ...collection, photoKeys: [...new Set(collection.photoKeys.map(wholeSeconds))] })),
  }
}

// There's only so much room to save in, and most sliders are at 0.
export const packed = (catalog: object) => JSON.stringify(catalog, (name, value) => name === 'adjustments' ? Object.fromEntries(Object.entries(value).filter(([, amount]) => amount !== 0)) : value)

export const unpacked = <Entry extends StyleOnly>(entry: Entry): Entry => ({ ...entry, adjustments: { ...initialAdjustments, ...entry.adjustments } })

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

const cropOf = ({ crop, place }: Edits) => ({ crop, place })
const rotationOf = ({ rotation, straighten }: Edits) => ({ rotation, straighten })

export function withPasted(edits: Edits, copied: Copied, parts: PasteParts, isRaw: boolean): Edits {
  return {
    ...withLook(edits, styleOf(copied), isRaw),
    ...cropOf(parts.crop ? copied.edits : edits),
    ...rotationOf(parts.rotation ? copied.edits : edits),
  }
}

export function savePreset(presets: Preset[], preset: Preset): Preset[] {
  const exists = presets.some(({ name }) => sameText(name, preset.name))
  return exists ? presets.map((other) => sameText(other.name, preset.name) ? preset : other) : [...presets, preset]
}
