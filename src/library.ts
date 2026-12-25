import { useCallback, useEffect, useMemo, useState } from 'react'
import { changeEach, changedKeys, packed, sameText, savePreset, sharedMarks, styleOf, unpacked, withKeysOfToday, withLook, withPasted, type Copied, type PasteParts, type Preset } from './catalog'
import { amend, record, redo, startHistory, undo } from './history'
import { initialAdjustments } from './imageAdjustments'
import { reasonOf } from './exportAll'
import type { SavedPhoto } from './photoFiles'
import type { Look } from './photoFrame'
import { isUnedited } from './renderPhoto'
import { saveSoon } from './saveSoon'
import { pick, showing, step, type HowToSelect, type Selection } from './selection'
import { remeasureRotation } from './uprightRotation'

export type Photo = SavedPhoto & {
  title: string
  fileName: string
  folder: string
  location: string
  // The address of a small copy, for everywhere but Develop.
  thumbnail: string
}

export type Marks = { rating: number; favorite: boolean; flagged: boolean; keywords: string[] }
export type CameraProfileKey = 'auto' | 'canon' | 'nikon' | 'sony' | 'fujifilm' | 'panasonic' | 'olympus' | 'pentax' | 'leica'
// `turn` is how far Sharply had turned the photo itself, in degrees clockwise,
// when `rotation` was chosen.
export type Edits = Look & { profile: CameraProfileKey; turn?: number }
export type Collection = { name: string; photoKeys: string[] }
export type Source = 'all' | 'rated' | 'favorites' | 'recent' | `collection:${string}`
export type Filter = 'all' | 'unrated' | 'flagged'
export type SortOrder = 'imported' | 'name' | 'rating'
type Catalog = { marks: Record<string, Marks>; edits: Record<string, Edits>; collections: Collection[]; presets: Preset[] }

const STORAGE_KEY = 'sharply-catalog'
const NO_MARKS: Marks = { rating: 0, favorite: false, flagged: false, keywords: [] }
const NO_EDITS: Edits = { adjustments: initialAdjustments, rotation: 0, crop: 'original', profile: 'auto' }

function loadCatalog(): Catalog {
  const empty: Catalog = { marks: {}, edits: {}, collections: [], presets: [] }
  try {
    const saved = withKeysOfToday<Catalog>({ ...empty, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') })
    return { ...saved, edits: Object.fromEntries(Object.entries(saved.edits).map(([key, edits]) => [key, unpacked(edits)])), presets: saved.presets.map(unpacked) }
  } catch {
    return empty
  }
}

// Everything is saved in one piece, so the larger the library, the longer it takes.
let onSaved = (_problem?: string) => {}
const saving = saveSoon((catalog: Catalog) => {
  try {
    localStorage.setItem(STORAGE_KEY, packed(catalog))
    onSaved()
  } catch (error) {
    onSaved(reasonOf(error))
  }
}, 300)

type Lists = Pick<Catalog, 'marks' | 'collections'>

function photosIn(source: Source, photos: Photo[], { marks, collections }: Lists): Photo[] {
  const marksOf = (photo: Photo) => marks[photo.key] ?? NO_MARKS
  if (source === 'all') return photos
  if (source === 'recent') return photos.filter(({ batch }) => batch === photos.at(-1)?.batch)
  if (source === 'rated') return photos.filter((photo) => marksOf(photo).rating > 0)
  if (source === 'favorites') return photos.filter((photo) => marksOf(photo).favorite)
  const keys = new Set(collections.find(({ name }) => source === `collection:${name}`)?.photoKeys)
  return photos.filter(({ key }) => keys.has(key))
}

// The photos in a list, for each filter and then in the order they're shown in.
function listPhotos(photos: Photo[], lists: Lists, source: Source, filter: Filter, sort: SortOrder) {
  const marksOf = (photo: Photo) => lists.marks[photo.key] ?? NO_MARKS
  const listed = photosIn(source, photos, lists)
  const filtered: Record<Filter, Photo[]> = {
    all: listed,
    unrated: listed.filter((photo) => marksOf(photo).rating === 0),
    flagged: listed.filter((photo) => marksOf(photo).flagged),
  }
  const visible = [...filtered[filter]]
  if (sort === 'name') visible.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }))
  if (sort === 'rating') visible.sort((a, b) => marksOf(b).rating - marksOf(a).rating)
  return { filtered, visible }
}

const keysOf = (photos: Photo[]) => photos.map(({ key }) => key)
const isRaw = ({ kind }: Photo) => kind === 'RAW'

export function useLibrary(photos: Photo[]) {
  const [history, setHistory] = useState(() => startHistory(loadCatalog()))
  const [source, setSource] = useState<Source>('all')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<SortOrder>('imported')
  const [picked, setPicked] = useState<Selection>({ active: '', keys: [] })
  // The photo that the list should scroll to. A new object asks for it again.
  const [reveal, setReveal] = useState<{ key: string }>()
  const [saveProblem, setSaveProblem] = useState<string>()
  const [copied, setCopied] = useState<Copied>()
  const [pasteParts, setPasteParts] = useState<PasteParts>({ crop: false, rotation: false })

  const catalog = history.present
  const { marks, edits, collections, presets } = catalog

  useEffect(() => saving.change(catalog), [catalog])
  useEffect(() => {
    onSaved = setSaveProblem
    window.addEventListener('pagehide', saving.finish)
    return () => window.removeEventListener('pagehide', saving.finish)
  }, [])

  const marksOf = (photo: Photo) => marks[photo.key] ?? NO_MARKS
  const editsOf = (key: string) => edits[key] ?? NO_EDITS
  const isEdited = (photo: Photo) => !isUnedited(editsOf(photo.key))
  const counts = useMemo(() => new Map<Source, number>(), [photos, marks, collections])
  const countIn = (from: Source) => {
    if (!counts.has(from)) counts.set(from, photosIn(from, photos, catalog).length)
    return counts.get(from)!
  }

  // Edits play no part in these two, so moving a slider doesn't go over all photos.
  const { filtered, visible } = useMemo(() => listPhotos(photos, { marks, collections }, source, filter, sort), [photos, marks, collections, source, filter, sort])
  // Marking photos can take them out of the current list (a rated photo leaves
  // "Unrated"), in which case the next one is selected.
  const { selected, selection, isSelected } = useMemo(() => {
    const { active, keys } = showing(picked, keysOf(visible))
    const all = new Set(keys)
    const isSelected = ({ key }: { key: string }) => all.has(key)
    return { selected: visible.find(({ key }) => key === active), selection: visible.filter(isSelected), isSelected }
  }, [picked, visible])

  // To be called before anything that can take photos out of the list.
  const rememberList = () => {
    if (selected) setPicked({ active: selected.key, keys: keysOf(selection), wasIn: keysOf(visible) })
  }

  const list = (next: Source, filter: Filter) => {
    setSource(next)
    setFilter(filter)
    // Its neighbours in another list don't matter in this one.
    setPicked(({ active, keys }) => ({ active, keys }))
  }
  const open = (next: Source) => list(next, 'all')

  // What gets clicked is in sight already.
  const select = useCallback((key: string, how: HowToSelect = 'only') => {
    setReveal(undefined)
    setPicked((current) => pick(showing(current, keysOf(visible)), key, keysOf(visible), how))
  }, [visible])

  const selectAll = () => setPicked((current) => ({ ...showing(current, keysOf(visible)), keys: keysOf(visible) }))

  // Goes `by` photos forward, or back if that's less than 0.
  const move = (by: number, extend = false) => {
    if (!selected) return
    const { head } = picked
    const next = step({ active: selected.key, keys: keysOf(selection), ...(head && isSelected({ key: head }) && { head }) }, keysOf(visible), by, extend)
    setPicked(next)
    setReveal({ key: next.head ?? next.active })
  }

  // Everything the user does to photos goes through here, which is what makes it
  // possible to undo. Changes with the same `step` are undone together.
  const change = (part: Partial<Catalog> | ((current: Catalog) => Partial<Catalog>), step?: object) => {
    setHistory((history) => {
      const current = history.present
      const changes = typeof part === 'function' ? part(current) : part
      const isNew = Object.entries(changes).some(([name, value]) => current[name as keyof Catalog] !== value)
      return isNew ? record(history, { ...current, ...changes }, step) : history
    })
  }

  const mark = (photos: Photo[], next: (current: Marks) => Partial<Marks>) => {
    rememberList()
    change(({ marks }) => ({ marks: changeEach(marks, photos, NO_MARKS, next) }))
  }

  // Takes a function so that quick slider moves build on each other.
  const edit = (photos: Photo[], next: (current: Edits, photo: Photo) => Partial<Edits>, step?: object) => {
    change(({ edits }) => ({ edits: changeEach(edits, photos, NO_EDITS, next, ({ turn }) => ({ turn })) }), step)
  }

  // Goes a step back or forward, and to a photo that this changed if none of
  // those are selected. Returns how many photos it changed.
  const travel = (move: typeof undo) => {
    const next = move(history).present
    if (next === catalog) return 0
    setHistory((current) => move(current))

    const changed = new Set([...changedKeys(marks, next.marks), ...changedKeys(edits, next.edits)])
    const keys = keysOf(photos.filter(({ key }) => changed.has(key)))
    const isGone = source.startsWith('collection:') && !next.collections.some(({ name }) => source === `collection:${name}`)
    if (keys.length > 0 && !selection.some(({ key }) => changed.has(key))) {
      const shown = keysOf(listPhotos(photos, next, source, filter, sort).visible).filter((key) => changed.has(key))
      if (shown.length === 0) open('all')
      const [active] = shown.length > 0 ? shown : keys
      setPicked({ active, keys })
      setReveal({ key: active })
    } else if (isGone) {
      open('all')
    }
    return keys.length
  }

  // Call when a photo is imported, with how far it was turned to be upright.
  // That isn't something to undo, so it's put right in every version.
  const matchTurn = (key: string, turn: number) => {
    setHistory((history) => amend(history, (catalog) => {
      const edits = catalog.edits[key]
      const savedAt = edits?.turn ?? 0
      if (!edits || savedAt === turn) return catalog
      return { ...catalog, edits: { ...catalog.edits, [key]: { ...edits, turn, rotation: remeasureRotation(edits.rotation, savedAt, turn) } } }
    }))
  }

  const resetEdits = (photo: Photo) => {
    const { profile, ...look } = NO_EDITS
    edit([photo], () => ({ ...look, straighten: undefined, place: undefined }))
  }

  const copyEdits = () => {
    if (selected) setCopied({ edits: editsOf(selected.key), isRaw: isRaw(selected) })
  }

  const pasteEdits = () => {
    if (copied) edit(selection, (current, photo) => withPasted(current, copied, pasteParts, isRaw(photo)))
  }

  const applyPreset = (preset: Preset) => edit(selection, (current, photo) => withLook(current, preset, isRaw(photo)))

  const isApplied = (preset: Preset) => {
    if (!selected) return false
    const edits = editsOf(selected.key)
    return JSON.stringify(withLook(edits, preset, isRaw(selected))) === JSON.stringify(edits)
  }

  const saveAsPreset = (name: string) => {
    if (selected) change(({ presets }) => ({ presets: savePreset(presets, { name, ...styleOf({ edits: editsOf(selected.key), isRaw: isRaw(selected) }) }) }))
  }

  const deletePreset = (name: string) => change(({ presets }) => ({ presets: presets.filter((preset) => preset.name !== name) }))

  const addKeywords = (photos: Photo[], text: string) => {
    mark(photos, (current) => {
      const keywords = [...current.keywords]
      for (const keyword of text.split(',').map((part) => part.trim())) {
        if (keyword && !keywords.some((existing) => sameText(existing, keyword))) keywords.push(keyword)
      }
      return { keywords }
    })
  }

  const removeKeyword = (photos: Photo[], keyword: string) => {
    mark(photos, ({ keywords }) => ({ keywords: keywords.filter((other) => !sameText(other, keyword)) }))
  }

  const createCollection = (name: string) => {
    if (collections.some((collection) => sameText(collection.name, name))) return
    change(({ collections }) => ({ collections: [...collections, { name, photoKeys: [] }] }))
  }

  const deleteCollection = (name: string) => {
    change(({ collections }) => ({ collections: collections.filter((collection) => collection.name !== name) }))
    open('all')
  }

  const areInCollection = (photos: Photo[], { photoKeys }: Collection) => photos.every(({ key }) => photoKeys.includes(key))

  // Takes the photos out if all of them are in it, and otherwise adds the rest.
  const toggleInCollection = (photos: Photo[], name: string) => {
    rememberList()
    change(({ collections }) => ({
      collections: collections.map((collection) => {
        if (collection.name !== name) return collection
        const others = collection.photoKeys.filter((key) => !photos.some((photo) => photo.key === key))
        return { name, photoKeys: areInCollection(photos, collection) ? others : [...others, ...keysOf(photos)] }
      }),
    }))
  }

  // Jumps to the first match, looking in the current list before the rest.
  const search = (text: string) => {
    const query = text.trim().toLowerCase()
    if (!query) return
    const matches = (photo: Photo) => [photo.fileName, ...marksOf(photo).keywords].some((value) => value.toLowerCase().includes(query))
    const match = visible.find(matches) ?? photos.find(matches)
    if (!match) return
    if (!visible.includes(match)) open('all')
    setPicked({ active: match.key, keys: [match.key] })
    setReveal({ key: match.key })
  }

  return {
    collections, presets,
    hasSavedWork: [collections, presets, marks, edits].some((saved) => Object.keys(saved).length > 0),
    source, filter, sort, filtered, visible,
    // The photo on show, and everything that's selected, which includes it.
    selected, selection, isSelected, reveal,
    sharedMarks: () => sharedMarks(selection.map(marksOf)),
    marksOf, editsOf, isEdited, countIn, open, setFilter: (filter: Filter) => list(source, filter), setSort, select, selectAll, move, rememberList, mark, edit, matchTurn, resetEdits,
    copied, copyEdits, pasteEdits, pasteParts, setPasteParts, applyPreset, isApplied, saveAsPreset, deletePreset,
    saveProblem,
    canUndo: history.past.length > 0, canRedo: history.future.length > 0,
    undo: () => travel(undo), redo: () => travel(redo),
    addKeywords, removeKeyword, createCollection, deleteCollection, areInCollection, toggleInCollection, search,
  }
}

export type Library = ReturnType<typeof useLibrary>
