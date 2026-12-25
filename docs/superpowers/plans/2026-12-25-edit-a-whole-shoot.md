# Edit a Whole Shoot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Edits, marks and exports work on several photos at once, and every change can be undone.

**Architecture:** Three small modules without any imports at run time hold the rules and are tested in node: `history.ts`, `selection.ts` and `catalog.ts`. `useLibrary` keeps a history of catalogs instead of one catalog and exposes a `selection` next to `selected`. A batch export runs in `useExport.ts` on top of a tested loop, and Rust picks the folder and writes the files.

**Tech Stack:** React 19, node's built-in test runner, Tauri 2.11, tauri-plugin-dialog ~2.7.

**Spec:** `docs/superpowers/specs/2026-12-25-edit-a-whole-shoot-design.md`

## Global Constraints

- No new npm packages (`node_modules` is committed). Tauri stays on 2.11.
- Moving a slider must not re-render the filmstrip or go over all photos to draw them.
- What is stored under `sharply-catalog` stays readable by 0.4.0: only a `presets` list is added.
- Files are never replaced. The page never handles a path.
- The version lives only in `src-tauri/Cargo.toml` and becomes `0.4.1`.

## Review Focus

1. Ctrl Z while typing a keyword or search: the text is undone, not the photos (Task 3).
2. Undo after more photos were imported: a photo Sharply has since turned upright isn't turned twice (Task 1, `amend`).
3. A card pulled out halfway through an export: those photos are listed, the rest are saved (Task 4).
4. Two photos with the same name from two cards: both are saved (Task 4).
5. A rating that takes selected photos out of the "Unrated" list, then undo: they're back and selected (Task 2).

---

### Task 1: The rules

**Files:** Create `src/history.ts`, `src/selection.ts`, `src/catalog.ts` and a `.test.ts` for each.

**Produces:**
- `History<State> = { past: State[]; present: State; future: State[]; step?: object }`, `startHistory(present)`, `record(history, present, step?)`, `undo(history)`, `redo(history)`, `amend(history, change)`
- `Selection = { active: string; keys: string[] }`, `pick(selection, key, visible: string[], how: 'only' | 'toggle' | 'range')`, `showing(selection, visible: string[])`
- `changeEach(record, photos, none, change, stamp?)`, `changedKeys(before, after)`, `sharedMarks(marks: Marks[])`, `withLook(edits, look, isRaw)`, `withPasted(edits, copied, parts, isRaw)`, `savePreset(presets, preset)`

- [ ] History tests: undo and redo go back and forth; a new change drops what could be redone; the same `step` twice in a row is one step, and a new one starts after an undo; an unchanged state adds nothing; at most 100 steps; `amend` reaches past, present and future.
- [ ] Selection tests: each `how`; the active photo stays for toggle and range, in both directions; taking out the active one hands over to its neighbour; the last one can't be taken out; `showing` leaves out hidden photos and falls back to the first.
- [ ] Catalog tests: `changeEach` returns the same record when nothing changed and stamps only what did; paste leaves crop and rotation unless asked, each by itself; the profile only goes from RAW to RAW; shared marks are what all photos have; a preset replaces one with the same name in any case.
- [ ] See each fail, implement, see it pass, commit.

### Task 2: The library

**Files:** Modify `src/library.ts`, `src/App.tsx`, `src/LibraryView.tsx`, `src/AdjustmentSlider.tsx`.

**Consumes:** Task 1.

**Produces**, on what `useLibrary` returns: `selection: Photo[]`, `select(key, how?)`, `selectAll()`, `edit(photos, change, step?)`, `mark(photos, change)`, `copyEdits()`, `pasteEdits(parts)`, `copied`, `presets`, `savePreset(name)`, `applyPreset(preset)`, `deletePreset(name)`, `undo()`, `redo()`, `canUndo`, `canRedo`.

- [ ] Keep `History<Catalog>` in state and save only `present`. `matchTurn` goes through `amend`.
- [ ] `AdjustmentSlider`'s `onChange(value, step)` sends one object for each drag or key press.
- [ ] A RAW photo remembers `developedAs`. When that differs from its profile (after a choice, a paste, a preset or an undo), App develops it again, one at a time and the photo on show first.
- [ ] Types check, existing tests pass, commit.

### Task 3: Selecting, copying, presets and undo on screen

**Files:** Create `src/EditTools.tsx`, `src/shortcuts.ts`. Modify `src/App.tsx`, `src/LibraryView.tsx`, `src/Header.tsx`, `src/HelpDialog.tsx`, `src/styles.css`.

- [ ] Ctrl-click and Shift-click on cards and filmstrip, `aria-pressed` on every selected photo, counts on the buttons.
- [ ] `EditTools` in both side panels, Undo and Redo in the header, a message that goes away by itself.
- [ ] Shortcuts: Ctrl Z, Ctrl Shift Z, Ctrl Y, Ctrl C, Ctrl V, Ctrl A. None of them while typing in a text box. List them in the help center.
- [ ] Drive it in a browser with real photos; screenshot both views, light and dark. Commit.

### Task 4: Export to a folder

**Files:** Create `src/exportAll.ts`, `src/exportAll.test.ts`, `src/useExport.ts`, `src/ExportNotice.tsx`, `src-tauri/src/exports.rs`. Modify `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src/App.tsx`.

**Produces:**
- `exportAll(photos, save, { onProgress, isStopped }) -> { saved, failed: { photo, reason }[], stopped }`
- Rust, as called from the page: `choose_export_folder() -> string | null` (its name, to show), `save_export(bytes) -> string` (length of the name, the name, the JPEG), `show_export_folder()`

- [ ] Loop tests: a failure is listed and the rest go on; stopping finishes the current photo; progress counts failures too.
- [ ] Rust tests: a taken name gets ` (2)`, then ` (3)`, and the first file is unchanged; a name with a path in it stays inside the folder; no folder chosen and a folder that's gone are errors.
- [ ] See them fail, implement, see them pass, commit.

### Task 5: The real app

- [ ] Version 0.4.1, `CHANGELOG.md`, rebuild `dist/`. Commit.
- [ ] Build the .deb on Ubuntu 22.04. In the installed app: import the sample RAW files, copy, paste, undo, redo, export them all to a folder, and compare the files with a single export.
- [ ] Open a catalog saved by 0.4.0 and find everything still there.
