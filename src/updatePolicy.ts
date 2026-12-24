// The rules for when Sharply looks for a new version and whether it says so.
// Nothing here downloads or installs anything.

export type UpdatePreferences = {
  automatic: boolean
  lastCheck: number
  snoozedUntil: number
  skippedVersion: string
}

const DAY = 24 * 60 * 60 * 1000
const WEEK = 7 * DAY
const MAX_LINES = 4
const MAX_LINE_LENGTH = 120

const defaults: UpdatePreferences = { automatic: true, lastCheck: 0, snoozedUntil: 0, skippedVersion: '' }

export function readPreferences(stored: string | null): UpdatePreferences {
  let saved: Partial<Record<keyof UpdatePreferences, unknown>> | null = null
  try {
    saved = JSON.parse(stored ?? '')
  } catch {
    // Missing or damaged: use the defaults.
  }
  return {
    automatic: typeof saved?.automatic === 'boolean' ? saved.automatic : defaults.automatic,
    lastCheck: typeof saved?.lastCheck === 'number' ? saved.lastCheck : defaults.lastCheck,
    snoozedUntil: typeof saved?.snoozedUntil === 'number' ? saved.snoozedUntil : defaults.snoozedUntil,
    skippedVersion: typeof saved?.skippedVersion === 'string' ? saved.skippedVersion : defaults.skippedVersion,
  }
}

// Times further ahead than we'd ever store mean the clock was changed, so
// they don't count.
export function shouldCheck({ automatic, lastCheck, snoozedUntil }: UpdatePreferences, now: number): boolean {
  const checkedToday = lastCheck <= now && now - lastCheck < DAY
  const snoozed = now < snoozedUntil && snoozedUntil - now <= WEEK
  return automatic && !checkedToday && !snoozed
}

export function shouldOffer({ skippedVersion }: UpdatePreferences, version: string): boolean {
  return version !== skippedVersion
}

export function snooze(preferences: UpdatePreferences, now: number): UpdatePreferences {
  return { ...preferences, snoozedUntil: now + WEEK }
}

function plainText(markdown: string): string {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > MAX_LINE_LENGTH ? `${text.slice(0, MAX_LINE_LENGTH - 1).trimEnd()}…` : text
}

// A few plain lines for the card. The release page has the full notes.
export function summarizeNotes(notes: string): string[] {
  const lines = notes.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/).map((line) => line.trim())
  const bullets = lines.filter((line) => /^[-*+]\s/.test(line)).map((line) => line.slice(2))
  const prose = lines.filter((line) => !/^(#|[-*_]{3,}$)/.test(line))
  return (bullets.length ? bullets : prose).map(plainText).filter(Boolean).slice(0, MAX_LINES)
}
