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

1. On GitHub, open `src-tauri/Cargo.toml`, change `version` near the top (for
   example from `0.1.6` to `0.1.7`), and commit it to `main`.
2. Open **Actions**, **Release**, **Run workflow**. It builds and signs the
   Ubuntu and Windows installers.
3. Open **Releases** and edit the new draft. Write what changed, one short line
   each, starting with `- `. The first four lines are shown inside the app.
4. Press **Publish release**.

Nobody is offered the new version before step 4. After it, copies of Sharply
find it the next time they check.

If something is wrong with the draft, fix it on `main` and run the workflow
again. It replaces the installers and keeps your notes.

## If a published version turns out to be bad

Raise the version and publish a fix. Sharply never goes back to an older version
by itself. To stop offering the bad version in the meantime, delete its
`latest.json` file from the release. Editing that release's notes would put the
file back.
