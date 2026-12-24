import { ChangeEvent, DragEvent, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Adjustments, initialAdjustments } from './imageAdjustments'
import { AdjustmentSlider } from './AdjustmentSlider'
import { Header } from './Header'
import { UpdateCard } from './UpdateCard'
import { useUpdates } from './useUpdates'
import { LibraryView } from './LibraryView'
import { isUnedited, loadImage, Look, renderPhoto } from './renderPhoto'
import { CameraProfileKey, Edits, Photo, photoKey, useLibrary } from './library'
import { Check, ChevronRight, Download, ImagePlus, Minus, Plus, RotateCcw, RotateCw, Upload } from 'lucide-react'

type RawDecodeResponse = { png: string; camera_make: string; camera_model: string; profile: string; turn: number }

const RAW_EXTENSIONS = ['cr1', 'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng']

// Decodes the base64 PNG the Rust side now returns. Base64 (a single
// string) is far cheaper to send over Tauri's IPC bridge than the previous
// `Vec<u8>`, which serialized as a JSON array with one element per byte.
function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

// RAW photos are shown at preview size, so exporting one develops the file
// again with every pixel the camera recorded.
async function loadFullSize(rawBytes: Uint8Array, profile: CameraProfileKey): Promise<HTMLImageElement> {
  const png = await invoke<ArrayBuffer>('decode_raw_full_size', rawBytes, { headers: { profile } })
  const src = URL.createObjectURL(new Blob([new Uint8Array(png)], { type: 'image/png' }))
  try {
    return await loadImage(src)
  } finally {
    URL.revokeObjectURL(src)
  }
}

// Renders the photo with its edits (see renderPhoto.ts) and returns a data URL
// of the result, or the original `src` when there is nothing to render.
// Recomputes are debounced to one per animation frame, so a fast slider drag
// reprocesses at most once per frame using the latest value rather than queuing
// up every intermediate one. Until a photo's own result is ready its unedited
// image is returned, never the last photo's.
function useRenderedPhoto(src: string | undefined, { adjustments, rotation, crop }: Look): string | undefined {
  const [rendered, setRendered] = useState<{ from: string; result: string }>()
  const imageCache = useRef(new Map<string, HTMLImageElement>())
  const frameRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    const look = { adjustments, rotation, crop }
    if (!src || isUnedited(look)) {
      setRendered(undefined)
      return
    }

    let cancelled = false
    if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(() => {
      void (async () => {
        const image = imageCache.current.get(src) ?? await loadImage(src)
        imageCache.current.set(src, image)
        if (cancelled) return
        setRendered({ from: src, result: renderPhoto(image, look).toDataURL('image/png') })
      })()
    })

    return () => {
      cancelled = true
    }
  }, [src, adjustments, rotation, crop])

  return rendered && rendered.from === src ? rendered.result : src
}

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
  const [isExporting, setIsExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const photoUrls = useRef<string[]>([])
  const importedKeys = useRef(new Set<string>())
  const batch = useRef(0)
  const { selected: selectedPhoto, visible } = library
  const edits = library.editsOf(selectedPhoto?.key ?? '')
  const canDevelop = selectedPhoto !== undefined
  const updates = useUpdates()

  useEffect(() => () => photoUrls.current.forEach((url) => URL.revokeObjectURL(url)), [])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      const key = event.key.toLowerCase()
      if (key === 'k') {
        event.preventDefault()
        searchRef.current?.focus()
      } else if (key === 'd' && canDevelop) {
        event.preventDefault()
        setView('edit')
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [canDevelop])

  const importFiles = async (files: File[]) => {
    setImportError('')
    const supported = files.filter((file) => {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
      const isRaw = RAW_EXTENSIONS.includes(extension)
      return isRaw || file.type.startsWith('image/')
    })
    const candidates = supported.filter((file) => !importedKeys.current.has(photoKey(file)))
    const skipped = supported.length - candidates.length
    setImportNote(skipped ? `${skipped} ${skipped === 1 ? 'photo is' : 'photos are'} already in your library.` : '')
    const currentBatch = (batch.current += 1)
    let importedCount = 0
    let completed = 0
    setImportStatus(candidates.length > 1 ? `Importing 0 of ${candidates.length} photos...` : '')
    for (const file of candidates) {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
      const isRaw = RAW_EXTENSIONS.includes(extension)
      const key = photoKey(file)
      try {
        let src: string
        let rawBytes: Uint8Array | undefined
        let rawDetails: Omit<RawDecodeResponse, 'png'> | undefined
        if (isRaw) {
          rawBytes = new Uint8Array(await file.arrayBuffer())
          // Pass the Uint8Array itself (not Array.from(rawBytes)) so Tauri
          // sends it over the fast binary IPC path instead of JSON-encoding
          // every byte as a separate array element — that conversion was
          // the main cause of the import lag on larger RAW files.
          const decoded = await invoke<RawDecodeResponse>('decode_raw', { bytes: rawBytes, profile: library.editsOf(key).profile })
          rawDetails = decoded
          src = URL.createObjectURL(new Blob([base64ToBytes(decoded.png)], { type: 'image/png' }))
        } else {
          src = URL.createObjectURL(file)
        }
        photoUrls.current.push(src)
        const importedPhoto: Photo = {
          key,
          batch: currentBatch,
          src,
          title: file.name.replace(/\.[^/.]+$/, ''),
          location: isRaw ? `${rawDetails?.camera_make ?? 'Camera'} RAW import` : 'Imported photo',
          fileName: file.name,
          kind: isRaw ? 'RAW' : 'JPG',
          rawBytes,
          cameraMake: rawDetails?.camera_make,
          cameraModel: rawDetails?.camera_model,
          profile: rawDetails?.profile,
          turn: rawDetails?.turn,
        }
        importedKeys.current.add(key)
        library.matchTurn(key, rawDetails?.turn ?? 0)
        setPhotos((current) => [...current, importedPhoto])
        if (importedCount === 0) library.open('recent')
        importedCount += 1
      } catch (error) {
        setImportError((current) => current ? `${current} | ${file.name}: ${String(error)}` : `${file.name}: ${String(error)}`)
      } finally {
        completed += 1
        if (candidates.length > 1) setImportStatus(`Importing ${completed} of ${candidates.length} photos...`)
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
      }
    }
    setImportStatus('')
    if (importedCount === 0) return
    setView('library')
  }

  const changeCameraProfile = async (nextProfile: CameraProfileKey) => {
    if (!selectedPhoto?.rawBytes) return
    library.edit(selectedPhoto, () => ({ profile: nextProfile }))
    setImportError('')
    setImportStatus(`Applying ${nextProfile === 'auto' ? 'camera' : nextProfile} profile...`)
    try {
      const decoded = await invoke<RawDecodeResponse>('decode_raw', { bytes: selectedPhoto.rawBytes, profile: nextProfile })
      const src = URL.createObjectURL(new Blob([base64ToBytes(decoded.png)], { type: 'image/png' }))
      photoUrls.current.push(src)
      setPhotos((current) => current.map((photo) => photo.key === selectedPhoto.key ? { ...photo, src, cameraMake: decoded.camera_make, cameraModel: decoded.camera_model, profile: decoded.profile } : photo))
      URL.revokeObjectURL(selectedPhoto.src)
      photoUrls.current = photoUrls.current.filter((url) => url !== selectedPhoto.src)
    } catch (error) {
      library.edit(selectedPhoto, () => ({ profile: edits.profile }))
      setImportError(`Could not apply camera profile: ${String(error)}`)
    } finally {
      setImportStatus('')
    }
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    void importFiles(Array.from(event.target.files ?? []))
    event.target.value = ''
  }

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    setIsDragging(false)
    void importFiles(Array.from(event.dataTransfer.files))
  }

  // "Before" keeps the crop and rotation, so only the look changes.
  const renderedSrc = useRenderedPhoto(selectedPhoto?.src, showBefore ? { ...edits, adjustments: initialAdjustments } : edits)

  const editSelected = (change: (current: Edits) => Partial<Edits>) => {
    if (selectedPhoto) library.edit(selectedPhoto, change)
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

  const exportPhoto = async () => {
    if (!selectedPhoto) return
    const { title, src, rawBytes } = selectedPhoto
    setExportError('')
    setIsExporting(true)
    try {
      const preview = await loadImage(src)
      const image = rawBytes ? await loadFullSize(rawBytes, edits.profile) : preview
      const canvas = renderPhoto(image, edits, image.naturalWidth / preview.naturalWidth)
      const link = document.createElement('a')
      link.download = `${title}-sharply.jpg`
      link.href = canvas.toDataURL('image/jpeg', 0.92)
      link.click()
    } catch (error) {
      setExportError(`${title}: ${String(error)}`)
    } finally {
      setIsExporting(false)
    }
  }

  const openFilePicker = () => fileInputRef.current?.click()
  const isDeveloping = view === 'edit' && selectedPhoto !== undefined

  const sliders = (items: readonly (readonly [keyof Adjustments, string])[], min?: number) => items.map(([name, label]) => (
    <AdjustmentSlider key={name} label={label} min={min} value={edits.adjustments[name]} onChange={(value) => editSelected((current) => ({ adjustments: { ...current.adjustments, [name]: value } }))} />
  ))

  const header = (
    <>
      <Header view={isDeveloping ? 'edit' : 'library'} canDevelop={canDevelop} isFullscreen={isFullscreen} searchRef={searchRef} updates={updates} onNavigate={setView} onSearch={library.search} onToggleFullscreen={() => void toggleFullscreen()}>
        {isDeveloping
          ? <button className="button primary small" onClick={() => setView('library')}><Check size={16} /> Done</button>
          : <button className="button primary small" disabled={Boolean(importStatus)} onClick={openFilePicker}><ImagePlus size={16} /> {importStatus ? 'Importing...' : 'Import photos'}</button>}
      </Header>
      <input ref={fileInputRef} className="file-input" type="file" accept={['image/*', ...RAW_EXTENSIONS.map((extension) => `.${extension}`)].join(',')} multiple onChange={handleFileChange} />
      <UpdateCard updates={updates} hasPhotos={photos.length > 0} />
    </>
  )

  const messages = (
    <>
      {importStatus && <div className="notice" role="status">{importStatus}</div>}
      {importNote && <div className="notice" role="status">{importNote}</div>}
      {importError && <div className="notice error" role="alert">Could not import RAW file. {importError}</div>}
      {exportError && <div className="notice error" role="alert">Could not export photo. {exportError}</div>}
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
          <div className="canvas">
            <img style={{ transform: `scale(${zoom})` }} src={renderedSrc} alt={selectedPhoto.title} />
          </div>
          <div className="filmstrip">
            <button className="film-import" disabled={Boolean(importStatus)} onClick={openFilePicker}><Plus size={16} />Import</button>
            {visible.map((photo) => (
              <button className="film-thumb" aria-pressed={photo === selectedPhoto} key={photo.key} onClick={() => { library.select(photo.key); setShowBefore(false) }}>
                <img src={photo.src} alt={photo.title} />
              </button>
            ))}
          </div>
        </main>

        <aside className="panel">
          <div className="panel-head">
            <span className="field-label">Controls</span>
            <button className="button outline small" onClick={() => library.resetEdits(selectedPhoto)}><RotateCcw size={16} /> Reset</button>
            <button className="button primary small" disabled={isExporting} onClick={() => void exportPhoto()}><Download size={16} /> {isExporting ? 'Exporting...' : 'Export'}</button>
          </div>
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
                <select value={edits.profile} onChange={(event) => void changeCameraProfile(event.target.value as CameraProfileKey)}>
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

  return <LibraryView library={library} header={header} messages={messages} isDragging={isDragging} dropTarget={dropTarget} onDevelop={() => setView('edit')} isExporting={isExporting} onExport={() => void exportPhoto()} />
}

export default App
