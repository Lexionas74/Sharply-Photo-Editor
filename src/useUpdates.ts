import { useEffect, useRef, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { UpdatePreferences, readPreferences, shouldCheck, shouldOffer, snoozeFrom } from './updatePolicy'

export type Offer = { version: string; notes: string; canInstall: boolean }
type Failure = 'download' | 'untrusted' | 'install'
type Outcome = 'installed' | 'whenClosed' | 'cancelled'

export type UpdateStatus =
  | { step: 'idle' | 'checking' | 'upToDate' | 'checkFailed' }
  | { step: 'offered'; offer: Offer }
  | { step: 'updating'; offer: Offer; progress: number }
  | { step: 'ready'; offer: Offer; installed: boolean }
  | { step: 'failed'; offer: Offer; reason: Failure }

export type Updates = ReturnType<typeof useUpdates>

const STORAGE_KEY = 'sharply-updates'

export function useUpdates() {
  const [currentVersion, setCurrentVersion] = useState('')
  const [preferences, setPreferences] = useState(() => readPreferences(localStorage.getItem(STORAGE_KEY)))
  const [status, setStatus] = useState<UpdateStatus>({ step: 'idle' })
  const [cardOpen, setCardOpen] = useState(false)
  const started = useRef(false)

  const save = (changes: Partial<UpdatePreferences>) => {
    const next = { ...readPreferences(localStorage.getItem(STORAGE_KEY)), ...changes }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    setPreferences(next)
  }

  const offerUpdate = (offer: Offer) => {
    setStatus({ step: 'offered', offer })
    setCardOpen(true)
  }

  // Runs once when the app opens. If it fails, say nothing and try again next time.
  useEffect(() => {
    if (!isTauri() || started.current) return
    started.current = true
    void getVersion().then(setCurrentVersion)
    if (!shouldCheck(preferences, Date.now())) return
    setStatus({ step: 'checking' })
    invoke<Offer | null>('check_for_update').then((offer) => {
      save({ lastCheck: Date.now() })
      if (offer && shouldOffer(preferences, offer.version)) offerUpdate(offer)
      else setStatus({ step: 'idle' })
    }, () => setStatus({ step: 'idle' }))
  }, [])

  const checkNow = async () => {
    setStatus({ step: 'checking' })
    try {
      const offer = await invoke<Offer | null>('check_for_update')
      save({ lastCheck: Date.now() })
      if (offer) offerUpdate(offer)
      else setStatus({ step: 'upToDate' })
    } catch {
      setStatus({ step: 'checkFailed' })
    }
  }

  const install = async (offer: Offer) => {
    // Forget today's check, so an update that gets interrupted is offered
    // again the next time Sharply opens.
    save({ lastCheck: 0, snoozedUntil: 0, skippedVersion: '' })
    setStatus({ step: 'updating', offer, progress: 0 })
    // Progress can arrive after the answer, so it never moves the card back a step.
    const onProgress = new Channel<number>((progress) => setStatus((current) => current.step === 'updating' ? { ...current, progress } : current))
    try {
      const outcome = await invoke<Outcome>('install_update', { onProgress })
      if (outcome === 'cancelled') setStatus({ step: 'offered', offer })
      else setStatus({ step: 'ready', offer, installed: outcome === 'installed' })
    } catch (reason) {
      setStatus({ step: 'failed', offer, reason: reason as Failure })
    }
    setCardOpen(true)
  }

  const dismiss = () => {
    setStatus({ step: 'idle' })
    setCardOpen(false)
  }

  const notNow = () => {
    save({ snoozedUntil: snoozeFrom(Date.now()) })
    dismiss()
  }

  return {
    available: isTauri(),
    currentVersion,
    automatic: preferences.automatic,
    status,
    cardOpen,
    checkNow,
    install,
    dismiss,
    notNow,
    setAutomatic: (automatic: boolean) => save({ automatic }),
    skip: (offer: Offer) => {
      save({ skippedVersion: offer.version })
      dismiss()
    },
    cancel: () => {
      void invoke('cancel_update')
      notNow()
    },
    showCard: () => setCardOpen(true),
    hideCard: () => setCardOpen(false),
    restart: () => void invoke('restart_to_update'),
    openDownloadPage: () => void invoke('open_download_page'),
  }
}
