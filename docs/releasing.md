# Releasing Sharply

## Once: add the signing key

Sharply only installs updates signed with the project's own key. GitHub needs
that key to sign new versions.

1. Open the repository on GitHub, then **Settings**, **Secrets and variables**,
   **Actions**.
2. Press **New repository secret**.
3. Name it `TAURI_SIGNING_PRIVATE_KEY`, paste the whole contents of the key
   file, and press **Add secret**.
4. Keep a backup of the key file somewhere private, such as a password manager.

Never put the key in the repository or share it. Anyone who has it can sign
updates that Sharply will trust. If it's lost, installed copies can't be updated
any more, and everyone has to install the next version by hand.

## For each new version

Merging a new version into `main` publishes it. There is no other approval step.

1. In the change you're about to merge, raise `version` near the top of
   `src-tauri/Cargo.toml`, for example from `0.3.0` to `0.3.1`. That's the only
   place the version is set.
2. In `CHANGELOG.md`, add a heading with that version, such as `## 0.3.1`, and
   list what changed below it, one short line each, starting with `- `. The
   first four lines are shown inside the app.
3. Merge it into `main`.

GitHub then runs the tests, builds and signs the Ubuntu and Windows installers,
and publishes the release. You can follow it under **Actions**, **Release**.
Copies of Sharply find the new version the next time they check, and people
choose whether to install it.

Changes that keep the same version number publish nothing.

If a run fails, nothing is published. Fix the cause, then open **Actions**,
**Release** and press **Run workflow**. It carries on where it stopped.

## If a published version turns out to be bad

Raise the version and publish a fix. Sharply never goes back to an older version
by itself. To stop offering the bad version in the meantime, delete its
`latest.json` file from the release.
