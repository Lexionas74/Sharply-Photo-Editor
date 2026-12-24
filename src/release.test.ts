import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { summarizeNotes } from './updatePolicy.ts'

// Merging a new version into main publishes it, so mistakes have to show up here.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const version = /^version = "(.+)"$/m.exec(read('src-tauri/Cargo.toml'))?.[1]

test('the version is only set in Cargo.toml', () => {
  assert.match(version ?? '', /^\d+\.\d+\.\d+$/)
  assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).version, undefined, 'remove "version" from tauri.conf.json')
})

test('CHANGELOG.md says what changed in this version', () => {
  const section = read('CHANGELOG.md').split(/^## /m).find((part) => part.split(/\r?\n/)[0] === version)
  assert.ok(section, `add a "## ${version}" section to CHANGELOG.md`)
  const lines = summarizeNotes(section.slice(section.indexOf('\n')))
  assert.ok(lines.length > 0, `list what changed under "## ${version}"`)
  assert.ok(!lines.some((line) => line.endsWith('…')), 'keep the first four lines under 120 characters')
})
