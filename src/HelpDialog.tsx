import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

export function HelpDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => dialogRef.current?.showModal(), [])

  return (
    <dialog className="help" ref={dialogRef} aria-labelledby="help-title" onClose={onClose} onClick={(event) => { if (event.target === dialogRef.current) dialogRef.current.close() }}>
      <div className="help-body">
        <div className="section-head">
          <h1 id="help-title">Help center</h1>
          <button className="button ghost small square" title="Close" onClick={() => dialogRef.current?.close()}><X size={16} /></button>
        </div>
        <h2>Sort your photos</h2>
        <p>Select a photo, then use the panel on the right to give it stars, a heart or a flag, add keywords, or put it in a collection. Click the same star again to clear the rating.</p>
        <h2>Find them again</h2>
        <p>Use the list on the left for rated photos, favorites and collections. The search box looks at file names and keywords.</p>
        <h2>Work on several photos</h2>
        <p>Hold Ctrl and click to select more photos, or hold Shift to select everything in between. Stars, keywords, collections, pasted edits, presets and Export then apply to all of them. The sliders only change the photo on show.</p>
        <h2>Give photos the same look</h2>
        <p>Edit one photo and press Copy edits. Select the others and press Paste. To keep a look for later, save it as a preset.</p>
        <h2>Export</h2>
        <p>One photo goes to your downloads folder. For several, you choose a folder. Files that are already there are never replaced.</p>
        <h2>What gets saved</h2>
        <p>Edits, presets, ratings, favorites, flags, keywords and collections are saved on this computer. The library itself starts empty each time you open Sharply. Import the same photos and everything you did to them comes back.</p>
        <h2>Shortcuts</h2>
        <dl>
          <div><dt>Search</dt><dd><kbd>Ctrl K</kbd></dd></div>
          <div><dt>Open in Develop</dt><dd><kbd>Ctrl D</kbd></dd></div>
          <div><dt>Select all photos</dt><dd><kbd>Ctrl A</kbd></dd></div>
          <div><dt>Copy edits</dt><dd><kbd>Ctrl C</kbd></dd></div>
          <div><dt>Paste edits</dt><dd><kbd>Ctrl V</kbd></dd></div>
          <div><dt>Undo</dt><dd><kbd>Ctrl Z</kbd></dd></div>
          <div><dt>Redo</dt><dd><kbd>Ctrl Shift Z</kbd></dd></div>
        </dl>
      </div>
    </dialog>
  )
}
