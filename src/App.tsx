import { ChangeEvent, DragEvent, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Adjustments, initialAdjustments, isNeutral, processImage } from './imageAdjustments'
import { AdjustmentSlider } from './AdjustmentSlider'
import { Header } from './Header'
import { UpdateCard } from './UpdateCard'
import { useUpdates } from './useUpdates'
import {
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Download,
  Folder,
  Grid2X2,
  Heart,
  ImagePlus,
  List,
  Minus,
  PanelRight,
  Plus,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Star,
  Tag,
  Upload,
} from 'lucide-react'

type Photo = {
  src: string
  title: string
  location: string
  fileName: string
  kind: 'RAW' | 'JPG'
  rawBytes?: Uint8Array
  cameraMake?: string
  cameraModel?: string
  profile?: string
}

type CameraProfileKey = 'auto' | 'canon' | 'nikon' | 'sony' | 'fujifilm' | 'panasonic' | 'olympus' | 'pentax' | 'leica'
type RawDecodeResponse = { png: string; camera_make: string; camera_model: string; profile: string }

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

// Runs the real per-pixel Develop adjustments (see imageAdjustments.ts)
// against the base decoded image and returns a data URL of the result, or
// the original `src` unchanged when every slider is at its neutral value
// (skipping the canvas round-trip entirely in the common case of only a
// few sliders being touched). Recomputes are debounced to one per animation
// frame, so a fast slider drag reprocesses at most once per frame using the
// latest value rather than queuing up every intermediate one.
function useProcessedImage(src: string | undefined, adjustments: Adjustments): string | undefined {
  const [processedSrc, setProcessedSrc] = useState<string | undefined>(src)
  const imageCache = useRef(new Map<string, HTMLImageElement>())
  const frameRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!src) {
      setProcessedSrc(undefined)
      return
    }
    if (isNeutral(adjustments)) {
      setProcessedSrc(src)
      return
    }

    let cancelled = false
    if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(() => {
      void (async () => {
        let image = imageCache.current.get(src)
        if (!image) {
          image = new Image()
          image.src = src
          await new Promise<void>((resolve, reject) => {
            image!.onload = () => resolve()
            image!.onerror = () => reject(new Error('Failed to load image for processing'))
          })
          imageCache.current.set(src, image)
        }
        if (cancelled) return
        const canvas = document.createElement('canvas')
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        const context = canvas.getContext('2d')
        if (!context) return
        context.drawImage(image, 0, 0)
        const imageData = context.getImageData(0, 0, canvas.width, canvas.height)
        processImage({ data: imageData.data, width: canvas.width, height: canvas.height }, adjustments)
        context.putImageData(imageData, 0, 0)
        if (!cancelled) setProcessedSrc(canvas.toDataURL('image/png'))
      })()
    })

    return () => {
      cancelled = true
    }
  }, [src, adjustments])

  return processedSrc
}

function App() {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [activePhoto, setActivePhoto] = useState(0)
  const [view, setView] = useState<'library' | 'edit'>('library')
  const [isDragging, setIsDragging] = useState(false)
  const [adjustments, setAdjustments] = useState<Adjustments>(initialAdjustments)
  const [zoom, setZoom] = useState(1)
  const [showBefore, setShowBefore] = useState(false)
  const [rotation, setRotation] = useState(0)
  const [crop, setCrop] = useState<'original' | 'square' | 'portrait' | 'wide'>('original')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [importError, setImportError] = useState('')
  const [importStatus, setImportStatus] = useState('')
  const [cameraProfile, setCameraProfile] = useState<CameraProfileKey>('auto')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const photoUrls = useRef<string[]>([])
  const selectedPhoto = photos[activePhoto]
  const updates = useUpdates()

  useEffect(() => () => photoUrls.current.forEach((url) => URL.revokeObjectURL(url)), [])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      const key = event.key.toLowerCase()
      if (key === 'k') {
        event.preventDefault()
        searchRef.current?.focus()
      } else if (key === 'd' && photos.length) {
        event.preventDefault()
        setView('edit')
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [photos.length])

  const importFiles = async (files: File[]) => {
    setImportError('')
    const candidates = files.filter((file) => {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
      const isRaw = RAW_EXTENSIONS.includes(extension)
      return isRaw || file.type.startsWith('image/')
    })
    let importedCount = 0
    let completed = 0
    setImportStatus(candidates.length > 1 ? `Importing 0 of ${candidates.length} photos...` : '')
    for (const file of candidates) {
      const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
      const isRaw = RAW_EXTENSIONS.includes(extension)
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
          const decoded = await invoke<RawDecodeResponse>('decode_raw', { bytes: rawBytes, profile: cameraProfile })
          rawDetails = decoded
          src = URL.createObjectURL(new Blob([base64ToBytes(decoded.png)], { type: 'image/png' }))
        } else {
          src = URL.createObjectURL(file)
        }
        photoUrls.current.push(src)
        const importedPhoto: Photo = {
          src,
          title: file.name.replace(/\.[^/.]+$/, ''),
          location: isRaw ? `${rawDetails?.camera_make ?? 'Camera'} RAW import` : 'Imported photo',
          fileName: file.name,
          kind: isRaw ? 'RAW' : 'JPG',
          rawBytes,
          cameraMake: rawDetails?.camera_make,
          cameraModel: rawDetails?.camera_model,
          profile: rawDetails?.profile,
        }
        setPhotos((current) => [...current, importedPhoto])
        setActivePhoto((current) => current === 0 && importedCount === 0 ? 0 : current)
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
    setCameraProfile(nextProfile)
    if (!selectedPhoto?.rawBytes) return
    setImportError('')
    setImportStatus(`Applying ${nextProfile === 'auto' ? 'camera' : nextProfile} profile...`)
    try {
      const decoded = await invoke<RawDecodeResponse>('decode_raw', { bytes: selectedPhoto.rawBytes, profile: nextProfile })
      const src = URL.createObjectURL(new Blob([base64ToBytes(decoded.png)], { type: 'image/png' }))
      photoUrls.current.push(src)
      setPhotos((current) => current.map((photo, index) => index === activePhoto ? { ...photo, src, cameraMake: decoded.camera_make, cameraModel: decoded.camera_model, profile: decoded.profile } : photo))
      URL.revokeObjectURL(selectedPhoto.src)
      photoUrls.current = photoUrls.current.filter((url) => url !== selectedPhoto.src)
    } catch (error) {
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

  const processedSrc = useProcessedImage(selectedPhoto?.src, adjustments)

  const resetAdjustments = () => {
    setAdjustments(initialAdjustments)
    setRotation(0)
    setCrop('original')
  }

  const updateAdjustment = (name: keyof Adjustments, value: number) => {
    setAdjustments((current) => ({ ...current, [name]: value }))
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

  const exportPhoto = () => {
    if (!selectedPhoto) return
    const image = new Image()
    image.src = selectedPhoto.src
    image.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')
      if (!context) return
      // Rotation is a geometric transform, so it still happens at draw time;
      // the actual tone/color adjustments now run on real pixels afterward
      // (see imageAdjustments.ts) instead of relying on canvas's CSS-filter
      // emulation, so the exported file matches the live preview exactly.
      context.translate(canvas.width / 2, canvas.height / 2)
      context.rotate((rotation * Math.PI) / 180)
      context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2)
      if (!isNeutral(adjustments)) {
        const imageData = context.getImageData(0, 0, canvas.width, canvas.height)
        processImage({ data: imageData.data, width: canvas.width, height: canvas.height }, adjustments)
        context.putImageData(imageData, 0, 0)
      }
      const link = document.createElement('a')
      link.download = `${selectedPhoto.title}-sharply.jpg`
      link.href = canvas.toDataURL('image/jpeg', 0.92)
      link.click()
    }
  }

  const searchPhotos = (value: string) => {
    const query = value.toLowerCase()
    if (query) setActivePhoto(Math.max(0, photos.findIndex((photo) => photo.fileName.toLowerCase().includes(query))))
  }

  const openFilePicker = () => fileInputRef.current?.click()
  const photoCount = `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'}`
  const isDeveloping = view === 'edit' && selectedPhoto !== undefined

  const sliders = (items: readonly (readonly [keyof Adjustments, string])[], min?: number) => items.map(([name, label]) => (
    <AdjustmentSlider key={name} label={label} min={min} value={adjustments[name]} onChange={(value) => updateAdjustment(name, value)} />
  ))

  const header = (
    <>
      <Header view={isDeveloping ? 'edit' : 'library'} canDevelop={Boolean(selectedPhoto)} isFullscreen={isFullscreen} searchRef={searchRef} updates={updates} onNavigate={setView} onSearch={searchPhotos} onToggleFullscreen={() => void toggleFullscreen()}>
        {isDeveloping
          ? <button className="button primary small" onClick={() => setView('library')}><Check size={16} /> Done</button>
          : <button className="button primary small" disabled={Boolean(importStatus)} onClick={openFilePicker}><ImagePlus size={16} /> {importStatus ? 'Importing...' : 'Import photos'}</button>}
      </Header>
      <input ref={fileInputRef} className="file-input" type="file" accept={['image/*', ...RAW_EXTENSIONS.map((extension) => `.${extension}`)].join(',')} multiple onChange={handleFileChange} />
      <UpdateCard updates={updates} hasPhotos={photos.length > 0} />
    </>
  )

  const importMessages = (
    <>
      {importStatus && <div className="notice" role="status">{importStatus}</div>}
      {importError && <div className="notice error" role="alert">Could not import RAW file. {importError}</div>}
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
              <span className="count">{activePhoto + 1} / {photos.length}</span>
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
          {importMessages}
          <div className={`canvas crop-${crop}`}>
            <img style={{ transform: `scale(${zoom}) rotate(${rotation}deg)` }} src={(showBefore ? selectedPhoto.src : processedSrc) ?? selectedPhoto.src} alt={selectedPhoto.title} />
          </div>
          <div className="filmstrip">
            <button className="film-import" disabled={Boolean(importStatus)} onClick={openFilePicker}><Plus size={16} />Import</button>
            {photos.map((photo, index) => (
              <button className="film-thumb" aria-pressed={activePhoto === index} key={`${photo.fileName}-film-${index}`} onClick={() => { setActivePhoto(index); setShowBefore(false) }}>
                <img src={photo.src} alt={photo.title} />
              </button>
            ))}
          </div>
        </main>

        <aside className="panel">
          <div className="panel-head">
            <span className="field-label">Controls</span>
            <button className="button outline small" onClick={resetAdjustments}><RotateCcw size={16} /> Reset</button>
            <button className="button primary small" onClick={exportPhoto}><Download size={16} /> Export</button>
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
                <select value={cameraProfile} onChange={(event) => void changeCameraProfile(event.target.value as CameraProfileKey)}>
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
                <button className="button secondary small" aria-pressed={crop === value} key={value} onClick={() => setCrop(value)}>{label}</button>
              ))}
              <button className="button outline small" onClick={() => setRotation((current) => current + 90)}><RotateCw size={16} /> Rotate</button>
            </div>
          </section>
          <p className="panel-note">Edits are a preview. Your original file isn't changed.</p>
        </aside>
      </div>
    )
  }

  const dropTarget = {
    onDragOver: (event: DragEvent<HTMLElement>) => { event.preventDefault(); setIsDragging(true) },
    onDragLeave: () => setIsDragging(false),
    onDrop: handleDrop,
  }

  if (!selectedPhoto) {
    return (
      <div className="shell empty">
        {header}
        <main className="empty-library" {...dropTarget}>
          <h1>Import your photos</h1>
          {importMessages}
          <div className={`dropzone ${isDragging ? 'dragging' : ''}`}>
            <span className="dropzone-icon"><Upload size={24} /></span>
            <h2>Drop photos here</h2>
            <p>RAW or JPG files straight from your camera. They're edited on this computer and never uploaded.</p>
            <button className="button outline" disabled={Boolean(importStatus)} onClick={openFilePicker}>Choose photos</button>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="shell library">
      {header}
      <aside className="sidebar">
        <section>
          <h2>Catalog</h2>
          <button className="side-link" aria-current="true"><Folder size={16} /> All photos <span>{photos.length}</span></button>
          <button className="side-link"><Star size={16} /> Rated <span>0</span></button>
          <button className="side-link"><Heart size={16} /> Favorites <span>0</span></button>
        </section>
        <section>
          <h2>Collections</h2>
          <button className="side-link"><ImagePlus size={16} /> Recent imports <span>{photos.length}</span></button>
          <button className="side-link"><Plus size={16} /> New collection</button>
        </section>
        <div className="sidebar-footer">
          <button className="side-link"><CircleHelp size={16} /> Help center</button>
          <div className="storage">
            <span>Local storage</span><strong>{photoCount}</strong>
            <div className="storage-track"><span style={{ width: `${Math.min(photos.length * 4, 100)}%` }} /></div>
          </div>
        </div>
      </aside>

      <main className="content" {...dropTarget}>
        <div className="breadcrumb"><span>Library</span><ChevronRight size={14} /><strong>Recent imports</strong></div>
        <div className="content-head">
          <div>
            <h1>Recent imports</h1>
            <p>{photoCount}</p>
          </div>
          <div className="content-actions">
            <button className="button outline" onClick={() => window.prompt('Add a keyword to this photo')}><Tag size={16} /> Add tags</button>
            <button className="button primary" onClick={exportPhoto}><Download size={16} /> Export</button>
          </div>
        </div>
        {importMessages}
        <div className="toolbar">
          <div className="toggle-group">
            <button aria-pressed="true">All <span>{photos.length}</span></button>
            <button aria-pressed="false">Unrated <span>{photos.length}</span></button>
            <button aria-pressed="false">Flagged <span>0</span></button>
          </div>
          <span className="sort">Sort by import date <ChevronDown size={16} /></span>
          <div className="toggle-group">
            <button aria-pressed="true"><Grid2X2 size={16} /> Grid view</button>
            <button aria-pressed="false"><List size={16} /> List view</button>
          </div>
        </div>
        <div className={`photo-grid ${isDragging ? 'dragging' : ''}`}>
          {photos.map((photo, index) => (
            <button className="photo-card" aria-pressed={activePhoto === index} key={`${photo.fileName}-${index}`} onClick={() => setActivePhoto(index)}>
              <span className="photo-image"><img src={photo.src} alt="" /><span className="badge">{photo.kind}</span></span>
              <span className="photo-source">{photo.location}</span>
              <span className="photo-title">{photo.title}</span>
            </button>
          ))}
        </div>
      </main>

      <aside className="panel">
        <div className="panel-head">
          <span className="field-label">Selected photo</span>
          <button className="button ghost small square"><PanelRight size={16} /></button>
        </div>
        <img className="panel-image" src={selectedPhoto.src} alt={selectedPhoto.title} />
        <h1>{selectedPhoto.title}</h1>
        <button className="button primary wide" onClick={() => setView('edit')}><SlidersHorizontal size={16} /> Open in Develop <kbd>Ctrl D</kbd></button>
        <dl>
          <div><dt>File</dt><dd>{selectedPhoto.fileName}</dd></div>
          <div><dt>Source</dt><dd>Local import</dd></div>
          <div><dt>Format</dt><dd>{selectedPhoto.kind}</dd></div>
        </dl>
        <section>
          <div className="section-head"><h2>Keywords</h2><button className="button ghost small"><Plus size={16} /> Add</button></div>
          <div className="keywords"><span className="badge">mountains</span><span className="badge">morning</span><span className="badge">mist</span></div>
        </section>
        <section>
          <div className="section-head"><h2>Rating</h2><span className="stars">★★★★★</span></div>
        </section>
      </aside>
    </div>
  )
}

export default App
