import { useEffect, useMemo, useState } from 'react'
import { initialAdjustments } from './imageAdjustments'
import type { Look } from './photoFrame'
import { isUnedited } from './renderPhoto'
import { saveSoon } from './saveSoon'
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
  profile?: string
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
type Catalog = { marks: Record<string, Marks>; edits: Record<string, Edits>; collections: Collection[] }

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
  const empty: Catalog = { marks: {}, edits: {}, collections: [] }
  try {
    return { ...empty, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') }
  } catch {
    return empty
  }
}

// Everything is saved in one piece, so the larger the library, the longer it takes.
const saving = saveSoon((catalog: Catalog) => localStorage.setItem(STORAGE_KEY, JSON.stringify(catalog)), 300)

const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function useLibrary(photos: Photo[]) {
  const [catalog, setCatalog] = useState(loadCatalog)
  const [source, setSource] = useState<Source>('recent')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<SortOrder>('imported')
  const [activeKey, select] = useState('')

  useEffect(() => saving.change(catalog), [catalog])
  useEffect(() => {
    window.addEventListener('pagehide', saving.finish)
    return () => window.removeEventListener('pagehide', saving.finish)
  }, [])

  const marksOf = (photo: Photo) => catalog.marks[photo.key] ?? NO_MARKS
  const editsOf = (key: string) => catalog.edits[key] ?? NO_EDITS
  const isEdited = (photo: Photo) => !isUnedited(editsOf(photo.key))
  const latestBatch = photos.at(-1)?.batch

  const photosIn = (from: Source) => {
    if (from === 'all') return photos
    if (from === 'recent') return photos.filter((photo) => photo.batch === latestBatch)
    if (from === 'rated') return photos.filter((photo) => marksOf(photo).rating > 0)
    if (from === 'favorites') return photos.filter((photo) => marksOf(photo).favorite)
    const collection = catalog.collections.find(({ name }) => from === `collection:${name}`)
    return photos.filter((photo) => collection?.photoKeys.includes(photo.key))
  }

  // Edits play no part in this, so moving a slider doesn't go over all photos.
  const { filtered, visible } = useMemo(() => {
    const sourcePhotos = photosIn(source)
    const filtered: Record<Filter, Photo[]> = {
      all: sourcePhotos,
      unrated: sourcePhotos.filter((photo) => marksOf(photo).rating === 0),
      flagged: sourcePhotos.filter((photo) => marksOf(photo).flagged),
    }
    const visible = [...filtered[filter]]
    if (sort === 'name') visible.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }))
    if (sort === 'rating') visible.sort((a, b) => marksOf(b).rating - marksOf(a).rating)
    return { filtered, visible }
  }, [photos, catalog.marks, catalog.collections, source, filter, sort])

  // Marking a photo can take it out of the current list (a rated photo leaves
  // "Unrated"), in which case the first one still showing is selected.
  const selected = visible.find((photo) => photo.key === activeKey) ?? visible.at(0)

  const open = (next: Source) => {
    setSource(next)
    setFilter('all')
  }

  const mark = (photo: Photo, change: Partial<Marks>) => {
    setCatalog((current) => ({ ...current, marks: { ...current.marks, [photo.key]: { ...NO_MARKS, ...current.marks[photo.key], ...change } } }))
  }

  // Takes a function so that quick slider moves build on each other.
  const edit = (photo: Photo, change: (current: Edits) => Partial<Edits>) => {
    setCatalog((catalog) => {
      const current = catalog.edits[photo.key] ?? NO_EDITS
      return { ...catalog, edits: { ...catalog.edits, [photo.key]: { ...current, turn: photo.turn, ...change(current) } } }
    })
  }

  // Call when a photo is imported, with how far it was turned to be upright.
  const matchTurn = (key: string, turn: number) => {
    setCatalog((catalog) => {
      const edits = catalog.edits[key]
      const savedAt = edits?.turn ?? 0
      if (!edits || savedAt === turn) return catalog
      return { ...catalog, edits: { ...catalog.edits, [key]: { ...edits, turn, rotation: remeasureRotation(edits.rotation, savedAt, turn) } } }
    })
  }

  const resetEdits = (photo: Photo) => {
    edit(photo, () => ({ adjustments: NO_EDITS.adjustments, rotation: NO_EDITS.rotation, crop: NO_EDITS.crop }))
  }

  const addKeywords = (photo: Photo, text: string) => {
    const keywords = [...marksOf(photo).keywords]
    for (const keyword of text.split(',').map((part) => part.trim())) {
      if (keyword && !keywords.some((existing) => sameText(existing, keyword))) keywords.push(keyword)
    }
    mark(photo, { keywords })
  }

  const createCollection = (name: string) => {
    if (catalog.collections.some((collection) => sameText(collection.name, name))) return
    setCatalog((current) => ({ ...current, collections: [...current.collections, { name, photoKeys: [] }] }))
  }

  const deleteCollection = (name: string) => {
    setCatalog((current) => ({ ...current, collections: current.collections.filter((collection) => collection.name !== name) }))
    open('all')
  }

  const toggleInCollection = (photo: Photo, name: string) => {
    setCatalog((current) => ({
      ...current,
      collections: current.collections.map((collection) => {
        if (collection.name !== name) return collection
        const without = collection.photoKeys.filter((key) => key !== photo.key)
        return { name, photoKeys: without.length < collection.photoKeys.length ? without : [...without, photo.key] }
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
    select(match.key)
  }

  return {
    collections: catalog.collections,
    hasSavedWork: [catalog.collections, catalog.marks, catalog.edits].some((saved) => Object.keys(saved).length > 0),
    source, filter, sort, filtered, visible, selected,
    marksOf, editsOf, isEdited, photosIn, open, setFilter, setSort, select, mark, edit, matchTurn, resetEdits, addKeywords, createCollection, deleteCollection, toggleInCollection, search,
  }
}

export type Library = ReturnType<typeof useLibrary>
