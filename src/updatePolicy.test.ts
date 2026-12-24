import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readPreferences, shouldCheck, shouldOffer, snoozeFrom, summarizeNotes } from './updatePolicy.ts'

const HOUR = 60 * 60 * 1000
const NOW = Date.parse('2026-12-24T12:00:00Z')
const defaults = readPreferences(null)

test('a fresh install checks automatically', () => {
  assert.equal(defaults.automatic, true)
  assert.equal(shouldCheck(defaults, NOW), true)
})

test('checks at most once a day', () => {
  assert.equal(shouldCheck({ ...defaults, lastCheck: NOW - 23 * HOUR }, NOW), false)
  assert.equal(shouldCheck({ ...defaults, lastCheck: NOW - 24 * HOUR }, NOW), true)
})

test('never checks when automatic checks are off', () => {
  assert.equal(shouldCheck({ ...defaults, automatic: false }, NOW), false)
})

test('"Not now" holds for a week', () => {
  const snoozed = { ...defaults, lastCheck: NOW, snoozedUntil: snoozeFrom(NOW) }
  assert.equal(shouldCheck(snoozed, NOW + 6 * 24 * HOUR), false)
  assert.equal(shouldCheck(snoozed, NOW + 7 * 24 * HOUR), true)
})

test('a clock that was set back does not stop checks', () => {
  assert.equal(shouldCheck({ ...defaults, lastCheck: NOW + 365 * 24 * HOUR }, NOW), true)
  assert.equal(shouldCheck({ ...defaults, snoozedUntil: NOW + 365 * 24 * HOUR }, NOW), true)
})

test('a skipped version stays hidden, a different one is offered', () => {
  const skipped = { ...defaults, skippedVersion: '0.2.0' }
  assert.equal(shouldOffer(skipped, '0.2.0'), false)
  assert.equal(shouldOffer(skipped, '0.2.1'), true)
  assert.equal(shouldOffer(defaults, '0.2.0'), true)
})

test('unreadable preferences fall back to the defaults', () => {
  for (const stored of ['', '{', 'null', '7', '[]', '{"automatic":"no","lastCheck":"x","snoozedUntil":null,"skippedVersion":3}']) {
    assert.deepEqual(readPreferences(stored), defaults, stored)
  }
})

test('saved preferences survive a round trip', () => {
  const saved = { automatic: false, lastCheck: 1, snoozedUntil: 2, skippedVersion: '0.2.0' }
  assert.deepEqual(readPreferences(JSON.stringify(saved)), saved)
})

test('release notes: bullets win over headings and prose', () => {
  const notes = "## What's new\r\n\r\nA small release.\r\n\r\n- Fixed the black strip on Canon photos\r\n* Faster **RAW** import\r\n"
  assert.deepEqual(summarizeNotes(notes), ['Fixed the black strip on Canon photos', 'Faster RAW import'])
})

test('release notes: prose is used when there are no bullets', () => {
  assert.deepEqual(summarizeNotes('# 0.2.0\n\nFixed a crash.\n\nThanks!'), ['Fixed a crash.', 'Thanks!'])
})

test('release notes: at most four lines, none of them long', () => {
  const lines = summarizeNotes(Array.from({ length: 9 }, () => `- ${'word '.repeat(60)}`).join('\n'))
  assert.equal(lines.length, 4)
  for (const line of lines) assert.ok(line.length <= 120, String(line.length))
})

test('release notes: links, code, images and HTML become plain text', () => {
  const notes = '- See [the guide](https://example.com) and `Ctrl K`\n- <img src=x onerror=alert(1)>Safe\n- ![shot](https://example.com/a.png)\n<!-- - hidden -->'
  assert.deepEqual(summarizeNotes(notes), ['See the guide and Ctrl K', 'Safe'])
})

test('release notes: snake_case names and sums are left alone', () => {
  assert.deepEqual(summarizeNotes('- Kept my_file_name and 2 * 3 * 4'), ['Kept my_file_name and 2 * 3 * 4'])
})

test('release notes: nothing in, nothing out', () => {
  assert.deepEqual(summarizeNotes(''), [])
  assert.deepEqual(summarizeNotes('## Heading only\n---\n'), [])
})
