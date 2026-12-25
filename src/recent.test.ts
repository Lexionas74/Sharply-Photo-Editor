import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keepRecent } from './recent.ts'

function counted(limit: number) {
  const loads: string[] = []
  const recent = keepRecent<string>(limit)
  return { loads, get: (key: string) => recent(key, async () => { loads.push(key); return `${key}!` }) }
}

test('what was loaded lately is not loaded again', async () => {
  const { loads, get } = counted(2)
  assert.equal(await get('a'), 'a!')
  assert.equal(await get('a'), 'a!')
  assert.deepEqual(loads, ['a'])
})

test('only the most recently used are kept', async () => {
  const { loads, get } = counted(2)
  await get('a')
  await get('b')
  await get('a')
  await get('c')
  loads.length = 0
  await get('a')
  await get('c')
  assert.deepEqual(loads, [])
  await get('b')
  assert.deepEqual(loads, ['b'])
})

test('asking twice at once loads once', async () => {
  const { loads, get } = counted(2)
  await Promise.all([get('a'), get('a')])
  assert.deepEqual(loads, ['a'])
})

test('a failure is not remembered', async () => {
  const recent = keepRecent<string>(2)
  await assert.rejects(recent('a', async () => { throw new Error('unreadable') }))
  assert.equal(await recent('a', async () => 'fine now'), 'fine now')
})
