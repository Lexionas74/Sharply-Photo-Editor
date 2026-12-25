import { useEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { DevelopView } from './DevelopView'
import type { EditActions } from './EditTools'
import { ExportDialog } from './ExportDialog'
import { reasonOf } from './exportAll'
import { ExportNotice } from './ExportNotice'
import { Header } from './Header'
import { UpdateCard } from './UpdateCard'
import { useUpdates } from './useUpdates'
import { LibraryView } from './LibraryView'
import { Photo, useLibrary } from './library'
import { removePhotos } from './photoFiles'
import { isUnedited } from './renderPhoto'
import { focusOf, shortcutOf, sortingKeyOf, type Direction, type Shortcut } from './shortcuts'
import { Toast, type Message } from './Toast'
import { useExport } from './useExport'
import { useImport } from './useImport'
import { useProfiles } from './useProfiles'
import { Check, ImagePlus, Upload, X } from 'lucide-react'

const countOf = (photos: Photo[]) => `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`

export function Workspace({ saved, damaged }: { saved: Photo[]; damaged: boolean }) {
  const [photos, setPhotos] = useState(saved)
  const library = useLibrary(photos)
  const [view, setView] = useState<'library' | 'edit'>('library')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [message, setMessage] = useState<Message>()
  const [isDamaged, setIsDamaged] = useState(damaged)
  const [libraryProblem, setLibraryProblem] = useState('')
  const [isExportOpen, setIsExportOpen] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  // How many photos are next to each other in the library.
  const columns = useRef(1)
  const { selected: selectedPhoto, selection } = library
  const edits = library.editsOf(selectedPhoto?.key ?? '')
  const canDevelop = selectedPhoto !== undefined
  const isDeveloping = view === 'edit' && canDevelop
  const exporting = useExport()
  const updates = useUpdates()
  const importing = useImport({ photos, setPhotos, library, onStart: () => { library.open('recent'); setView('library') } })
  const profilesLeft = useProfiles({ photos, selected: selectedPhoto, profileOf: (key) => library.editsOf(key).profile, develop: importing.developAgain })

  const say = (text: string) => setMessage({ text })

  // Thumbnails don't show edits, so these say what they did.
  const actions: EditActions & Record<'undo' | 'redo', () => void> = {
    copy: () => {
      if (!selectedPhoto) return
      library.copyEdits()
      say(isUnedited(edits) && edits.profile === 'auto'
        ? `${selectedPhoto.title} has no edits. Pasting this clears the look of other photos.`
        : `Copied the edits of ${selectedPhoto.title}.`)
    },
    paste: () => {
      if (!selectedPhoto) return
      if (!library.copied) return say('Copy the edits of a photo first.')
      library.pasteEdits()
      say(selection.length > 1 ? `Pasted the edits to ${countOf(selection)}. Ctrl Z takes that back.` : `Pasted the edits to ${selectedPhoto.title}.`)
    },
    applyPreset: (preset) => {
      library.applyPreset(preset)
      say(selection.length > 1 ? `Applied ${preset.name} to ${countOf(selection)}. Ctrl Z takes that back.` : `Applied ${preset.name}.`)
    },
    savePreset: (name) => {
      library.saveAsPreset(name)
      say(`Saved ${name}.`)
    },
    undo: () => {
      const changed = library.undo()
      if (changed > 1) say(`Undone on ${changed} photos.`)
    },
    redo: () => {
      const changed = library.redo()
      if (changed > 1) say(`Done again on ${changed} photos.`)
    },
  }

  const rate = (rating: number) => {
    library.mark(selection, () => ({ rating }))
    // It can be hard to see which ones, if they aren't all on the screen.
    if (selection.length > 1) say(rating ? `Rated ${countOf(selection)} ${rating}. Ctrl Z takes that back.` : `Cleared the rating of ${countOf(selection)}. Ctrl Z takes that back.`)
  }

  // Returns whether there is anywhere to go that way.
  const move = (to: Direction, extend: boolean) => {
    if (isDeveloping && (to === 'up' || to === 'down')) return false
    library.move({ left: -1, right: 1, up: -columns.current, down: columns.current }[to], extend)
    return true
  }

  const remove = async () => {
    try {
      const keys = new Set(selection.map(({ key }) => key))
      await removePhotos([...keys])
      library.rememberList()
      setPhotos((current) => current.filter(({ key }) => !keys.has(key)))
      say(`Removed ${countOf(selection)} from your library. The files are still where they were.`)
    } catch (error) {
      setLibraryProblem(`The photos could not be removed: ${reasonOf(error)}`)
    }
  }

  const runShortcut: Record<Shortcut, () => void> = {
    ...actions,
    search: () => searchRef.current?.focus(),
    develop: () => { if (canDevelop) setView('edit') },
    selectAll: library.selectAll,
  }
  const latest = useRef({ runShortcut, rate, move })
  latest.current = { runShortcut, rate, move }

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      // Photos stay as they are while something is open in front of them.
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return
      const { runShortcut, rate, move } = latest.current
      const focus = focusOf(event.target)
      const shortcut = shortcutOf(event, focus === 'text')
      if (shortcut) {
        event.preventDefault()
        return runShortcut[shortcut]()
      }
      const key = sortingKeyOf(event, focus)
      if (key?.does === 'rate' && !event.repeat) rate(key.stars)
      if (key?.does === 'rate' || (key && move(key.to, key.extend))) event.preventDefault()
    }
    window.addEventListener('keydown', press)
    const problem = listen<string>('library-not-saved', ({ payload }) => setLibraryProblem(`Sharply couldn't save your library: ${payload}`))
    return () => {
      window.removeEventListener('keydown', press)
      void problem.then((stop) => stop())
    }
  }, [])

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
      setIsFullscreen(false)
      return
    }
    await document.documentElement.requestFullscreen()
    setIsFullscreen(true)
  }

  const exportLabel = exporting.isBusy ? 'Exporting...' : selection.length > 1 ? `Export ${selection.length}` : 'Export'
  const openExport = exporting.isBusy ? undefined : () => setIsExportOpen(true)
  const { progress } = importing
  const choosePhotos = progress ? undefined : importing.choose

  const header = (
    <>
      <Header view={isDeveloping ? 'edit' : 'library'} canDevelop={canDevelop} isFullscreen={isFullscreen} searchRef={searchRef} updates={updates} canUndo={library.canUndo} canRedo={library.canRedo} onUndo={actions.undo} onRedo={actions.redo} onNavigate={setView} onSearch={library.search} onToggleFullscreen={() => void toggleFullscreen()}>
        {isDeveloping
          ? <button className="button primary small" onClick={() => setView('library')}><Check size={16} /> Done</button>
          : <button className="button primary small" disabled={!choosePhotos} onClick={choosePhotos}><ImagePlus size={16} /> {progress ? 'Importing...' : 'Import photos'}</button>}
      </Header>
      <UpdateCard updates={updates} hasPhotos={photos.length > 0} />
      {isExportOpen && selectedPhoto && <ExportDialog photos={selection} shown={selectedPhoto} editsOf={library.editsOf} onExport={(options, folder) => void exporting.start(selection, library.editsOf, options, folder)} onClose={() => setIsExportOpen(false)} />}
      <Toast message={message} onDone={() => setMessage(undefined)} />
    </>
  )

  const { note, problems } = importing
  const messages = (
    <>
      {isDamaged && (
        <div className="notice closable error" role="alert">
          <p>The list of your photos was damaged, so your library starts empty. Import your photos again and their edits and ratings come back.</p>
          <button className="button ghost small square" title="Close" onClick={() => setIsDamaged(false)}><X size={16} /></button>
        </div>
      )}
      {libraryProblem && (
        <div className="notice closable error" role="alert">
          <p>{libraryProblem}</p>
          <button className="button ghost small square" title="Close" onClick={() => setLibraryProblem('')}><X size={16} /></button>
        </div>
      )}
      {library.saveProblem && <div className="notice error" role="alert">Your latest edits and ratings couldn't be saved: {library.saveProblem}</div>}
      {progress && (
        <div className="notice closable" role="status">
          <p>{progress.stopping ? 'Finishing the last one...' : progress.total > 1 ? `Importing ${Math.min(progress.done + 1, progress.total)} of ${progress.total} photos...` : 'Importing photo...'}</p>
          {progress.total > 1 && (
            <>
              <progress value={progress.done} max={progress.total} aria-label="Import progress" />
              <button className="button outline small" disabled={progress.stopping} onClick={importing.stop}>Stop</button>
            </>
          )}
        </div>
      )}
      {profilesLeft > 0 && <div className="notice" role="status">{profilesLeft > 1 ? `Applying the camera profile to ${profilesLeft} photos...` : 'Applying the camera profile...'}</div>}
      {(note || problems.length > 0) && (
        <div className={`notice closable ${problems.length > 0 ? 'error' : ''}`} role={problems.length > 0 ? 'alert' : 'status'}>
          <p>{[note, problems.length === 1 ? problems[0] : problems.length > 1 && `${problems.length} things went wrong:`].filter(Boolean).join(' ')}</p>
          <button className="button ghost small square" title="Close" onClick={importing.dismiss}><X size={16} /></button>
          {problems.length > 1 && <ul>{problems.map((problem, index) => <li key={index}>{problem}</li>)}</ul>}
        </div>
      )}
      <ExportNotice exporting={exporting} />
    </>
  )

  if (isDeveloping) {
    return <DevelopView photo={selectedPhoto} library={library} header={header} messages={messages} actions={actions} onRate={rate} onImport={choosePhotos} exportLabel={exportLabel} onExport={openExport} onLibrary={() => setView('library')} />
  }

  if (!photos.length) {
    return (
      <div className="shell empty">
        {header}
        <main className="empty-library">
          <h1>Import your photos</h1>
          {messages}
          <div className={`dropzone ${importing.isDragging ? 'dragging' : ''}`}>
            <span className="dropzone-icon"><Upload size={24} /></span>
            <h2>Drop photos or folders here</h2>
            <p>RAW or JPG files straight from your camera. They stay where they are, are edited on this computer and never uploaded.</p>
            <button className="button outline" disabled={!choosePhotos} onClick={choosePhotos}>Choose photos</button>
            {library.hasSavedWork && <p className="dropzone-note">Your saved edits, ratings, keywords and collections come back when you import the same photos.</p>}
          </div>
        </main>
      </div>
    )
  }

  return <LibraryView library={library} header={header} messages={messages} isDragging={importing.isDragging} columns={columns} onDevelop={() => setView('edit')} actions={actions} exportLabel={exportLabel} onExport={openExport} onRemove={() => void remove()} />
}
