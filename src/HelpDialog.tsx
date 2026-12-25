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
        <p>Go through your photos with the arrow keys and press a number from 1 to 5 to give one stars, or 0 to clear them. This works in Develop too. The panel on the right has hearts, flags, keywords and collections.</p>
        <h2>Find them again</h2>
        <p>Use the list on the left for rated photos, favorites and collections. The search box looks at file names and keywords.</p>
        <h2>Work on several photos</h2>
        <p>Hold Ctrl and click to select more photos, or hold Shift to select everything in between. Stars, keywords, collections, pasted edits, presets and Export then apply to all of them. The sliders only change the photo on show.</p>
        <h2>Give photos the same look</h2>
        <p>Edit one photo and press Copy edits. Select the others and press Paste. To keep a look for later, save it as a preset.</p>
        <h2>Crop and straighten</h2>
        <p>Press Adjust crop in Develop. Drag the box to move it, and its corners or sides to make it larger or smaller. Free lets you choose any shape. The Straighten slider levels a horizon. Press Enter when you're done, and Adjust crop again to change it later.</p>
        <h2>Export</h2>
        <p>Choose the size, the quality, a watermark and which details go into the file. Sharply remembers all of it for the next time. Files that are already in the folder are never replaced.</p>
        <h2>What gets saved</h2>
        <p>Your library and everything you do to your photos is saved on this computer. The photos themselves stay where they are and never change. If you move them, or remove them from the library, import them again and your edits and ratings come back.</p>
        <h2>Shortcuts</h2>
        <dl>
          <div><dt>Next or previous photo</dt><dd><kbd>Arrow keys</kbd></dd></div>
          <div><dt>Rate a photo</dt><dd><kbd>1</kbd> to <kbd>5</kbd></dd></div>
          <div><dt>Clear the rating</dt><dd><kbd>0</kbd></dd></div>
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
