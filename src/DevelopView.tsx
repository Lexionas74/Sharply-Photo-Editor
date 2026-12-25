import { useEffect, useState, type ReactNode, type MouseEvent } from 'react'
import { Check, ChevronRight, Crop as CropIcon, Download, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react'
import { AdjustmentSlider, StraightenSlider } from './AdjustmentSlider'
import { turnPlace, withShape } from './cropBox'
import { CropTool } from './CropTool'
import { EditTools, type EditActions } from './EditTools'
import { reasonOf } from './exportAll'
import { Filmstrip } from './Filmstrip'
import { initialAdjustments, type Adjustments } from './imageAdjustments'
import type { CameraProfileKey, Edits, Library, Photo } from './library'
import { pictureToEdit, readThumbnail } from './photoFiles'
import type { Crop } from './photoFrame'
import { PhotoStage } from './PhotoStage'
import { Stars } from './Stars'

type DevelopViewProps = {
  photo: Photo
  library: Library
  header: ReactNode
  messages: ReactNode
  actions: EditActions
  onRate: (stars: number) => void
  onImport?: () => void
  exportLabel: string
  onExport?: () => void
  onLibrary: () => void
}

const SHAPES: [Crop, string][] = [['original', 'Original'], ['free', 'Free'], ['square', '1:1'], ['portrait', '4:5'], ['wide', '16:9']]

export function DevelopView({ photo, library, header, messages, actions, onRate, onImport, exportLabel, onExport, onLibrary }: DevelopViewProps) {
  const [zoom, setZoom] = useState(1)
  const [showBefore, setShowBefore] = useState(false)
  // The photo whose crop is being changed. Going to another one ends that.
  const [cropping, setCropping] = useState<string>()
  const [openError, setOpenError] = useState('')
  const { visible } = library
  const edits = library.editsOf(photo.key)
  const isCropping = cropping === photo.key

  useEffect(() => {
    setShowBefore(false)
    setCropping(undefined)
  }, [photo.key])

  useEffect(() => {
    if (!isCropping) return
    const finish = ({ key, target }: KeyboardEvent) => {
      // Buttons and text boxes have their own use for Enter, and text boxes for Escape too.
      const other = target instanceof Element ? target.closest('dialog, select, button, input:not([type=range])') : null
      if ((key === 'Enter' && !other) || (key === 'Escape' && !other?.matches('dialog, input'))) setCropping(undefined)
    }
    window.addEventListener('keydown', finish)
    return () => window.removeEventListener('keydown', finish)
  }, [isCropping])

  const edit = (change: (current: Edits) => Partial<Edits>, step?: object) => library.edit([photo], change, step)

  const startCropping = () => {
    setCropping(photo.key)
    setShowBefore(false)
  }

  const open = async () => {
    setOpenError('')
    const picture = await pictureToEdit(photo, edits.profile)
    // Most likely the one that's wanted next.
    const next = visible[visible.indexOf(photo) + 1]
    if (next) void pictureToEdit(next, library.editsOf(next.key).profile).catch(() => {})
    return picture
  }

  const sliders = (items: readonly (readonly [keyof Adjustments, string])[], min?: number) => items.map(([name, label]) => (
    <AdjustmentSlider key={name} label={label} min={min} value={edits.adjustments[name]} onChange={(value, step) => edit((current) => ({ adjustments: { ...current.adjustments, [name]: value } }), step)} />
  ))

  // "Before" keeps the crop and rotation, so only the look changes. Changing the
  // crop takes the whole photo, without the vignette that belongs to the crop.
  const look = showBefore
    ? { ...edits, adjustments: initialAdjustments }
    : isCropping ? { adjustments: withoutVignette(edits.adjustments), rotation: edits.rotation, crop: 'original' as const } : edits

  return (
    <div className="shell develop" onClick={letGoOfButtons}>
      {header}
      <main className="stage">
        <div className="stage-toolbar">
          <div className="breadcrumb">
            <button onClick={onLibrary}>Library</button>
            <ChevronRight size={14} />
            <strong>{photo.title}</strong>
            <span className="count">{visible.indexOf(photo) + 1} / {visible.length}</span>
            <span className="badge">{isCropping ? 'Crop' : showBefore ? 'Before' : 'Live preview'}</span>
          </div>
          {isCropping
            ? (
              <div className="stage-tools">
                <button className="button outline small" onClick={() => edit(() => ({ crop: 'original', place: undefined, straighten: undefined }))}><RotateCcw size={16} /> Reset crop</button>
                <button className="button primary small" title="Finish the crop (Enter)" onClick={() => setCropping(undefined)}><Check size={16} /> Apply crop</button>
              </div>
            )
            : (
              <div className="stage-tools">
                <Stars rating={library.sharedMarks().rating} onRate={onRate} />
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
            )}
        </div>
        {messages}
        {openError && <div className="notice error" role="alert">{openError}</div>}
        <PhotoStage
          photo={photo}
          look={look}
          zoom={isCropping ? 1 : zoom}
          tilt={isCropping ? edits.straighten ?? 0 : undefined}
          open={open}
          openSmall={() => readThumbnail(photo)}
          onProblem={(error) => setOpenError(`Could not open ${photo.title}: ${reasonOf(error)}`)}
        >
          {isCropping && <CropTool photo={photo} framing={edits} onChange={(place, step) => edit(() => ({ place }), step)} />}
        </PhotoStage>
        <Filmstrip visible={visible} selected={photo} isSelected={library.isSelected} reveal={library.reveal} select={library.select} onImport={onImport} />
      </main>

      <aside className="panel">
        <div className="panel-head">
          <span className="field-label">Controls</span>
          <button className="button outline small" onClick={() => library.resetEdits(photo)}><RotateCcw size={16} /> Reset</button>
          <button className="button primary small" disabled={!onExport} onClick={onExport}><Download size={16} /> {exportLabel}</button>
        </div>
        <EditTools library={library} actions={actions} />
        <section>
          <h2>Tone</h2>
          {sliders([['exposure', 'Exposure'], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['whites', 'Whites'], ['blacks', 'Blacks']])}
        </section>
        <section>
          <h2>Color</h2>
          {photo.kind === 'RAW' && (
            <label className="profile">
              <span className="field-label">Camera profile</span>
              <span className="field-label" title={photo.profile}>{photo.profile.replace(' Camera Color', '')}</span>
              <select value={edits.profile} onChange={(event) => edit(() => ({ profile: event.target.value as CameraProfileKey }))}>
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
            <button className="button outline small" aria-pressed={isCropping} onClick={() => isCropping ? setCropping(undefined) : startCropping()}><CropIcon size={16} /> {isCropping ? 'Apply crop' : 'Adjust crop'}</button>
            <button className="button outline small" title="Turn the photo clockwise" onClick={() => edit(({ rotation, place }) => ({ rotation: rotation + 90, place: turnPlace(place, 1) }))}><RotateCw size={16} /> Rotate</button>
          </div>
          <div className="ratio-buttons">
            {SHAPES.map(([value, label]) => (
              <button className="button secondary small" aria-pressed={edits.crop === value} key={value} onClick={() => { edit((current) => withShape(current, value, photo)); startCropping() }}>{label}</button>
            ))}
          </div>
          <StraightenSlider value={edits.straighten ?? 0} onChange={(value, step) => { edit(() => ({ straighten: value || undefined }), step); startCropping() }} />
        </section>
        <p className="panel-note">Edits are saved with this photo in Sharply. Your original file isn't changed.</p>
      </aside>
    </div>
  )
}

const withoutVignette = (adjustments: Adjustments) => ({ ...adjustments, vignette: 0 })

// A button that was clicked with the mouse would get the next Enter, instead of
// that finishing the crop.
const letGoOfButtons = ({ detail }: MouseEvent) => {
  const button = document.activeElement
  if (detail > 0 && button instanceof HTMLButtonElement) button.blur()
}
