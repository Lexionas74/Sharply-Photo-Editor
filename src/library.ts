import { useEffect, useMemo, useState } from 'react'
import { changeEach, changedKeys, sameText, savePreset, sharedMarks, styleOf, withLook, withPasted, type Copied, type PasteParts, type Preset } from './catalog'
import { amend, record, redo, startHistory, undo } from './history'
import { initialAdjustments } from './imageAdjustments'
import type { Look } from './photoFrame'
import { isUnedited } from './renderPhoto'
import { saveSoon } from './saveSoon'
import { pick, showing, type HowToSelect, type Selection } from './selection'
import { remeasureRotation } from './uprightRotation'

export type Photo = {
  key: string
  batch: number
  file: File
  // A small copy, for everywhere but Develop.
  thumbnail: string
  // The size of the picture that gets edited, in pixels.
  width: number
  height: number
  title: string
  location: string
  fileName: string
  kind: 'RAW' | 'JPG'
  cameraMake?: string
  cameraModel?: string
  // The camera profile it was developed with: its name, and what was asked for.
  profile?: string
  developedAs?: CameraProfileKey
  turn?: number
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

// The webview never sees a file's path, so a photo is recognised by its name,
// size and modified time. That is what lets its marks and edits come back when
// the same file is imported again after a restart.
export function photoKey(file: File): string {
  return `${file.name}|${file.size}|${file.lastModified}`
}

function loadCatalog(): Catalog {
  const empty: Catalog = { marks: {}, edits: {}, collections: [], presets: [] }
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') }
  } catch {
    return empty
  }
}

// Everything is saved in one piece, so the larger the library, the longer it takes.
const saving = saveSoon((catalog: Catalog) => localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog)), 300)

// The photos in a list, for each filter and then in the order they're shown in.
function listPhotos(photos: Photo[], { marks, collections }: Pick<Catalog, 'marks' | 'collections'>, source: Source, filter: Filter, sort: SortOrder) {
  const marksOf = (photo: Photo) => marks[photo.key] ?? NO_MARKS
  const isListed = (): (photo: Photo) => boolean => {
    if (source === 'all') return () => true
    if (source === 'recent') return ({ batch }) => batch === photos.at(-1)?.batch
    if (source === 'rated') return (photo) => marksOf(photo).rating > 0
    if (source === 'favorites') return (photo) => marksOf(photo).favorite
    const keys = new Set(collections.find(({ name }) => source === `collection:${name}`)?.photoKeys)
    return ({ key }) => keys.has(key)
  }
  const listed = photos.filter(isListed())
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
  const [source, setSource] = useState<Source>('recent')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<SortOrder>('imported')
  const [picked, setPicked] = useState<Selection>({ active: '', keys: [] })
  const [copied, setCopied] = useState<Copied>()
  const [pasteParts, setPasteParts] = useState<PasteParts>({ crop: false, rotation: false })

  const catalog = history.present
  const { marks, edits, collections, presets } = catalog

  useEffect(() => saving.change(catalog), [catalog])
  useEffect(() => {
    window.addEventListener('pagehide', saving.finish)
    return () => window.removeEventListener('pagehide', saving.finish)
  }, [])

  const marksOf = (photo: Photo) => marks[photo.key] ?? NO_MARKS
  const editsOf = (key: string) => edits[key] ?? NO_EDITS
  const isEdited = (photo: Photo) => !isUnedited(editsOf(photo.key))
  const photosIn = (from: Source) => listPhotos(photos, catalog, from, 'all', 'imported').visible

  // Edits play no part in these two, so moving a slider doesn't go over all photos.
  const { filtered, visible } = useMemo(() => listPhotos(photos, { marks, collections }, source, filter, sort), [photos, marks, collections, source, filter, sort])
  // Marking photos can take them out of the current list (a rated photo leaves
  // "Unrated"), in which case the first one still showing is selected.
  const { selected, selection } = useMemo(() => {
    const { active, keys } = showing(picked, keysOf(visible))
    const isSelected = new Set(keys)
    return { selected: visible.find(({ key }) => key === active), selection: visible.filter(({ key }) => isSelected.has(key)) }
  }, [picked, visible])

  const open = (next: Source) => {
    setSource(next)
    setFilter('all')
  }

  const select = (key: string, how: HowToSelect = 'only') => {
    setPicked((current) => pick(showing(current, keysOf(visible)), key, keysOf(visible), how))
  }

  const selectAll = () => setPicked((current) => ({ ...showing(current, keysOf(visible)), keys: keysOf(visible) }))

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
    edit([photo], () => ({ adjustments: NO_EDITS.adjustments, rotation: NO_EDITS.rotation, crop: NO_EDITS.crop }))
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
  }

  return {
    collections, presets,
    hasSavedWork: [collections, presets, marks, edits].some((saved) => Object.keys(saved).length > 0),
    source, filter, sort, filtered, visible,
    // The photo on show, and everything that's selected, which includes it.
    selected, selection,
    sharedMarks: () => sharedMarks(selection.map(marksOf)),
    marksOf, editsOf, isEdited, photosIn, open, setFilter, setSort, select, selectAll, mark, edit, matchTurn, resetEdits,
    copied, copyEdits, pasteEdits, pasteParts, setPasteParts, applyPreset, isApplied, saveAsPreset, deletePreset,
    canUndo: history.past.length > 0, canRedo: history.future.length > 0,
    undo: () => travel(undo), redo: () => travel(redo),
    addKeywords, removeKeyword, createCollection, deleteCollection, areInCollection, toggleInCollection, search,
  }
}

export type Library = ReturnType<typeof useLibrary>
