import { useEffect, useState } from 'react'
import type { CameraProfileKey, Photo } from './library'

type Profiles = {
  photos: Photo[]
  // The photo on show, which goes first.
  selected?: Photo
  profileOf: (key: string) => CameraProfileKey
  develop: (photo: Photo, profile: CameraProfileKey) => Promise<void>
}

// Develops RAW photos again when they get another camera profile, one at a time.
// That happens by choosing one, but also by pasting edits, by applying a preset
// and by undoing any of those. Returns how many are left.
export function useProfiles({ photos, selected, profileOf, develop }: Profiles): number {
  const [isBusy, setIsBusy] = useState(false)
  // What was last tried, so that a photo that can't be read isn't tried forever.
  const [tried, setTried] = useState<Record<string, CameraProfileKey>>({})

  const isBehind = ({ kind, key, developedAs }: Photo) => {
    const profile = profileOf(key)
    return kind === 'RAW' && developedAs !== profile && tried[key] !== profile
  }
  const behind = photos.filter(isBehind)
  const next = selected && isBehind(selected) ? selected : behind.at(0)

  useEffect(() => {
    if (!next || isBusy) return
    const profile = profileOf(next.key)
    setIsBusy(true)
    void develop(next, profile).finally(() => {
      setTried((current) => ({ ...current, [next.key]: profile }))
      setIsBusy(false)
    })
  }, [next, isBusy])

  return behind.length
}
