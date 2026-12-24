import { useEffect, useRef } from 'react'
import { RefreshCw } from 'lucide-react'
import { Updates } from './useUpdates'

export function UpdateMenu({ updates }: { updates: Updates }) {
  const menu = useRef<HTMLDivElement>(null)
  const { status, cardOpen } = updates

  // The card takes over from here, so the two never overlap.
  useEffect(() => {
    if (cardOpen) menu.current?.hidePopover()
  }, [cardOpen])

  if (!updates.available) return null

  const showCard = () => {
    menu.current?.hidePopover()
    updates.showCard()
  }

  return (
    <>
      <button className="button outline small square" popoverTarget="update-menu" title="Updates"><RefreshCw size={16} /></button>
      <div ref={menu} id="update-menu" className="update-menu" popover="auto">
        <h2>Updates</h2>
        <p>You have Sharply {updates.currentVersion}.</p>
        {'offer' in status
          ? <button className="button outline small" onClick={showCard}>Show Sharply {status.offer.version}</button>
          : <button className="button outline small" disabled={status.step === 'checking'} onClick={() => void updates.checkNow()}>{status.step === 'checking' ? 'Checking...' : 'Check now'}</button>}
        <p role="status">
          {status.step === 'upToDate' && "That's the newest version."}
          {status.step === 'checkFailed' && "Couldn't check for updates. Try again later."}
        </p>
        <label>
          Check automatically
          <input type="checkbox" role="switch" checked={updates.automatic} onChange={(event) => updates.setAutomatic(event.target.checked)} />
        </label>
        <p className="update-note">When Sharply opens, at most once a day, it asks GitHub for the newest version. It never sends your photos, and never updates without asking you.</p>
      </div>
    </>
  )
}
