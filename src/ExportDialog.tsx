import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Download, Folder as FolderIcon, X } from 'lucide-react'
import { AdjustmentSlider } from './AdjustmentSlider'
import { background } from './background'
import { reasonOf } from './exportAll'
import { exportedSize, isEdge, LEAST_EDGE, loadOptions, MOST_EDGE, saveOptions, watermarkPlace, type Corner, type ExportOptions } from './exportOptions'
import type { Edits, Photo } from './library'
import { readThumbnail } from './photoFiles'
import { frameOf } from './photoFrame'
import { chooseExportFolder, exportFolder, type Folder } from './useExport'
import { chooseLogo, makeWatermark, type Watermark } from './watermark'

type ExportDialogProps = {
  photos: Photo[]
  // The one in the preview.
  shown: Photo
  editsOf: (key: string) => Edits
  onExport: (options: ExportOptions, folder: string) => void
  onClose: () => void
}

const CORNERS: [Corner, string][] = [['top left', 'Top left'], ['top right', 'Top right'], ['centre', 'Middle'], ['bottom left', 'Bottom left'], ['bottom right', 'Bottom right']]

export function ExportDialog({ photos, shown, editsOf, onExport, onClose }: ExportDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const [options, setOptions] = useState(loadOptions)
  const [edge, setEdge] = useState(String(options.edge))
  const [folder, setFolder] = useState<Folder | null>()
  const [mark, setMark] = useState<Watermark & { url: string }>()
  // Counts up whenever another logo was chosen.
  const [logos, setLogos] = useState(0)
  const [problem, setProblem] = useState('')

  const edits = editsOf(shown.key)
  const picture = frameOf(edits, shown.fullWidth, shown.fullHeight)
  const isEdgeRight = !options.isSmaller || isEdge(Number(edge))
  const finished = exportedSize(picture, options)
  const canExport = isEdgeRight && folder?.isThere === true
  const change = (part: Partial<ExportOptions>) => setOptions((current) => ({ ...current, ...part }))
  const fail = (error: unknown) => setProblem(reasonOf(error))

  useEffect(() => {
    dialog.current?.showModal()
    exportFolder().then(setFolder, fail)
  }, [])

  // Enter exports, or if there's no folder yet, it chooses one.
  useEffect(() => next.current?.focus(), [folder])

  // The photo with its edits.
  useEffect(() => {
    let isWanted = true
    readThumbnail(shown).then((file) => background.ask('preview', file, edits)).then((preview) => {
      if (isWanted && canvas.current) {
        canvas.current.width = preview.width
        canvas.current.height = preview.height
        canvas.current.getContext('2d')?.drawImage(preview, 0, 0)
      }
      preview.close()
    }).catch(() => {})
    return () => { isWanted = false }
  }, [shown.key])

  useEffect(() => {
    let url: string | undefined
    let isWanted = true
    makeWatermark(options).then((mark) => {
      if (!isWanted) return
      url = mark && URL.createObjectURL(mark.file)
      setMark(mark && url ? { ...mark, url } : undefined)
    }, fail)
    return () => {
      isWanted = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [options.watermark, options.text, logos])

  const choose = async () => {
    try {
      const chosen = await chooseExportFolder()
      if (chosen) setFolder(chosen)
    } catch (error) {
      fail(error)
    }
  }

  const pickLogo = async () => {
    setProblem('')
    try {
      if (await chooseLogo()) setLogos((count) => count + 1)
    } catch (error) {
      fail(error)
    }
  }

  const start = (event: FormEvent) => {
    event.preventDefault()
    if (!canExport) return
    try {
      saveOptions(options)
    } catch { /* They only have to be chosen again. */ }
    onExport(options, folder.name)
    dialog.current?.close()
  }

  const place = mark && watermarkPlace(finished, mark, options)
  const percent = (fraction: number) => `${fraction * 100}%`

  return (
    <dialog className="export-dialog" ref={dialog} aria-labelledby="export-title" onClose={onClose}>
      <form onSubmit={start}>
        <div className="section-head">
          <h1 id="export-title">{photos.length === 1 ? `Export ${shown.title}` : `Export ${photos.length} photos`}</h1>
          <button type="button" className="button ghost small square" title="Close" onClick={() => dialog.current?.close()}><X size={16} /></button>
        </div>
        <div className="export-columns">
          <div className="export-preview">
            <div className="export-picture" style={{ aspectRatio: `${picture.width} / ${picture.height}`, width: `min(100%, ${320 * picture.width / picture.height}px)` }}>
              <canvas ref={canvas} />
              {mark && place && <img src={mark.url} alt="Watermark" style={{ left: percent(place.x), top: percent(place.y), width: percent(place.width), height: percent(place.height), opacity: place.opacity }} />}
            </div>
            <p>{finished.width} × {finished.height} pixels{photos.length > 1 && `, ${shown.title}`}</p>
          </div>

          <div className="export-options">
            <section>
              <h2>Size and quality</h2>
              <div className="option-row">
                <div className="toggle-group">
                  <button type="button" aria-pressed={!options.isSmaller} onClick={() => change({ isSmaller: false })}>Full size</button>
                  <button type="button" aria-pressed={options.isSmaller} onClick={() => change({ isSmaller: true })}>Smaller</button>
                </div>
                {options.isSmaller && (
                  <label className="edge">
                    <span>Longest side</span>
                    <input className="inline-input" type="number" min={LEAST_EDGE} max={MOST_EDGE} required value={edge} onChange={(event) => {
                      setEdge(event.target.value)
                      if (isEdge(Number(event.target.value))) change({ edge: Number(event.target.value) })
                    }} /> px
                  </label>
                )}
              </div>
              <AdjustmentSlider label="Quality" min={40} value={options.quality} onChange={(quality) => change({ quality })} />
            </section>

            <section>
              <h2>Watermark</h2>
              <div className="option-row">
                <div className="toggle-group">
                  {([['none', 'None'], ['text', 'Text'], ['logo', 'Logo']] as const).map(([value, label]) => (
                    <button type="button" key={value} aria-pressed={options.watermark === value} onClick={() => change({ watermark: value })}>{label}</button>
                  ))}
                </div>
                {options.watermark === 'logo' && <button type="button" className="button outline small" onClick={() => void pickLogo()}>{mark ? 'Change logo' : 'Choose a logo'}</button>}
              </div>
              {options.watermark === 'text' && <input className="inline-input" aria-label="Watermark text" placeholder="Your name or website" maxLength={100} value={options.text} onChange={(event) => change({ text: event.target.value })} />}
              {options.watermark !== 'none' && (
                <>
                  <label className="option-row">
                    <span>Place</span>
                    <select value={options.corner} onChange={(event) => change({ corner: event.target.value as Corner })}>
                      {CORNERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <AdjustmentSlider label="Size" min={5} value={options.size} onChange={(size) => change({ size })} />
                  <AdjustmentSlider label="Opacity" min={10} value={options.opacity} onChange={(opacity) => change({ opacity })} />
                </>
              )}
            </section>

            <section>
              <h2>Details in the file</h2>
              <label className="check"><input type="checkbox" checked={options.camera} onChange={(event) => change({ camera: event.target.checked })} /> Camera, lens, settings and date</label>
              <label className="check"><input type="checkbox" disabled={!options.camera} checked={options.camera && options.location} onChange={(event) => change({ location: event.target.checked })} /> Where it was taken</label>
              <input className="inline-input" aria-label="Copyright" placeholder={`Copyright, such as © ${new Date().getFullYear()} Your Name`} maxLength={200} value={options.copyright} onChange={(event) => change({ copyright: event.target.value })} />
            </section>
          </div>
        </div>
        {problem && <div className="notice error" role="alert">{problem}</div>}
        {folder?.isThere === false && <div className="notice error" role="alert">The folder {folder.path} can't be found any more. Connect the drive that it's on, or choose another folder.</div>}
        <div className="export-actions">
          <FolderIcon size={16} />
          <span title={folder?.path}>{folder ? folder.name : 'No folder yet'}</span>
          <button type="button" className="button outline small" ref={folder?.isThere ? undefined : next} onClick={() => void choose()}>{folder ? 'Change folder' : 'Choose a folder'}</button>
          <button className="button primary" ref={folder?.isThere ? next : undefined} disabled={!canExport}><Download size={16} /> Export</button>
        </div>
      </form>
    </dialog>
  )
}
