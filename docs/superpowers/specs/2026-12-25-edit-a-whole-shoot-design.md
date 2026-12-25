# Edit a whole shoot, and undo

Approved in conversation on 2026-12-25.

## Intent

Editing one photo at a time makes Sharply unusable for a real shoot. After
this, a look made on one photo reaches the rest in two clicks, all of them are
exported together, and any mistake can be taken back. It saves time on every
shoot, and gives people a reason to pay for Sharply.

## Goals

- Select several photos with Ctrl-click and Shift-click, in the library and in
  the filmstrip in Develop. Ctrl A selects everything that's showing.
- **Copy edits** and **Paste edits**, to every selected photo. Crop and rotation
  are left out unless ticked, each by itself.
- Save a look as a named preset, and apply it to every selected photo.
- **Export** saves every selected photo to one folder, shows progress, and lists
  any that failed. A failed photo never stops the others.
- Ctrl Z and Ctrl Shift Z (or Ctrl Y), and buttons for both. A paste across 50
  photos is one step, and so is one drag of a slider.

## Not goals

- Sliders that move several photos at once. They change the photo on show.
- Export options such as size, quality or file type.
- Library thumbnails that show the edits. They never have.
- Undo after closing Sharply.
- Sharing presets between computers.

## What users see

**Selecting.** A click selects one photo. Ctrl-click adds or removes one.
Shift-click selects everything from the current photo to the one clicked. The
photo on show stays the same, so Develop doesn't jump. Buttons that act on
several photos say how many: "Paste to 12", "Export 12".

**The library's side panel** shows what all selected photos have in common, and
a change there applies to all of them: stars, heart, flag, keywords and
collections. With one photo selected, that's exactly how it already works.

**Edits**, a section in the side panel of both views:

```
EDITS
[Copy edits]  [Paste to 12]
Also paste   [ ] Crop   [ ] Rotation

PRESETS                       + Save
[Warm wedding x] [Matte x]
```

Copy and Save take from the photo on show. A short message confirms what
happened, because thumbnails don't show edits.

**The camera profile** is part of the look. It's copied and saved from RAW
photos, and applied to RAW photos only.

**Saving a preset under a name that exists** replaces it. Deleting one asks
nothing. Both can be undone.

**Undo** covers everything done to photos: edits, ratings, flags, keywords,
collections and presets. If it changes a photo that isn't selected, Sharply
selects that photo, so the change is never out of sight. Up to 100 steps.

**Export** of one photo works as before. For several, Sharply asks for a folder
first. It never replaces a file: a second `DSC_1-sharply.jpg` becomes
`DSC_1-sharply (2).jpg`. People can keep working or press **Stop**, which
finishes the current photo. Edits made after pressing Export aren't included.

## Approaches

1. **Copy and paste, with one history for the whole catalog (chosen).** Every
   change already goes through the catalog, so keeping its earlier versions
   covers every kind of change with the same few lines.
2. **A history for each photo.** Closer to Lightroom's list, but a paste across
   50 photos would need 50 undos or extra bookkeeping to tie them together.
3. **Sliders that move the whole selection.** Quick for one shoot, but it's easy
   to change photos that aren't on show without noticing.

## Calls made while designing

- The folder window is Tauri's official one, `tauri-plugin-dialog`. It's used
  from Rust only. The page never sees or sends a path, only a file name.
- Version 2.7 of it, the last line that supports Tauri 2.11.
- This becomes version 0.5.0.
