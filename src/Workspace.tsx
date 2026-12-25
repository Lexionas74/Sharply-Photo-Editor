import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Adjustments, initialAdjustments } from './imageAdjustments'
import { AdjustmentSlider } from './AdjustmentSlider'
import { background } from './background'
import { EditTools, type EditActions } from './EditTools'
import { reasonOf } from './exportAll'
import { ExportNotice } from './ExportNotice'
import { Header } from './Header'
import { UpdateCard } from './UpdateCard'
import { useUpdates } from './useUpdates'
import { LibraryView } from './LibraryView'
import { CameraProfileKey, Edits, Photo, photoKey, useLibrary } from './library'
import { developPreview, pictureToEdit } from './photoFiles'
import { PhotoStage } from './PhotoStage'
import { isUnedited } from './renderPhoto'
import { howToSelect } from './selection'
import { shortcutOf, type Shortcut } from './shortcuts'
import { Toast, type Message } from './Toast'
import { useExport } from './useExport'
import { useProfiles } from './useProfiles'
import { Check, ChevronRight, Download, ImagePlus, Minus, Plus, RotateCcw, RotateCw, Upload } from 'lucide-react'

const RAW_EXTENSIONS = ['cr1', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng']

const isRaw = (file: File) => RAW_EXTENSIONS.includes(file.name.split('.').pop()?.toLowerCase() ?? '')
const isTextBox = (target: EventTarget | null) => target instanceof HTMLInputElement && ['text', 'search'].includes(target.type)
const countOf = (photos: Photo[]) => `${photos.length} photos`

function App() {
  const [photos, setPhotos] = useState<Photo[]>([])
  const library = useLibrary(photos)
  const [view, setView] = useState<'library' | 'edit'>('library')
  const [isDragging, setIsDragging] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [showBefore, setShowBefore] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [importError, setImportError] = useState('')
  const [importStatus, setImportStatus] = useState('')
  const [importNote, setImportNote] = useState('')
  const [message, setMessage] = useState<Message>()
  const [openError, setOpenError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const photoUrls = useRef<string[]>([])
  const importedKeys = useRef(new Set<string>())
  const batch = useRef(0)
  const importing = useRef(Promise.resolve())
  const { selected: selectedPhoto, selection, visible } = library
  const edits = library.editsOf(selectedPhoto?.key ?? '')
  const canDevelop = selectedPhoto !== undefined
  const exporting = useExport()
  const updates = useUpdates()

  // Stays the same while a slider moves, or hundreds of photos would be gone
  // over at every step.
  const filmstrip = useMemo(() => visible.map((photo) => (
    <button className="film-thumb" aria-pressed={selection.includes(photo)} aria-current={photo === selectedPhoto ? 'true' : undefined} key={photo.key} onClick={(event) => { library.select(photo.key, howToSelect(event)); setShowBefore(false) }}>
      <img src={photo.thumbnail} alt={photo.title} />
    </button>
  )), [visible, selectedPhoto, selection])

  useEffect(() => () => photoUrls.current.forEach((url) => URL.revokeObjectURL(url)), [])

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

  const runShortcut: Record<Shortcut, () => void> = {
    ...actions,
    search: () => searchRef.current?.focus(),
    develop: () => { if (canDevelop) setView('edit') },
    selectAll: library.selectAll,
  }
  const latest = useRef(runShortcut)
  latest.current = runShortcut

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const shortcut = shortcutOf(event, isTextBox(event.target))
      // Photos stay as they are while something is open in front of them.
      if (!shortcut || document.querySelector('dialog[open]')) return
      event.preventDefault()
      latest.current[shortcut]()
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  const developAgain = async ({ key, file, title, thumbnail: oldThumbnail }: Photo, profile: CameraProfileKey) => {
    try {
      const { picture, ...details } = await developPreview(file, key, profile)
      const thumbnail = URL.createObjectURL((await background.ask('thumbnail', picture)).thumbnail)
      setPhotos((current) => current.map((photo) => photo.key === key ? { ...photo, ...details, developedAs: profile, thumbnail } : photo))
      URL.revokeObjectURL(oldThumbnail)
      photoUrls.current = [...photoUrls.current.filter((url) => url !== oldThumbnail), thumbnail]
    } catch (error) {
      addImportError(`Could not apply the camera profile to ${title}: ${reasonOf(error)}`)
    }
  }
  const profilesLeft = useProfiles({ photos, selected: selectedPhoto, profileOf: (key) => library.editsOf(key).profile, develop: developAgain })

  const addImportError = (problem: string) => setImportError((current) => current ? `${current} | ${problem}` : problem)

  const importFiles = async (files: File[]) => {
    setImportError('')
    const supported = files.filter((file) => isRaw(file) || file.type.startsWith('image/'))
    const candidates = supported.filter((file) => !importedKeys.current.has(photoKey(file)))
    const skipped = supported.length - candidates.length
    setImportNote(skipped ? `${skipped} ${skipped === 1 ? 'photo is' : 'photos are'} already in your library.` : '')
    const currentBatch = (batch.current += 1)
    let importedCount = 0
    let completed = 0
    const showProgress = () => setImportStatus(candidates.length > 1 ? `Importing ${completed} of ${candidates.length} photos...` : 'Importing photo...')
    if (candidates.length > 0) showProgress()
    for (const file of candidates) {
      const key = photoKey(file)
      try {
        const { profile } = library.editsOf(key)
        const raw = isRaw(file) ? await developPreview(file, key, profile) : undefined
        const { thumbnail, width, height } = await background.ask('thumbnail', raw?.picture ?? file)
        const importedPhoto: Photo = {
          key,
          batch: currentBatch,
          file,
          thumbnail: URL.createObjectURL(thumbnail),
          width,
          height,
          title: file.name.replace(/\.[^/.]+$/, ''),
          location: raw ? `${raw.cameraMake} RAW import` : 'Imported photo',
          fileName: file.name,
          kind: raw ? 'RAW' : 'JPG',
          cameraMake: raw?.cameraMake,
          cameraModel: raw?.cameraModel,
          profile: raw?.profile,
          developedAs: raw && profile,
          turn: raw?.turn,
        }
        photoUrls.current.push(importedPhoto.thumbnail)
        importedKeys.current.add(key)
        library.matchTurn(key, raw?.turn ?? 0)
        setPhotos((current) => [...current, importedPhoto])
        // Only the first one brings up the library. The rest are added while the
        // user goes on, possibly with editing.
        if (importedCount === 0) {
          library.open('recent')
          setView('library')
        }
        importedCount += 1
      } catch (error) {
        addImportError(`Could not import ${file.name}: ${reasonOf(error)}`)
      } finally {
        completed += 1
        showProgress()
      }
    }
    setImportStatus('')
  }

  // One import at a time. Photos dropped during another would slow the computer
  // down, and could be added twice.
  const queueImport = (files: File[]) => {
    importing.current = importing.current.then(() => importFiles(files))
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    queueImport(Array.from(event.target.files ?? []))
    event.target.value = ''
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setIsDragging(false)
    queueImport(Array.from(event.dataTransfer.files))
  }

  const editSelected = (change: (current: Edits) => Partial<Edits>, step?: object) => {
    if (selectedPhoto) library.edit([selectedPhoto], change, step)
  }

  const toggleFullscreen = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
      setIsFullscreen(false)
      return
    }
    await document.documentElement.requestFullscreen()
    setIsFullscreen(true)
  }

  const exportSelection = () => void exporting.start(selection, library.editsOf)
  const exportLabel = exporting.isBusy ? 'Exporting...' : selection.length > 1 ? `Export ${selection.length}` : 'Export'

  const openFilePicker = () => fileInputRef.current?.click()
  const isDeveloping = view === 'edit' && selectedPhoto !== undefined

  const sliders = (items: readonly (readonly [keyof Adjustments, string])[], min?: number) => items.map(([name, label]) => (
    <AdjustmentSlider key={name} label={label} min={min} value={edits.adjustments[name]} onChange={(value, step) => editSelected((current) => ({ adjustments: { ...current.adjustments, [name]: value } }), step)} />
  ))

  const header = (
    <>
      <Header view={isDeveloping ? 'edit' : 'library'} canDevelop={canDevelop} isFullscreen={isFullscreen} searchRef={searchRef} updates={updates} canUndo={library.canUndo} canRedo={library.canRedo} onUndo={actions.undo} onRedo={actions.redo} onNavigate={setView} onSearch={library.search} onToggleFullscreen={() => void toggleFullscreen()}>
        {isDeveloping
          ? <button className="button primary small" onClick={() => setView('library')}><Check size={16} /> Done</button>
          : <button className="button primary small" disabled={Boolean(importStatus)} onClick={openFilePicker}><ImagePlus size={16} /> {importStatus ? 'Importing...' : 'Import photos'}</button>}
      </Header>
      <input ref={fileInputRef} className="file-input" type="file" accept={['image/*', ...RAW_EXTENSIONS.map((extension) => `.${extension}`)].join(',')} multiple onChange={handleFileChange} />
      <UpdateCard updates={updates} hasPhotos={photos.length > 0} />
      <Toast message={message} onDone={() => setMessage(undefined)} />
    </>
  )

  const messages = (
    <>
      {importStatus && <div className="notice" role="status">{importStatus}</div>}
      {profilesLeft > 0 && <div className="notice" role="status">{profilesLeft > 1 ? `Applying the camera profile to ${profilesLeft} photos...` : 'Applying the camera profile...'}</div>}
      {importNote && <div className="notice" role="status">{importNote}</div>}
      {importError && <div className="notice error" role="alert">{importError}</div>}
      <ExportNotice exporting={exporting} />
    </>
  )

  if (isDeveloping) {
    return (
      <div className="shell develop">
        {header}
        <main className="stage">
          <div className="stage-toolbar">
            <div className="breadcrumb">
              <button onClick={() => setView('library')}>Library</button>
              <ChevronRight size={14} />
              <strong>{selectedPhoto.title}</strong>
              <span className="count">{visible.indexOf(selectedPhoto) + 1} / {visible.length}</span>
              <span className="badge">{showBefore ? 'Before' : 'Live preview'}</span>
            </div>
            <div className="stage-tools">
              <button className="button outline small" aria-pressed={showBefore} onClick={() => setShowBefore((current) => !current)}>Before</button>
              <div className="toggle-group">
                <button aria-pressed={zoom === 1} onClick={() => setZoom(1)}>Fit</button>
                <button aria-pressed={zoom === 1.5} onClick={() => setZoom(1.5)}>100%</button>
              </div>
              <div className="zoom">
                <button className="button ghost small square" onClick={() => setZoom((current) => Math.max(.7, current - .1))} title="Zoom out"><Minus size={16} /></button>
                <span>{Math.round(zoom * 100)}%</span>
                <button className="button ghost small square" onClick={() => setZoom((current) => Math.min(2, current + .1))} title="Zoom in"><Plus size={16} /></button>
              </div>
            </div>
          </div>
          {messages}
          {openError && <div className="notice error" role="alert">{openError}</div>}
          <PhotoStage
            photo={selectedPhoto}
            // "Before" keeps the crop and rotation, so only the look changes.
            look={showBefore ? { ...edits, adjustments: initialAdjustments } : edits}
            zoom={zoom}
            open={() => { setOpenError(''); return pictureToEdit(selectedPhoto, edits.profile) }}
            onProblem={(error) => setOpenError(`Could not open ${selectedPhoto.title}: ${reasonOf(error)}`)}
          />
          <div className="filmstrip">
            <button className="film-import" disabled={Boolean(importStatus)} onClick={openFilePicker}><Plus size={16} />Import</button>
            {filmstrip}
          </div>
        </main>

        <aside className="panel">
          <div className="panel-head">
            <span className="field-label">Controls</span>
            <button className="button outline small" onClick={() => library.resetEdits(selectedPhoto)}><RotateCcw size={16} /> Reset</button>
            <button className="button primary small" disabled={exporting.isBusy} onClick={exportSelection}><Download size={16} /> {exportLabel}</button>
          </div>
          <EditTools library={library} actions={actions} />
          <section>
            <h2>Tone</h2>
            {sliders([['exposure', 'Exposure'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['whites', 'Whites'], ['blacks', 'Blacks']])}
          </section>
          <section>
            <h2>Color</h2>
            {selectedPhoto.kind === 'RAW' && (
              <label className="profile">
                <span className="field-label">Camera profile</span>
                <span className="field-label" title={selectedPhoto.profile}>{selectedPhoto.profile?.replace(' Camera Color', '') ?? 'Embedded'}</span>
                <select value={edits.profile} disabled={Boolean(importStatus)} onChange={(event) => editSelected(() => ({ profile: event.target.value as CameraProfileKey }))}>
                  <option value="auto">Auto (camera)</option>
                  <option value="canon">Canon Camera Color</option>
                  <option value="nikon">Nikon Camera Color</option>
                  <option value="sony">Sony Camera Color</option>
                  <option value="fujifilm">Fujifilm Camera Color</option>
                  <option value="panasonic">Panasonic Camera Color</option>
                  <option value="olympus">Olympus Camera Color</option>
                  <option value="pentax">Pentax Camera Color</option>
                  <option value="leica">Leica Camera Color</option>
                </select>
              </label>
            )}
            {sliders([['temperature', 'Temperature'], ['tint', 'Tint'], ['vibrance', 'Vibrance'], ['saturation', 'Saturation']])}
          </section>
          <section>
            <h2>Presence</h2>
            {sliders([['texture', 'Texture'], ['clarity', 'Clarity'], ['dehaze', 'Dehaze']])}
          </section>
          <section>
            <h2>Detail</h2>
            {sliders([['sharpening', 'Sharpening'], ['noiseReduction', 'Noise reduction']], 0)}
          </section>
          <section>
            <h2>Effects</h2>
            {sliders([['vignette', 'Vignette']], 0)}
          </section>
          <section>
            <h2>Crop &amp; rotate</h2>
            <div className="ratio-buttons">
              {([['original', 'Original'], ['square', '1:1'], ['portrait', '4:5'], ['wide', '16:9']] as const).map(([value, label]) => (
                <button className="button secondary small" aria-pressed={edits.crop === value} key={value} onClick={() => editSelected(() => ({ crop: value }))}>{label}</button>
              ))}
              <button className="button outline small" onClick={() => editSelected((current) => ({ rotation: current.rotation + 90 }))}><RotateCw size={16} /> Rotate</button>
            </div>
          </section>
          <p className="panel-note">Edits are saved with this photo in Sharply. Your original file isn't changed.</p>
        </aside>
      </div>
    )
  }

  const dropTarget = {
    onDragOver: (event: DragEvent<HTMLElement>) => { event.preventDefault(); setIsDragging(true) },
    onDragLeave: () => setIsDragging(false),
    onDrop: handleDrop,
  }

  if (!photos.length) {
    return (
      <div className="shell empty">
        {header}
        <main className="empty-library" {...dropTarget}>
          <h1>Import your photos</h1>
          {messages}
          <div className={`dropzone ${isDragging ? 'dragging' : ''}`}>
            <span className="dropzone-icon"><Upload size={24} /></span>
            <h2>Drop photos here</h2>
            <p>RAW or JPG files straight from your camera. They're edited on this computer and never uploaded.</p>
            <button className="button outline" disabled={Boolean(importStatus)} onClick={openFilePicker}>Choose photos</button>
            {library.hasSavedWork && <p className="dropzone-note">Your saved edits, ratings, keywords and collections come back when you import the same photos.</p>}
          </div>
        </main>
      </div>
    )
  }

  return <LibraryView library={library} header={header} messages={messages} isDragging={isDragging} dropTarget={dropTarget} onDevelop={() => setView('edit')} actions={actions} isExporting={exporting.isBusy} exportLabel={exportLabel} onExport={exportSelection} />
}

export default App
