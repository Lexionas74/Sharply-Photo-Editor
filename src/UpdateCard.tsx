import { useState } from 'react'
import { summarizeNotes } from './updatePolicy'
import { Updates } from './useUpdates'

export function UpdateCard({ updates, hasPhotos }: { updates: Updates; hasPhotos: boolean }) {
  const [confirmingRestart, setConfirmingRestart] = useState(false)
  const { status, currentVersion } = updates
  if (!updates.cardOpen || !('offer' in status)) return null
  const { offer } = status

  const content = () => {
    switch (status.step) {
      case 'offered': {
        const changes = summarizeNotes(offer.notes)
        return (
          <>
            <h2>Sharply {offer.version} is available</h2>
            <p>You have {currentVersion}. Updating is optional.</p>
            {changes.length > 0 && <ul>{changes.map((change, index) => <li key={index}>{change}</li>)}</ul>}
            <button className="text-link" onClick={updates.openDownloadPage}>See everything that changed</button>
            <div className="update-actions">
              {offer.canInstall
                ? <button className="button primary small" onClick={() => void updates.install(offer)}>Update</button>
                : <button className="button primary small" onClick={updates.openDownloadPage}>Open download page</button>}
              <button className="button outline small" onClick={updates.notNow}>Not now</button>
              <button className="button ghost small" onClick={() => updates.skip(offer)}>Skip this version</button>
            </div>
          </>
        )
      }
      case 'updating': {
        const installing = status.progress >= 1
        return (
          <>
            <h2>{installing ? 'Installing' : 'Downloading'} Sharply {offer.version}</h2>
            <p>{installing ? 'Your computer may ask for your password. You can keep working.' : 'You can keep working while it downloads.'}</p>
            <progress value={installing ? undefined : status.progress} aria-label="Update progress" />
            <div className="update-actions">
              <button className="button outline small" onClick={updates.hideCard}>Hide</button>
            </div>
          </>
        )
      }
      case 'ready':
        if (confirmingRestart) {
          return (
            <>
              <h2>Restart and lose your edits?</h2>
              <p>Restarting clears your imported photos and any edits you haven't exported.</p>
              <div className="update-actions">
                <button className="button primary small" onClick={() => setConfirmingRestart(false)}>Keep working</button>
                <button className="button outline small" onClick={updates.restart}>Restart anyway</button>
              </div>
            </>
          )
        }
        return (
          <>
            <h2>Sharply {offer.version} is ready</h2>
            <p>{status.installed ? "You'll have it next time you open Sharply." : 'It installs when you close Sharply.'} Keep working as long as you like.</p>
            <div className="update-actions">
              <button className="button primary small" onClick={updates.hideCard}>OK</button>
              <button className="button outline small" onClick={() => hasPhotos ? setConfirmingRestart(true) : updates.restart()}>Restart Sharply now</button>
              {!status.installed && <button className="button ghost small" onClick={updates.cancel}>Cancel update</button>}
            </div>
          </>
        )
      case 'failed':
        return (
          <>
            <h2>Sharply wasn't updated</h2>
            {status.reason === 'download' && <p>The download didn't finish. Check your connection and try again.</p>}
            {status.reason === 'untrusted' && <p>The download didn't pass Sharply's safety check, so it wasn't installed. You still have {currentVersion}.</p>}
            {status.reason === 'install' && <p>The update couldn't be installed. You still have {currentVersion}.</p>}
            <div className="update-actions">
              {status.reason === 'download' && <button className="button primary small" onClick={() => void updates.install(offer)}>Try again</button>}
              {status.reason === 'install' && <button className="button primary small" onClick={updates.openDownloadPage}>Open download page</button>}
              <button className="button outline small" onClick={updates.dismiss}>Close</button>
            </div>
          </>
        )
    }
  }

  return <section className="update-card" aria-label="Sharply update" aria-live="polite">{content()}</section>
}
