# Optional updates

Approved in conversation on 2026-12-24. Changed the same day at the maintainer's
request: new versions publish automatically when they're merged into `main`,
instead of waiting as a draft.

## Intent

Sharply notices when a new version has been published and offers it. Saying no
is always possible and always easy. The project is public, and nobody should
end up with something on their computer that they didn't choose.

## Goals

- Check by itself when the app opens, at most once a day, with a switch to turn
  that off.
- Offer an update in a small corner card: the new version, the installed
  version, and what changed.
- Download nothing until the user clicks **Update**.
- Never force a restart. The new version is there the next time Sharply opens.
- Install only packages signed with the project's own key.
- Publish a new version by itself once it's merged into `main`, and nothing
  else that's merged there.

## Not goals

- macOS packages (installing without warnings needs a paid Apple account).
- AppImage, rpm or Flatpak packages.
- Saving imported photos and edits between sessions.
- Silent or mandatory updates of any kind.

## What users see

The card, bottom right:

- **Update** downloads the package, checks it, and installs it.
- **Not now** hides the card for a week.
- **Skip this version** hides it until a newer version is published.
- **See everything that changed** opens the release page on GitHub.

After **Update**:

- **Ubuntu:** the system asks for the user's password, then the package installs
  while Sharply stays open. Dismissing the password prompt counts as a no:
  nothing is installed and the offer comes back.
- **Windows:** the package is downloaded and held. It installs when the user
  closes Sharply. Until then the card has **Cancel update**.
- Both then say "You'll have it next time you open Sharply", with
  **Restart Sharply now** as a shortcut. With photos open, the shortcut first
  warns that imported photos and unexported edits will be lost.

An Updates button in the header shows the installed version, **Check now**, and
the automatic checks switch. **Check now** ignores "Not now" and "Skip".

Automatic checks that fail stay silent. A failed **Check now** says so.

Copies that weren't installed from our .deb or Windows installer (built from
source, for example) are told about new versions, but the button opens the
download page instead of installing anything.

## Approaches

1. **Tauri's official updater, driven from our own Rust commands (chosen).**
   It handles the check, the signature and the Windows installer. We decide when
   anything happens.
2. **Tauri's updater called straight from the web page.** Less code, but the
   page would hold permission to install packages, and on Ubuntu the plugin
   answers a dismissed password prompt by asking again in two other ways. That
   breaks "no means no".
3. **Only link to the download page.** The least code, but every update stays a
   manual install, which is what this is meant to replace.

## How it's built

- **Checks** read `latest.json` from the newest published GitHub release. The
  request carries no photos, account or device details.
- **Signatures** must match the public key in the app and name the version they
  were made for, so an old package can't be passed off as a new one.
- **Ubuntu install** goes through `pkexec apt-get install`, so a new version can
  bring new dependencies. Closing the window during an install hides it and
  exits when the install is done, so the package is never left half installed.
- **Windows install** runs as the app exits.
- **Preferences** live in local storage next to the theme.
- **Version number** has one home, `src-tauri/Cargo.toml`. The first
  release is 0.3.0.
- **Tauri stays on 2.11.** Updater plugin 2.12 is the last line that supports it.

## Publishing

1. A change raises the version in `src-tauri/Cargo.toml` and describes it in
   `CHANGELOG.md`. A test fails if the description is missing.
2. Merging it into `main` starts the **Release** workflow. If that version is
   already published, it stops there.
3. Otherwise it runs the tests, builds both installers, signs them, and uploads
   them to a draft with `latest.json`, the file installed copies read.
4. Only when everything is in place does the draft go public. A run that fails
   on the way publishes nothing.

The .deb is built on Ubuntu 22.04 so it runs on 22.04 and later. The signing key
is a GitHub Actions secret that only the signing step can read. If the key is
lost, installed copies can't be updated any more and everyone has to reinstall
by hand, so the maintainer keeps a backup.

## Known limits

- Copies installed before 0.3.0 have no updater and need one manual install.
- Windows may show an "unknown publisher" warning on the first install.
- The repository has no licence yet. That's the maintainer's decision.
