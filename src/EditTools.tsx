import { useState } from 'react'
import { ClipboardPaste, Copy, Plus, X } from 'lucide-react'
import { InlineInput } from './InlineInput'
import type { Library } from './library'

export type EditActions = { copy: () => void; paste: () => void; applyPreset: (preset: Library['presets'][number]) => void; savePreset: (name: string) => void }

// Taking the look of the photo on show, and giving one to every selected photo.
export function EditTools({ library, actions }: { library: Library; actions: EditActions }) {
  const [isNaming, setIsNaming] = useState(false)
  const { copied, pasteParts, presets, selection } = library

  return (
    <>
      <section>
        <h2>Edits</h2>
        <div className="edit-buttons">
          <button className="button secondary small" title="Copy this photo's edits (Ctrl C)" onClick={actions.copy}><Copy size={16} /> Copy edits</button>
          <button className="button secondary small" disabled={!copied} title={copied ? 'Paste the copied edits (Ctrl V)' : 'Copy the edits of a photo first'} onClick={actions.paste}><ClipboardPaste size={16} /> {selection.length > 1 ? `Paste to ${selection.length}` : 'Paste edits'}</button>
        </div>
        <div className="paste-parts">
          <span>Also paste</span>
          <label><input type="checkbox" checked={pasteParts.crop} onChange={(event) => library.setPasteParts({ ...pasteParts, crop: event.target.checked })} /> Crop</label>
          <label><input type="checkbox" checked={pasteParts.rotation} onChange={(event) => library.setPasteParts({ ...pasteParts, rotation: event.target.checked })} /> Rotation</label>
        </div>
      </section>
      <section>
        <div className="section-head"><h2>Presets</h2><button className="button ghost small" title="Save this photo's look as a preset" onClick={() => setIsNaming(true)}><Plus size={16} /> Save</button></div>
        {isNaming && <InlineInput label="Preset name, then Enter" onSubmit={(name) => { actions.savePreset(name); setIsNaming(false) }} onClose={() => setIsNaming(false)} />}
        {!isNaming && presets.length === 0 && <p className="panel-hint">Save this photo's look to use it on others.</p>}
        <div className="presets">
          {presets.map((preset) => (
            <span className="preset" key={preset.name}>
              <button className="button secondary small" aria-pressed={library.isApplied(preset)} title={preset.name} onClick={() => actions.applyPreset(preset)}>{preset.name}</button>
              <button className="button ghost small" title={`Delete ${preset.name}`} onClick={() => library.deletePreset(preset.name)}><X size={12} /></button>
            </span>
          ))}
        </div>
      </section>
    </>
  )
}
