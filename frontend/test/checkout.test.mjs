import test from 'node:test'
import assert from 'node:assert/strict'
import { validGroup, liveGroups, selectedGroup, readAttempt, saveAttempt, cinemaStart, dateLabel, money } from '../src/checkout.ts'

const group = { showtimeId: 12, holdToken: 'a1234567-0000-4000-8000-000000000001', seats: ['C1'], expiresAt: '2030-03-02T17:00:00Z' }
test('recovered expiry is exclusive and invalid groups are discarded', () => {
  const expired = Date.parse(group.expiresAt)
  assert.deepEqual(liveGroups([group, { ...group, seats: [] }], expired - 1), [group])
  assert.deepEqual(liveGroups([group], expired), [])
  assert.equal(validGroup({ ...group, seats: ['C1','C1'] }), false)
})
test('multiple holds require an explicit choice and a missing choice cannot silently switch groups', () => {
  const other = { ...group, seats: ['C2'], holdToken: group.holdToken.replace(/1$/, '2') }
  assert.equal(selectedGroup([group,other], null), undefined)
  assert.equal(selectedGroup([group,other], other.holdToken), other)
  assert.equal(selectedGroup([group], other.holdToken), undefined)
})
test('cinema wall time and fractional prices retain their meaning across browser zones', () => {
  assert.equal(cinemaStart('2030-03-02T20:45:00'), Date.parse('2030-03-02T15:15:00Z'))
  assert.match(dateLabel('2030-03-02T20:45:00', { hour: '2-digit', minute: '2-digit', hour12:false }), /20:45/)
  assert.match(money(127.35), /127\.35/)
})

test('an uncertain confirmation survives expiry for its owner and is cleared on account switch', t => {
  const data = new Map()
  const storage = { getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k) }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original)
    else delete globalThis.sessionStorage
  })
  const past = { ...group, expiresAt: '2020-01-01T00:00:00Z' }
  saveAttempt(1, past)
  assert.deepEqual(readAttempt(1), past)
  assert.equal(readAttempt(2), null)
  assert.equal(data.size, 0)
})
