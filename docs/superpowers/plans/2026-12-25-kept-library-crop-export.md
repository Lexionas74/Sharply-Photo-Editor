# Plan for 0.4.2

Spec: `docs/superpowers/specs/2026-12-25-kept-library-crop-export-design.md`

Constraints: no new npm packages, Tauri stays on 2.11, installers build on
Ubuntu 22.04, `dist/` is committed.

## 1. Drawing and developing in native code

- `src-tauri/src/develop.rs`: the developing code from `lib.rs`, in strips.
  Test: strips equal the whole for every sample photo.
- `src-tauri/src/render.rs`: `render(photo, look) -> RgbImage`. Frame, tone,
  local contrast, dehaze, sharpening, noise reduction, vignette.
  Test: fixtures written by `src/imageAdjustments.ts` match within 1 on average
  and 2 at most; a node test checks that the fixtures are up to date.
- `src-tauri/src/photo.rs`: read any photo (RAW, JPEG, PNG, TIFF, WebP),
  upright and in sRGB. Test: orientation, a wide-gamut profile, transparency.

## 2. Library

- `src-tauri/src/library.rs`: `open_library`, `choose_photos`,
  `dropped_photos`, `import_photo`, `open_photo`, `remove_photos`, thumbnails
  over `thumbnail://`.
  Tests: keys, saving and reading back, damaged file, moved file, folders,
  cache limit.
- `src/library.ts`, `src/photoFiles.ts`, `src/App.tsx`: use them.
- `src/visibleRange.ts`: which items of a list are in sight. Tested.

## 3. Sorting

- `src/shortcuts.ts`: arrows and digits. `src/selection.ts`: `step`, and the
  neighbour of a photo that left the list. Tested.

## 4. Crop

- `src/photoFrame.ts`: straighten and place. `src/cropBox.ts`: moving and
  resizing. Tested with random boxes: never outside the photo, shape kept.
- `src/CropTool.tsx`, `src/renderPhoto.ts`, `src/stage.ts`.

## 5. Export

- `src-tauri/src/exports.rs`: `export_photo`, `set_watermark`, folder.
  `src-tauri/src/details.rs`: writes camera details. Tested by reading back.
- `src/ExportDialog.tsx`, `src/exportOptions.ts`, `src/watermark.ts`.

## 6. The whole

- Browser check against a stubbed native side, then the installed app on 22.04
  and 24.04: update from 0.4.0, restart, sort, crop, export, 5,000 photos,
  2 cores and 1.5 GB of memory.
- Version 0.4.2, `CHANGELOG.md`, help, `dist/`, installer.

## Review focus

- A photo whose file is gone: still listed, and opening it says why.
- The same photo chosen twice, or from two folders.
- Closing the app during an import or right after an edit.
- A crop pasted from a landscape onto a portrait.
- A folder with other files in it, and names that aren't plain English.
