# Optional Updates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sharply offers new versions in a small card and installs one only when the user says so.

**Architecture:** Rust commands wrap `tauri-plugin-updater`; the web page can only call those commands. A React hook holds the update state, a tested pure module decides when to check and what to offer. GitHub workflows build a signed draft and announce it once it's published.

**Tech Stack:** Tauri 2.11, tauri-plugin-updater ~2.12, React 19, node's built-in test runner, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-24-optional-updates-design.md`

## Global Constraints

- Nothing is downloaded before **Update** is clicked. Nothing restarts without a click.
- Automatic check: on open, at most once a day, can be turned off. "Not now" lasts 7 days.
- No new npm packages (`node_modules` is committed). Tauri stays on 2.11.
- `requireSignedVersion` is on.
- The version lives only in `src-tauri/Cargo.toml` and becomes `0.1.6`.
- The signing key never enters the repository, a log, or a commit message.

## Review Focus

1. Password prompt dismissed: nothing installed, offer returns, no second prompt (Task 2).
2. Window closed while apt is installing: install completes, then the app exits (Task 2, checked in Task 5).
3. Release notes with headings, links, bold, HTML, or nothing at all: the card stays short plain text (Task 1).
4. Stored preferences missing or corrupt: defaults apply and the app still opens (Task 1).
5. Tampered or wrongly signed package: refused, nothing installed, plain error (checked in Task 5).

---

### Task 1: Update policy

**Files:** Create `src/updatePolicy.ts`, `src/updatePolicy.test.ts`. Modify `package.json` (`"test": "node --test src/"`), `tsconfig.app.json` (exclude `src/**/*.test.ts`).

**Produces:**
- `type UpdatePreferences = { automatic: boolean; lastCheck: number; snoozedUntil: number; skippedVersion: string }`
- `readPreferences(stored: string | null): UpdatePreferences`
- `shouldCheck(preferences, now: number): boolean`
- `shouldOffer(preferences, version: string): boolean`
- `snooze(preferences, now): UpdatePreferences`
- `summarizeNotes(notes: string): string[]` (at most 4 lines, bullets preferred, no markup)

- [ ] Write tests: first run checks; no check within 24 h; check after 24 h; no check when off or snoozed; a clock set back doesn't block checks forever; skipped version isn't offered but a later one is; corrupt, null and wrongly typed storage give defaults; notes cases from Review Focus 3.
- [ ] Run `npm test`, see it fail, implement, see it pass, commit.

### Task 2: Backend commands

**Files:** Create `src-tauri/src/updates.rs`. Modify `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.

**Produces** (names as called from the page):
- `check_for_update() -> { version, notes, canInstall } | null`
- `install_update(onProgress: Channel<number>) -> 'installed' | 'whenClosed' | 'cancelled'`
- `cancel_update()`, `restart_to_update()`, `open_download_page()`

- [ ] Write Rust tests: pkexec exit 0 is installed, 126 is cancelled, 127 and signals are errors; release page address for a version.
- [ ] Implement. Ubuntu: `pkexec apt-get install --yes -o DPkg::Lock::Timeout=60 <file>` with no fallback prompt. Windows: hold the verified package and install on `RunEvent::Exit`.
- [ ] `cargo test --lib` passes, and `cargo check --target x86_64-pc-windows-gnu` passes. Commit.

### Task 3: Card and header menu

**Files:** Create `src/useUpdates.ts`, `src/UpdateCard.tsx`, `src/UpdateMenu.tsx`. Modify `src/App.tsx`, `src/Header.tsx`, `src/styles.css`, rebuild `dist/`.

**Consumes:** Tasks 1 and 2.

- [ ] Build the hook, card and menu with the copy in the spec.
- [ ] Drive every state in a browser with a stubbed backend; screenshot light and dark, library and develop. Commit.

### Task 4: Publishing

**Files:** Create `.github/workflows/release.yml`, `.github/workflows/announce-update.yml`, `docs/releasing.md`.

- [ ] Release: build on `ubuntu-22.04` and `windows-latest`, sign in a separate job that alone sees `TAURI_SIGNING_PRIVATE_KEY`, create or refresh the draft. Refuse a version that's already published.
- [ ] Announce: on `published` and `edited`, write `latest.json` from the release's notes and signatures.
- [ ] Run each workflow's shell steps locally against a stubbed `gh`. Commit.

### Task 5: Real update, end to end

- [ ] In Ubuntu 22.04, build 0.1.6 and 0.1.7 with a throwaway key and a local server. Install 0.1.6, update from inside the app, reopen, see 0.1.7.
- [ ] Repeat with a dismissed prompt, a tampered package, an old package announced as new, and the window closed mid-install.
- [ ] Build the real 0.1.6 .deb and check it installs and opens.
